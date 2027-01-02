import { db } from '@/services/storage/db'
import { parseArchivedLogSheetViewId } from '@/services/storage/logSheetArchive'
import { toIdString } from '@/utils/ids'
import { isLineMetadataKey } from '@/utils/attachmentReference'
import type { AttachmentKind, AttachmentRef, LocalAttachment } from '@/types'

/**
 * Local storage for captured media.
 *
 * Blobs are stored **natively** — IndexedDB supports them, and base64 would inflate every file
 * by a third while forcing a decode on every render. The row outlives the blob: once a file is
 * safely on the server the bytes can be dropped to reclaim device space while the metadata
 * stays, so the UI can still describe the attachment and fetch it on demand when online.
 */

/** How long a synced attachment's bytes stay on the device before being reclaimed. */
export const ATTACHMENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

export async function saveAttachment(attachment: LocalAttachment): Promise<void> {
  await db.attachments.put(attachment)
}

/**
 * Whether this captured file belongs to the signed-in operator.
 *
 * The row-level twin of `isLogSheetOutboundOwnedByUser` and
 * `isNfcFaultReportOutboundOwnedByUser`. It is deliberately **not** derived from the sheet: a
 * reassignment reuses the same local sheet row, so the sheet's owner is the *new* operator while
 * the media on it is still the previous one's. See `LocalAttachment.createdByUserId`.
 *
 * A row with no owner predates the field. It is treated as the current user's, matching the
 * legacy rule `isNfcFaultReportOutboundOwnedByUser` already uses — refusing instead would strand
 * media captured before the upgrade, which is evidence of work that cannot be repeated. The
 * `stampAttachmentOwners` backfill exists so that this fallback applies to almost nothing.
 */
export function isAttachmentOwnedByUser(
  attachment: Pick<LocalAttachment, 'createdByUserId'>,
  userId: string | null
): boolean {
  if (!userId) return false
  if (!attachment.createdByUserId) return true
  return attachment.createdByUserId === userId
}

export async function getAttachment(id: string): Promise<LocalAttachment | undefined> {
  return db.attachments.get(id)
}

export async function getAttachmentsByIds(ids: string[]): Promise<LocalAttachment[]> {
  if (ids.length === 0) return []
  const rows = await db.attachments.bulkGet(ids)
  return rows.filter((r): r is LocalAttachment => r != null && !r.pendingDelete)
}

/**
 * The signed-in operator's captured files for one field of one asset.
 *
 * <p><b>Scoped by owner, not only by sheet.</b> The local sheet row is reused when a supervisor
 * reassigns the round, so `logSheetLocalId` alone answers "what is on this device for this
 * field" — which is a different question from "what is *mine*", and answering the first where
 * the second was meant is what handed one operator's photographs to the next. See
 * `LocalAttachment.createdByUserId`.
 *
 * <p><b>An archived view is resolved through the snapshot's own key.</b> A previous owner's work
 * is read at `archive:<serverId>:<userId>`, which is a route id and never a stored
 * `logSheetLocalId` — so looking it up as one found nothing and the operator's own media
 * appeared to have vanished. Here it is unpacked and matched on `logSheetServerId` plus that
 * snapshot's user, which is where those rows actually live.
 *
 * @param ownerUserId the signed-in operator. `null` yields nothing: media with no provable owner
 *        must not be shown to somebody who might not be entitled to it.
 * @param assetId which asset's field, or `undefined` for the round's own question. Both sides go
 *        through `toIdString`, so absent matches absent and nothing else: an asset id is a
 *        database id and can never be the empty string.
 */
export async function getAttachmentsForEntry(
  logSheetLocalId: string,
  assetId: string | undefined,
  fieldKey: string,
  ownerUserId: string | null
): Promise<LocalAttachment[]> {
  const archived = parseArchivedLogSheetViewId(logSheetLocalId)
  const rows = archived
    ? await db.attachments.where('logSheetServerId').equals(archived.serverId).toArray()
    : await db.attachments.where('logSheetLocalId').equals(logSheetLocalId).toArray()
  // An archived snapshot is that user's own record, so it is read as them rather than as
  // whoever is holding the tablet — the route id already names whose snapshot it is, and it is
  // only reachable from their own list.
  const owner = archived ? archived.userId : ownerUserId
  return rows
    .filter(r => !r.pendingDelete)
    .filter(r => isAttachmentOwnedByUser(r, owner))
    .filter(r => toIdString(r.assetId) === toIdString(assetId) && r.fieldKey === fieldKey)
    .sort((a, b) => a.createdAt - b.createdAt)
}

export async function deleteAttachment(id: string): Promise<void> {
  await db.attachments.delete(id)
}

/**
 * Marks a file the operator removed that the **server still holds**, so the deletion can be
 * carried to the server on the next pass.
 *
 * The row survives instead of being deleted outright because the deletion itself is a piece of
 * pending work: the tablet is routinely offline when the operator changes their mind, and a row
 * that was simply dropped locally leaves the server copy behind forever. That divergence is
 * what caused the original bug — the server counts its own attachments against the per-field
 * ceiling, so every local-only delete permanently consumed a slot the operator could see was
 * free, and the next capture was refused.
 *
 * `pendingDelete` is a plain, non-indexed property (like `permanentFailure`) — no Dexie version
 * bump. Every read path filters it out, so the file is gone from the operator's point of view
 * the moment they tap delete, whether or not there is a network.
 */
export async function markAttachmentPendingDelete(id: string): Promise<void> {
  await db.attachments.update(id, {
    pendingDelete: true,
    // Leaving it queued would race the deletion: the upload pass could re-send the very file
    // the delete pass is about to remove, and on a slow link the two can interleave.
    syncStatus: 'synced'
  })
}

/**
 * Removes an attachment the operator deleted, queueing a server-side deletion when the server
 * holds a copy.
 *
 * **The row is re-read here rather than passed in, and that is the point of the function.** The
 * caller is a React component holding a snapshot from its last render, while the upload queue
 * marks rows `synced` in the background — so by the time somebody taps delete, a row the screen
 * still believes is `pending` is very often already on the server. Deciding from that stale copy
 * sends the file down the local-only path and orphans the server's copy, which is the exact
 * divergence this mechanism exists to prevent. Found in a live run: the unit tests missed it
 * because they called the marker directly and never went through the component's snapshot.
 *
 * **The question is "might the server have this", not "do we know it does".** The condition used
 * to be `syncStatus === 'synced'`, which is the second question, and the two differ exactly when
 * it matters: an upload whose response never arrived — a timeout, a 502, a link that dropped
 * after the server committed — leaves the row `pending` or `failed` here while the file sits on
 * the server. Deleting such a row locally orphans the server's copy, and because the server
 * counts its own rows against the per-field ceiling, a one-clip field is then **full forever**
 * with nothing the operator can delete: the device no longer knows the file exists. That is a
 * dead end an operator cannot escape, and it was reached in the field on a one-video field.
 *
 * Asking the server to delete something it does not have costs one request: `drainPendingDeletes`
 * already treats `404` as the desired end state. Being wrong in that direction costs a no-op;
 * being wrong the other way costs the operator the rest of their round. Same trade as
 * `isPermanentFailure`'s 403 branch, for the same reason.
 *
 * A row with no `logSheetServerId` still goes locally: the upload queue is gated on that field,
 * so the file cannot have reached the server and there is nothing to ask about.
 *
 * @returns `queued` when the server still has to be told, `dropped` when the row was local only
 */
export async function removeAttachment(id: string): Promise<'queued' | 'dropped'> {
  const row = await getAttachment(id)
  if (row?.logSheetServerId || row?.formSubmissionId) {
    await markAttachmentPendingDelete(id)
    return 'queued'
  }
  await deleteAttachment(id)
  return 'dropped'
}

/**
 * Removes the files this operator captured here for answers a save dropped, because the field is not
 * asked for any more (backend roadmap §84). The page says so before the save. A file somebody else
 * took, or that only the server holds, is left to the server's own rules.
 */
export async function removeUnaskedFiles(
  typed: Record<string, unknown>, kept: Record<string, unknown>, ownerUserId: string | null
): Promise<void> {
  for (const [key, value] of Object.entries(typed)) {
    if (key in kept) continue
    for (const id of attachmentIdsOf(value)) {
      const row = await getAttachment(id)
      if (row && ownerUserId && row.createdByUserId === ownerUserId) await removeAttachment(id)
    }
  }
}

/** Which of these files the operator deleted here while the deletion still waits for the server. */
export async function getDeletedAttachmentIds(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await db.attachments.bulkGet(ids)
  return rows.filter(r => r?.pendingDelete === true).map(r => r!.id)
}

/**
 * Removes a file a round's answer names and this operator did not capture on this device: taken on
 * another tablet, in the panel, or by a colleague whose round this was.
 *
 * <p>There is no row to mark, so one is written that carries nothing but the deletion. Without it the
 * answer would drop the file while the server kept counting it against the field's ceiling, the dead
 * end {@link removeAttachment} describes. A colleague's row on a shared tablet is replaced only when
 * the server holds its bytes; one still waiting to be sent is their only copy and is left alone.
 */
export async function removeServerHeldAttachment(
  file: Pick<LocalAttachment,
    'id' | 'logSheetLocalId' | 'logSheetServerId' | 'assetId' | 'fieldKey' | 'kind' | 'lineRowId' | 'lineColumnKey'>,
  ownerUserId: string | null
): Promise<void> {
  if (!file.logSheetServerId) return
  await db.transaction('rw', db.attachments, async () => {
    const existing = await db.attachments.get(file.id)
    if (existing && existing.syncStatus !== 'synced') return
    await db.attachments.put({
      ...file,
      ...(ownerUserId ? { createdByUserId: ownerUserId } : {}),
      mimeType: existing?.mimeType ?? '',
      sizeBytes: 0,
      createdAt: Date.now(),
      syncStatus: 'synced',
      pendingDelete: true
    })
  })
}

/**
 * Deletions waiting to reach the server.
 *
 * Only rows the server can actually be asked about: one with no sheet/form server id was never
 * uploaded, so there is nothing there to delete and the row can simply go.
 */
export async function getPendingAttachmentDeletes(): Promise<LocalAttachment[]> {
  const rows = await db.attachments.filter(r => r.pendingDelete === true).toArray()
  return rows.filter(r => !!r.logSheetServerId || !!r.formSubmissionId)
}

/**
 * Attachments still waiting to reach the server.
 *
 * Four kinds of row are skipped, for four different reasons:
 * - **no `logSheetServerId` / `formSubmissionId`** — the server keys an attachment to a sheet
 *   or form submission, so uploading before that owner exists there is impossible.
 * - **no `blob`** — the bytes were reclaimed after a successful upload; nothing left to send.
 * - **`permanentFailure`** — the server examined this file and refused it. Identical bytes get
 *   an identical refusal, so retrying is pure waste.
 */
export async function getPendingAttachments(): Promise<LocalAttachment[]> {
  const rows = await db.attachments.where('syncStatus').anyOf('pending', 'failed').toArray()
  return rows.filter(
    r =>
      r.blob != null &&
      (!!r.logSheetServerId || !!r.formSubmissionId) &&
      !r.permanentFailure &&
      !r.pendingDelete
  )
}

export async function markAttachmentSynced(id: string, uploadedAt = Date.now()): Promise<void> {
  await db.attachments.update(id, {
    syncStatus: 'synced',
    syncError: undefined,
    permanentFailure: undefined,
    uploadedAt
  })
}

/**
 * @param permanent when true the row is parked and the queue stops retrying it. Reserve this
 *        for refusals the server will repeat — never for anything that smells like transport.
 * @param failedStatus the HTTP status the server answered with. Recorded because "why was this
 *        parked" is otherwise unanswerable later: the stored `syncError` is the backend's own
 *        translated sentence, which no code can classify. It is what lets a row parked because
 *        the wrong operator was signed in be told apart from one holding a file the server will
 *        never accept. Plain, non-indexed property — no Dexie version bump.
 */
export async function markAttachmentFailed(
  id: string,
  syncError: string,
  permanent = false,
  failedStatus?: number
): Promise<void> {
  await db.attachments.where('id').equals(id).modify(row => {
    row.syncStatus = 'failed'
    row.syncError = syncError
    row.permanentFailure = permanent || undefined
    row.failedStatus = failedStatus
    row.failedUploads = (row.failedUploads ?? 0) + 1
  })
}

/** Rows the queue has stopped returning, so they can be reconsidered. */
export async function getParkedAttachments(): Promise<LocalAttachment[]> {
  const rows = await db.attachments.where('syncStatus').equals('failed').toArray()
  return rows.filter(r => r.permanentFailure === true && !r.pendingDelete)
}

/**
 * Clears the parked flag so the queue picks the file up again.
 *
 * The escape hatch for a rejection that was actually about server state rather than the file —
 * a sheet that had not been generated yet, a field added after the tablet last synced.
 */
export async function retryFailedAttachment(id: string): Promise<void> {
  await db.attachments.update(id, {
    syncStatus: 'pending',
    syncError: undefined,
    permanentFailure: undefined,
    failedStatus: undefined,
    failedUploads: undefined
  })
}

/**
 * Drops the bytes of attachments that are safely on the server and older than the retention
 * window, keeping the row.
 *
 * Without this a tablet accumulates every photo ever taken on it. The row survives so the
 * attachment still appears in the form; opening it then fetches from the server.
 */
export async function purgeSyncedAttachmentBlobs(
  olderThanMs = ATTACHMENT_RETENTION_MS,
  now = Date.now()
): Promise<number> {
  const old = (row: LocalAttachment) => row.syncStatus === 'synced' && row.blob != null &&
    now - (row.uploadedAt ?? row.createdAt) >= olderThanMs
  let purged = 0
  for (const { id } of await db.attachments.where('syncStatus').equals('synced').filter(old).toArray()) {
    // Asked again in the write itself: a file queued again since the read (the server came back from a
    // backup, issue S-61) has its only copy here.
    await db.attachments.where('id').equals(id).modify(row => {
      if (!old(row)) return
      row.blob = undefined
      purged++
    })
  }
  return purged
}

/**
 * Removes the attachments of a sheet that can no longer do anything useful.
 *
 * Used when a local sheet is retired by the cleanup pass. Two kinds go:
 * - **synced** — already on the server, so the local copy is redundant.
 * - **parked** (`permanentFailure`) — the server refused it and it is no longer queued; once
 *   the sheet is gone there is no screen left to view it on and no button left to retry it
 *   from, so keeping the bytes would be an unbounded leak with no path back.
 *
 * Rows still genuinely waiting are left behind: they hold their own `logSheetServerId`, so the
 * queue can still deliver them, and dropping them would discard the operator's evidence.
 *
 * **A row parked by a 403 is kept too.** The only 403 that parks is a voided round's photograph
 * the server would not take as that void's evidence (`isRefusedVoidEvidence`) — a server without
 * backend V15, or a deploy done in the wrong order. Its bytes are the only copy of real field
 * evidence, and the refusal is about the server, not the file: deleting it a week later with the
 * sheet is the loss PWA roadmap §16 promised never to cause.
 *
 * @returns how many rows were removed
 */
export async function deleteSyncedAttachmentsForLogSheet(
  logSheetLocalId: string
): Promise<number> {
  return db.attachments
    .where('logSheetLocalId')
    .equals(logSheetLocalId)
    .filter(
      row =>
        row.syncStatus === 'synced' || (row.permanentFailure === true && row.failedStatus !== 403)
    )
    .delete()
}

/**
 * Drop already-uploaded (or permanently parked, non-403) attachments for a form submission
 * the local retention pass is retiring. Pending uploads stay — they carry `formSubmissionId`.
 */
export async function deleteSyncedAttachmentsForFormSubmission(
  formSubmissionLocalId: string
): Promise<number> {
  return db.attachments
    .where('formSubmissionLocalId')
    .equals(formSubmissionLocalId)
    .filter(
      row =>
        row.syncStatus === 'synced' || (row.permanentFailure === true && row.failedStatus !== 403)
    )
    .delete()
}

/** Stamps the server id onto a sheet's attachments once the sheet itself has one. */
export async function bindAttachmentsToServerSheet(
  logSheetLocalId: string,
  logSheetServerId: string
): Promise<void> {
  await db.attachments
    .where('logSheetLocalId')
    .equals(logSheetLocalId)
    .modify({ logSheetServerId })
}

/**
 * Form media that still has to reach the server, including a signature drawing.
 *
 * Unlike {@link getPendingAttachments} this includes a row that does not yet have
 * `formSubmissionId`: the final-submit lane binds that id while the server copy is still
 * a draft, then uploads, and only then submits. Parked failures and missing bytes still
 * block delivery: excluding a file from retries does not mean the server has it.
 */
export async function getUnsentFormAttachments(
  formSubmissionLocalId: string
): Promise<LocalAttachment[]> {
  const rows = await db.attachments
    .where('formSubmissionLocalId')
    .equals(formSubmissionLocalId)
    .toArray()
  const form = await db.formSubmissions.where('localId').equals(formSubmissionLocalId).first()
  return rows.filter(
    r =>
      form && r.blob != null && attachmentIdsOf(form.formData?.[r.fieldKey]).includes(r.id) &&
      !r.pendingDelete &&
      r.syncStatus !== 'synced'
  )
}

/** Stamps the server id onto a form submission's attachments once the draft upsert answered. */
export async function bindAttachmentsToServerForm(
  formSubmissionLocalId: string,
  formSubmissionId: string
): Promise<void> {
  await db.attachments
    .where('formSubmissionLocalId')
    .equals(formSubmissionLocalId)
    .modify({ formSubmissionId })
}

/**
 * The signed-in operator's captured files for one field of one form submission.
 * Parallel to `getAttachmentsForEntry` — keyed on form local id, never an asset.
 */
export async function getAttachmentsForFormField(
  formSubmissionLocalId: string,
  fieldKey: string,
  ownerUserId: string | null
): Promise<LocalAttachment[]> {
  const rows = await db.attachments
    .where('formSubmissionLocalId')
    .equals(formSubmissionLocalId)
    .toArray()
  return rows
    .filter(r => !r.pendingDelete)
    .filter(r => isAttachmentOwnedByUser(r, ownerUserId))
    .filter(r => r.fieldKey === fieldKey)
    .sort((a, b) => a.createdAt - b.createdAt)
}

/** The canonical value stored in `formData` for an attachment field. */
export function buildAttachmentRef(ids: string[]): AttachmentRef {
  return { type: 'attachment', ids }
}

/**
 * Ids held by a form value.
 *
 * Mirrors the server's own parser: tolerant about shape (an older client may have stored a
 * bare array), strict about content — a blank entry would be a reference that never resolves.
 */
export function attachmentIdsOf(value: unknown): string[] {
  const push = (out: string[], candidate: unknown) => {
    if (candidate == null) return
    const id = String(candidate).trim()
    if (!id || id.toLowerCase() === 'null' || out.includes(id)) return
    out.push(id)
  }

  const out: string[] = []
  if (value == null) return out
  if (Array.isArray(value)) {
    // A repeating group is a list of row objects. A list of id strings stays a list of ids.
    if (value.some(item => item != null && typeof item === 'object' && 'rowId' in item)) {
      for (const row of value) {
        if (row == null || typeof row !== 'object') continue
        for (const [key, cell] of Object.entries(row as Record<string, unknown>)) {
          if (isLineMetadataKey(key)) continue
          // A text or number cell is not an attachment. Only a reference object carries ids.
          if (cell == null || typeof cell !== 'object' || Array.isArray(cell) || !('ids' in cell)) continue
          for (const id of attachmentIdsOf(cell)) push(out, id)
        }
      }
      return out
    }
    value.forEach(v => push(out, v))
    return out
  }
  if (typeof value === 'object') {
    const ids = (value as { ids?: unknown }).ids
    if (Array.isArray(ids)) {
      ids.forEach(v => push(out, v))
    } else {
      push(out, ids)
    }
    return out
  }
  push(out, value)
  return out
}

/** The attachment kind a field's data type accepts, or null when it takes no media. */
export function attachmentKindForDataType(dataType: string | undefined): AttachmentKind | null {
  switch ((dataType ?? '').trim().toLowerCase()) {
    // A signature's drawing is a PNG: an image for storage, upload, blankness and the archive
    // path's «is there work here». The form renders it with its own pad — DynamicClassForm asks
    // for the signature type before it asks this.
    case 'image':
    case 'signature':
      return 'IMAGE'
    case 'audio':
      return 'AUDIO'
    case 'video':
      return 'VIDEO'
    default:
      return null
  }
}
