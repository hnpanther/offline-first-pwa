import { deleteRemoteAttachment, uploadAttachment } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { classifyDeliveryFailure, isClientTimeout, stopsThePass } from '@/services/sync/failureClassifier'
import {
  attachmentIdsOf,
  deleteAttachment,
  getPendingAttachmentDeletes,
  getPendingAttachments,
  markAttachmentFailed,
  markAttachmentSynced,
  purgeSyncedAttachmentBlobs
} from '@/services/storage/attachments'
import { db } from '@/services/storage/db'
import { getLogSheet, getLogSheetByServerId } from '@/services/storage'
import { formDraftBaseIsUnknown, getFormSubmission, updateFormSubmission } from '@/services/storage/formSubmissions'
import { getSessionUserId } from '@/services/auth/sessionContext'
import {
  isArchivedVoidEvidence,
  isAttachmentUploadableByUser,
  isVoidedSubmission
} from '@/utils/attachmentOwnership'
import { getArchivedLogSheet } from '@/services/storage/logSheetArchive'
import { isFormSubmissionOutboundOwnedByUser } from '@/services/storage/formSubmissions'
import {
  isAttachmentIdTaken,
  remintTakenAttachment
} from '@/services/sync/attachmentIdTaken'
import { toIdString } from '@/utils/ids'
import type { LocalAttachment, LocalFormSubmission, LogSheet } from '@/types'

/**
 * Uploading captured media, one file at a time, outside the log-sheet batch.
 *
 * Keeping this separate is the whole design. A submission carries the readings and must stay
 * small and atomic; a 400 KB photo inside it would mean every dropped connection retried the
 * entire shift's work. Here a dropped connection costs exactly one file, and the next pass
 * picks up where this one stopped.
 *
 * **Sequential on purpose.** Field tablets are on weak links; three concurrent uploads there
 * are slower than one and far more likely to time out. Sequential also keeps the progress
 * count honest and bounds memory to a single blob at a time.
 */

export interface AttachmentSyncResult {
  uploaded: number
  failed: number
  /** Deletions carried to the server (or resolved as already gone) on this pass. */
  deleted: number
  /** Rows still waiting — including ones this pass never reached. */
  remaining: number
}

/**
 * A failure that will never succeed on retry, so the row is parked rather than looped on.
 *
 * 4xx here means the server examined the request and refused it: the field is not an
 * attachment field, the type is not accepted, the sheet is gone. Re-sending identical bytes
 * gets an identical refusal. 401 is excluded because that is a session problem, not a payload
 * problem — the unauthorized handler deals with it and the file stays retryable. 408, 425 and 429
 * likewise describe the connection, not the file.
 *
 * **409 is excluded too, and that one was learned the hard way.** The server answers 409 for a
 * refusal about *state* rather than payload — today that is "this field already holds its
 * maximum number of attachments". Parking those was half of a real field bug: an operator
 * deleted a photo (which used to free a slot only on the device, never on the server), took
 * another, and the upload was refused and buried for good. The bytes were fine; the field was
 * momentarily full. Anything that can become true again later has to stay in the queue.
 *
 * Parking is what this distinction is *for*: a parked row keeps its reason on screen and stays
 * deletable, but `getPendingAttachments` no longer returns it, so the queue does not re-send a
 * refused file on every pass for the rest of the tablet's life.
 */
function isPermanentFailure(err: unknown): boolean {
  switch (classifyDeliveryFailure(err)) {
    case 'payload':
    case 'too-large':
    case 'missing':
    case 'refused':
      return true
    // `forbidden` is retryable for the same reason as `conflict`. On a shared tablet it means "the
    // operator signed in right now may not touch this sheet" — a fact about who is holding the
    // device, not about the file, and one that stops being true when the owner signs back in.
    // Parking those is how a whole round's photographs were lost when a colleague picked the tablet
    // up: the queue never offered them again. The owner filter below should make this unreachable;
    // it stays because being wrong in this direction costs retries, and being wrong the other way
    // costs evidence.
    //
    // `unreachable` includes 425 and 429: a limit reached while a full tablet empties itself says
    // nothing about the file, and used to park it for good.
    default:
      return false
  }
}

/**
 * The attachments of **this** operator's work.
 *
 * A tablet is shared and its rows outlive a sign-out, so "everything queued on this device" and
 * "everything this operator may send" are different sets — see `isAttachmentUploadableByUser`
 * for what happened when they were treated as one. Sheets are read once each rather than per
 * attachment: a round with a photo on every asset is dozens of rows against a handful of sheets.
 */
async function ownWork(
  rows: LocalAttachment[],
  userId: string | null
): Promise<LocalAttachment[]> {
  if (rows.length === 0) return []
  const sheets = new Map<string, LogSheet | undefined>()
  const archives = new Map<string, LogSheet | undefined>()
  const forms = new Map<string, LocalFormSubmission | undefined>()
  const out: LocalAttachment[] = []
  for (const row of rows) {
    if (row.formSubmissionLocalId) {
      if (!forms.has(row.formSubmissionLocalId)) {
        forms.set(row.formSubmissionLocalId, await getFormSubmission(row.formSubmissionLocalId))
      }
      const form = forms.get(row.formSubmissionLocalId)
      if (isFormAttachmentUploadableByUser(form, userId, row) &&
          attachmentIdsOf(form?.formData?.[row.fieldKey]).includes(row.id)) out.push(row)
      continue
    }
    if (!row.logSheetLocalId) continue
    if (!sheets.has(row.logSheetLocalId)) {
      sheets.set(row.logSheetLocalId, await getLogSheet(row.logSheetLocalId))
    }
    const sheet = sheets.get(row.logSheetLocalId)
    if (sheet ? isAttachmentUploadableByUser(sheet, userId, row)
      : row.logSheetServerId && userId && row.createdByUserId === userId) {
      out.push(row)
      continue
    }
    // The live row says the round is somebody else's now; the archive may still say this file is
    // this operator's void evidence (see `isArchivedVoidEvidence`).
    if (row.logSheetServerId && userId) {
      const key = toIdString(row.logSheetServerId)
      if (!archives.has(key)) archives.set(key, await getArchivedLogSheet(key, userId))
      if (isArchivedVoidEvidence(archives.get(key), userId, row)) out.push(row)
    }
  }
  return out
}

/**
 * Form-owned media: row owner + form submission owner. Upload still waits for formSubmissionId
 * (draft upsert), same gate as logSheetServerId for rounds.
 */
function isFormAttachmentUploadableByUser(
  form: LocalFormSubmission | undefined,
  userId: string | null,
  attachment: Pick<LocalAttachment, 'createdByUserId'>
): boolean {
  if (!userId || !form || form.syncConflict) return false
  if (!isFormSubmissionOutboundOwnedByUser(form, userId)) return false
  // Row-level owner (shared tablet) — same rule as sheet media.
  if (attachment.createdByUserId && attachment.createdByUserId !== userId) return false
  // Submitted+synced forms are immutable on the server — still allow queued uploads that
  // raced the final submit, but never after a permanent local park.
  return true
}

/** Files this operator still has to deliver — the number the pending badge is built from. */
export async function getOwnPendingAttachments(): Promise<LocalAttachment[]> {
  return ownWork(await getPendingAttachments(), await getSessionUserId())
}

/**
 * Uploads one form's pending files and nothing else.
 *
 * Used by the form final lane while the server copy is still a DRAFT. It does not drain
 * log-sheet deletions or purge blobs — those stay on the shared attachment pass, so a form
 * upload cannot change when a round's photos go up.
 *
 * @returns `aborted` when the link or the session ended mid-file; the row is left exactly as it was.
 *          `ok` says nothing about every file having gone: the caller asks what is still unsent.
 */
export async function syncPendingFormAttachments(
  formSubmissionLocalId: string,
  signal?: AbortSignal
): Promise<'ok' | 'aborted'> {
  const userId = await getSessionUserId()
  // A removal the server refuses does not hold the filing back: its answers no longer name the file,
  // and once it is delivered the row is dropped here and the server keeps its copy (issue S-31).
  if ((await drainPendingDeletes(userId, signal, formSubmissionLocalId)).stopped) return 'aborted'
  const rows = await db.attachments.where('formSubmissionLocalId').equals(formSubmissionLocalId).toArray()
  const pending = rows.filter(
    r =>
      r.blob != null &&
      !!r.formSubmissionId &&
      !r.pendingDelete &&
      r.permanentFailure !== true &&
      r.syncStatus !== 'synced'
  )
  const owned = await ownWork(pending, userId)
  for (const attachment of fewestFailuresFirst(owned)) {
    if (signal?.aborted) return 'aborted'
    const outcome = await uploadOne(attachment, signal)
    if (outcome === 'aborted') return 'aborted'
    // This filing waits for its file, and only this one: a file store that is down answers 503 for
    // photographs while a filing without any is still accepted (issues S-31, S-33).
    if (outcome === 'unavailable') break
  }
  return 'ok'
}

export async function syncPendingAttachments(signal?: AbortSignal): Promise<AttachmentSyncResult> {
  const userId = await getSessionUserId()

  // Deletions first, and deliberately so: each one frees a slot against the server's per-field
  // ceiling, so a capture that replaced a deleted file is accepted on this same pass instead of
  // being refused and having to wait for the next one.
  const { removed: deleted } = await drainPendingDeletes(userId, signal)

  const pending = await ownWork(await getPendingAttachments(), userId)
  let uploaded = 0
  let failed = 0

  for (const attachment of fewestFailuresFirst(pending)) {
    if (signal?.aborted) break
    const outcome = await uploadOne(attachment, signal)
    if (outcome === 'uploaded') uploaded++
    else if (outcome === 'failed') failed++
    else {
      // The next file would meet the same answer — stop the pass rather than send every photograph into it.
      if (outcome === 'unavailable') failed++
      break
    }
  }

  // Reclaim space from files that have been safely on the server long enough.
  await purgeSyncedAttachmentBlobs()

  // Counted the same way, so the badge reflects what this pass could actually deliver rather
  // than what happens to be sitting on the device.
  const stillPending = await ownWork(await getPendingAttachments(), userId)
  return { uploaded, failed, deleted, remaining: stillPending.length }
}

/**
 * Carries the operator's deletions to the server.
 *
 * **The rule that decides each one is whether the sheet has been submitted.** Before submission
 * the attachment is part of work still being assembled, so removing it should remove it
 * everywhere — otherwise the server keeps counting a file nobody can see against the field's
 * ceiling, and the operator is refused a replacement for a photo they already deleted. After
 * submission it is delivered evidence: the local copy may go, the server's may not. Tidying a
 * tablet must never erase the record of work that was actually done.
 *
 * A sheet that is gone locally is treated as submitted — the conservative reading. Cleanup only
 * retires sheets that reached a terminal state, so "no local row" almost always means "delivered
 * and purged", and guessing wrong in this direction costs a stale file rather than lost evidence.
 *
 * **Ownership is checked on the branch that talks to the server, and only there.** Telling the
 * server to delete another operator's file is the same trespass as uploading one, and earns the
 * same 403. The other branch touches nothing but this device's own row, so gating it on
 * ownership would strand tidy-up work forever on exactly the rows whose sheet is already gone —
 * which is the case it exists to handle.
 */
async function drainPendingDeletes(
  userId: string | null,
  signal?: AbortSignal,
  formLocalId?: string
): Promise<{ removed: number; stopped: boolean }> {
  const rows = formLocalId
    ? (await db.attachments.where('formSubmissionLocalId').equals(formLocalId).toArray()).filter(r => r.pendingDelete)
    : await getPendingAttachmentDeletes()
  let removed = 0
  let stopped = false

  for (const row of rows) {
    if (signal?.aborted) {
      stopped = true
      break
    }

    // Form-owned: only DRAFT submissions accept deletes on the server. A local final keeps
    // evidence (mirror submitted log sheets) — drop the local row, leave the server copy.
    if (row.formSubmissionLocalId) {
      const form = await getFormSubmission(row.formSubmissionLocalId)
      const delivered = form?.serverStatus ? form.serverStatus !== 'DRAFT'
        : form?.status === 'submitted' && form.syncStatus === 'synced'
      if (!form || delivered) {
        await deleteAttachment(row.id)
        removed++
        continue
      }
      if (!row.formSubmissionId || !isFormAttachmentUploadableByUser(form, userId, row)) continue
      // Which version the server holds is settled by the next save; until then a delete is a guess.
      if (formDraftBaseIsUnknown(form)) continue
      try {
        await deleteRemoteAttachment(row.id, signal, {
          submissionId: row.formSubmissionId, fieldKey: row.fieldKey, expectedUpdatedAt: form.serverUpdatedAt ?? 0
        })
        await deleteAttachment(row.id)
        removed++
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          await updateFormSubmission(form.localId, { syncConflict: true })
          continue
        }
        if (err instanceof ApiError && err.status === 404) {
          await deleteAttachment(row.id)
          removed++
          continue
        }
        if (stopsThePass(err)) {
          stopped = true
          break
        }
      }
      continue
    }

    const sheet = row.logSheetServerId
      ? await getLogSheetByServerId(toIdString(row.logSheetServerId))
      : undefined
    const submitted = !sheet || sheet.status === 'submitted'

    if (submitted) {
      // Keep the server's copy; the local row has served its purpose.
      await deleteAttachment(row.id)
      removed++
      continue
    }

    // From here a request goes out under the signed-in operator's token. The row is passed too:
    // telling the server to delete a file a colleague captured is the same trespass as
    // uploading one, and after a reassignment the sheet alone no longer says whose it is.
    if (!isAttachmentUploadableByUser(sheet, userId, row)) continue

    try {
      await deleteRemoteAttachment(row.id, signal)
      await deleteAttachment(row.id)
      removed++
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Already absent — the desired end state, reached by some other route.
        await deleteAttachment(row.id)
        removed++
        continue
      }
      if (stopsThePass(err)) {
        // Offline. The row stays marked and the next pass tries again.
        stopped = true
        break
      }
      if (err instanceof ApiError && err.status === 409) {
        // The server will not remove this one *yet* — an approved round's evidence is frozen
        // until somebody withdraws the approval. That is a fact about this sheet and nothing
        // else, so the row stays queued (the deletion is still wanted, and becomes possible the
        // moment the approval is withdrawn) while the pass moves on to the others.
        //
        // `continue`, not `break`: the old catch-all stopped the whole queue behind the first
        // refusal, so one frozen sheet would have held up every unrelated deletion on the device
        // — the wedge gotcha #109 fixed for a different cause and would have reintroduced here.
        //
        // Reachable even though `drainPendingDeletes` skips a sheet the device already knows is
        // delivered: a round completed and approved on the web while this tablet still holds it
        // as a local draft reaches the server branch, and only learns better on the next bundle.
        continue
      }
      // Anything else (403, a 5xx): leave it queued rather than dropping the row, or the
      // deletion would be forgotten and the slot stay consumed with nothing left to retry. The
      // others go on: one refused removal used to stop every removal behind it.
    }
  }

  return { removed, stopped }
}

/**
 * `aborted`: no link or no session, the row untouched. `unavailable`: the server or something in front
 * of it answered that it cannot take files now, or the upload ran out of time, the reason recorded.
 * Both end the run of files.
 */
type UploadOutcome = 'uploaded' | 'failed' | 'aborted' | 'unavailable'

/**
 * Files the server has refused least often first, otherwise in the queue's own order.
 *
 * A pass ends at an answer such as 503 or 504, and one heavy file may get that answer every time. In
 * a fixed order it would be met first on every pass and nothing behind it would ever leave (issue S-33).
 */
function fewestFailuresFirst(rows: LocalAttachment[]): LocalAttachment[] {
  return [...rows].sort((a, b) => (a.failedUploads ?? 0) - (b.failedUploads ?? 0))
}

/**
 * A file of a round the server voided, refused by the server — parked, never deleted.
 *
 * Every other 403 stays retryable (see `isPermanentFailure`: on a shared tablet it usually means
 * the wrong person is signed in). This one is a final answer about this sheet: the operator no
 * longer holds it, and a server that will not take the file as the void's evidence (an older one,
 * or an id the void does not name) will not take it on the next pass either. Retrying it held the
 * pending badge up for ever — «۱ رکورد در انتظار» per photograph — and uploaded the whole file
 * into a refusal every thirty seconds (PWA roadmap §16). Parked rows keep their bytes, their
 * reason on screen and the manual retry, and are offered once more when the owner signs in.
 */
async function isRefusedVoidEvidence(attachment: LocalAttachment, err: unknown): Promise<boolean> {
  if (!(err instanceof ApiError) || err.status !== 403) return false
  if (attachment.logSheetLocalId && isVoidedSubmission(await getLogSheet(attachment.logSheetLocalId))) return true
  // The same final answer when the void lives in this operator's archive.
  const userId = await getSessionUserId()
  if (!userId || !attachment.logSheetServerId) return false
  return isArchivedVoidEvidence(
    await getArchivedLogSheet(toIdString(attachment.logSheetServerId), userId), userId, attachment)
}

/**
 * The server holds this id for somebody else's file (issue P-06): re-mint it and upload again at
 * once — the one retry. When the rule is not to re-mint (done once already, the owner can no
 * longer carry a new reference, or no answer names the file), the row is parked with its reason:
 * retrying the same id can only meet the same answer.
 */
async function answerTakenId(
  attachment: LocalAttachment,
  signal?: AbortSignal
): Promise<UploadOutcome> {
  const outcome = await remintTakenAttachment(attachment)
  if (outcome.kind === 'reminted') return uploadOne(outcome.attachment, signal)
  await markAttachmentFailed(attachment.id, outcome.reason, true, 409)
  return 'failed'
}

async function uploadOne(
  attachment: LocalAttachment,
  signal?: AbortSignal
): Promise<UploadOutcome> {
  const formOwner = attachment.formSubmissionLocalId != null
  const serverOwnerId = formOwner ? attachment.formSubmissionId : attachment.logSheetServerId
  if (!attachment.blob || !serverOwnerId) {
    // Not an error: the sheet/form draft has not synced yet, so the server has nowhere to put this.
    return 'failed'
  }
  const round = formOwner ? undefined
    : (attachment.logSheetLocalId ? await getLogSheet(attachment.logSheetLocalId) : undefined)
      ?? await getLogSheetByServerId(toIdString(serverOwnerId))
  try {
    await uploadAttachment({
      id: attachment.id,
      ...(formOwner
        ? { formSubmissionId: serverOwnerId }
        : { logSheetServerId: serverOwnerId, roundKey: round?.roundKey }),
      assetId: formOwner ? undefined : attachment.assetId,
      fieldKey: attachment.fieldKey,
      lineRowId: attachment.lineRowId,
      lineColumnKey: attachment.lineColumnKey,
      blob: attachment.blob,
      width: attachment.width,
      height: attachment.height,
      durationMs: attachment.durationMs,
      signal
    })
    await markAttachmentSynced(attachment.id)
    return 'uploaded'
  } catch (err) {
    if (err instanceof ApiError && !isClientTimeout(err) && (err.status === 0 || err.status === 401)) {
      // Offline, server unreachable or signed out — leave the row exactly as it was so the next pass
      // retries it. Marking it failed here would make a network blip look like a rejection. A timeout
      // is counted instead: left unmarked, one heavy file was met first on every pass (issue S-35).
      return 'aborted'
    }
    if (isAttachmentIdTaken(err)) {
      return answerTakenId(attachment, signal)
    }
    const message = err instanceof Error ? err.message : 'خطا در ارسال پیوست'
    // Permanent → parked (never retried). 5xx or anything unclassified → still retryable, but
    // the reason is recorded so the operator is not left guessing. The status is recorded too,
    // because the reason text is the server's own translated sentence and cannot be classified
    // later — see `LocalAttachment.failedStatus`.
    await markAttachmentFailed(
      attachment.id,
      message,
      isPermanentFailure(err) || (await isRefusedVoidEvidence(attachment, err)),
      err instanceof ApiError ? err.status : undefined
    )
    return stopsThePass(err) ? 'unavailable' : 'failed'
  }
}
