import { submitFormFinal, type FormSubmitResult } from '@/services/api'
import { formSchemaEvidence } from '@/services/forms/mapFormFields'
import { isPayloadRefusal, isRetriedUnchanged, stopsThePass } from '@/services/sync/failureClassifier'
import { getSessionUserId } from '@/services/auth/sessionContext'
import {
  applyFormFinalSyncResult,
  formDraftBaseIsUnknown,
  getFormSubmission,
  getPendingFormFinals,
  setFormSubmissionSyncStatus,
  updateFormSubmission
} from '@/services/storage/formSubmissions'
import {
  bindAttachmentsToServerForm,
  getUnsentFormAttachments
} from '@/services/storage/attachments'
import { sendFormDraft } from '@/services/sync/formDraftSync'
import { syncPendingFormAttachments } from '@/services/sync/attachmentSync'
import type { LocalFormSubmission } from '@/types'

export interface FormSubmitSyncResult {
  synced: number
  failed: number
  /** Why the pass stopped early; what was not sent is still queued. */
  transientError?: string
  /** The server failed on a filing. It is still queued, and the others went. */
  refusedError?: string
}

const SERVER_FAULT_MESSAGE = 'سرور یکی از فرم‌ها را پردازش نکرد. فرم در صف مانده و دوباره ارسال می‌شود.'

/**
 * Final-submit lane for ad-hoc forms — the batch-submit twin.
 *
 * Counted in the pending badge. Idempotent via `clientActionId` (`DUPLICATE` = accepted).
 * Never discards a refused payload — VALIDATION_ERROR / DENIED stay on the device as failed.
 *
 * Media, including a signature, is uploaded while the server row is still a DRAFT. The server
 * answers 409 `Submitted form cannot be edited` if the file arrives after final submit and the
 * stored answers do not already name it. A form that still has unsent media is left pending;
 * the signature row and the ids in `formData` stay where the operator put them.
 */
export async function pushPendingFormFinals(signal?: AbortSignal): Promise<FormSubmitSyncResult> {
  const userId = await getSessionUserId()
  const pending = await getPendingFormFinals(userId)
  let synced = 0
  let failed = 0
  let refusedError: string | undefined

  for (const row of pending) {
    if (signal?.aborted) break
    if (!row.clientActionId) {
      // Should have been stamped at local finalise; mint once and persist so retries share it.
      await setFormSubmissionSyncStatus(row.localId, 'pending', {
        clientActionId: cryptoRandom()
      })
      continue
    }

    const ready = await ensureDraftAndUploadMedia(row, signal)
    if (ready === 'transient') {
      return {
        synced,
        failed,
        transientError: 'ارتباط با سرور برقرار نشد'
      }
    }
    if (ready === 'refused') { failed++; continue }
    if (ready === 'server-fault') { failed++; refusedError = SERVER_FAULT_MESSAGE; continue }
    if (ready === 'held') continue

    await setFormSubmissionSyncStatus(row.localId, 'syncing')
    // Upload may have re-minted a file and rewritten the stored answers.
    const fresh = await getFormSubmission(row.localId)
    if (!fresh || fresh.pendingDiscard || fresh.syncConflict || fresh.status !== 'submitted' || !fresh.clientActionId) continue
    try {
      const result = await submitFormFinal(
        {
          submissionId: fresh.serverId ?? null,
          formDefinitionId: fresh.formDefinitionId,
          ...formSchemaEvidence(fresh),
          expectedUpdatedAt: fresh.serverUpdatedAt ?? 0,
          requireUploadedMedia: true,
          reporterUnitId: fresh.reporterUnitId,
          subjectUnitId: fresh.subjectUnitId,
          localId: fresh.localId,
          clientActionId: fresh.clientActionId,
          formData: fresh.formData,
          deviceTimeAt: fresh.deviceTimeAt ?? Date.now(),
          ...(fresh.clockOffsetMs != null ? { clientClockOffsetMs: fresh.clockOffsetMs } : {}),
          ...(fresh.clockBehindMs != null ? { clientClockBehindMs: fresh.clockBehindMs } : {})
        },
        signal
      )
      await settleFinal(row, result)
      if (result.outcome === 'OK' || result.outcome === 'DUPLICATE') synced++
      else failed++
    } catch (err) {
      if (isRetriedUnchanged(err)) {
        await setFormSubmissionSyncStatus(row.localId, 'pending')
        if (!stopsThePass(err)) { failed++; refusedError = SERVER_FAULT_MESSAGE; continue }
        return {
          synced,
          failed,
          transientError: (err instanceof Error && err.message) || 'ارتباط با سرور برقرار نشد'
        }
      }
      failed++
      await markFinalRefused(row.localId, err)
    }
  }

  return { synced, failed, ...(refusedError ? { refusedError } : {}) }
}

/**
 * Records why the server would not take this filing, whichever request it said so to.
 *
 * `VALIDATION_ERROR` waits for the operator's correction. Every other refusal is `DENIED`: shown as
 * refused with its reason, and still tried on each pass, because a permission given back or an
 * updated app makes the same filing deliverable.
 */
async function markFinalRefused(localId: string, err: unknown): Promise<void> {
  await applyFormFinalSyncResult(localId, {
    outcome: isPayloadRefusal(err) ? 'VALIDATION_ERROR' : 'DENIED',
    message: err instanceof Error && err.message ? err.message : 'خطا در ارسال فرم'
  })
}

type MediaGate = 'ready' | 'held' | 'transient' | 'server-fault' | 'refused'

/**
 * Makes sure the server still has a DRAFT, uploads this form's files, and refuses to
 * final-submit while any of them (signature included) is still unsent.
 *
 * Transport failures are retryable. A definitive payload refusal preserves the answers and
 * files and lets the operator correct the filing.
 */
async function ensureDraftAndUploadMedia(
  row: LocalFormSubmission,
  signal?: AbortSignal
): Promise<MediaGate> {
  let unsent = await getUnsentFormAttachments(row.localId)
  // An unanswered save leaves the server's version unknown. Saving the draft again settles it;
  // sending the final on a guess is refused as a conflict the operator did not cause.
  const settleBase = formDraftBaseIsUnknown(row)
  if (unsent.length === 0 && !settleBase) {
    if (row.serverId && await syncPendingFormAttachments(row.localId, signal) === 'aborted') return 'transient'
    return 'ready'
  }

  let serverId = row.serverId
  if (!serverId || settleBase) {
    try {
      const drafted = await sendFormDraft(row, signal)
      if (drafted.outcome !== 'OK') {
        await settleFinal(row, drafted)
        return 'refused'
      }
      if (drafted.submissionId == null) return 'held'
      serverId = String(drafted.submissionId)
      // Local status stays `submitted`. Only the server id is stamped, so the draft lane
      // (which ignores submitted rows) cannot clear the signature on the way through.
      await updateFormSubmission(row.localId, {
        serverId,
        serverUpdatedAt: drafted.updatedAt,
        unansweredDraftIds: undefined,
        serverStatus: row.serverStatus ?? 'DRAFT'
      })
    } catch (err) {
      if (isRetriedUnchanged(err)) return stopsThePass(err) ? 'transient' : 'server-fault'
      // 403, 404 and 409 used to fall through to «held», which records nothing: the filing was
      // tried again every pass for ever, and the operator was never told (issue S-25).
      await markFinalRefused(row.localId, err)
      return 'refused'
    }
  }

  await bindAttachmentsToServerForm(row.localId, serverId)
  const uploaded = await syncPendingFormAttachments(row.localId, signal)
  if (uploaded === 'aborted') return 'transient'

  unsent = await getUnsentFormAttachments(row.localId)
  const parked = unsent.find(file => file.permanentFailure)
  if (parked) {
    await applyFormFinalSyncResult(row.localId, {
      outcome: 'VALIDATION_ERROR',
      message: `پیوست فیلد «${parked.fieldKey}» ارسال نشد. ${parked.syncError ?? 'فایل را بررسی یا جایگزین کنید.'}`
    })
    return 'refused'
  }
  return unsent.length === 0 ? 'ready' : 'held'
}

async function settleFinal(row: LocalFormSubmission, result: FormSubmitResult): Promise<void> {
  const serverId =
    result.submissionId != null ? String(result.submissionId) : undefined
  await applyFormFinalSyncResult(row.localId, {
    actionId: row.clientActionId,
    serverId,
    updatedAt: result.updatedAt,
    outcome: result.outcome,
    status: result.status ?? undefined,
    message: result.message
  })
  if ((result.outcome === 'OK' || result.outcome === 'DUPLICATE') && serverId) {
    await bindAttachmentsToServerForm(row.localId, serverId)
  }
}

function cryptoRandom(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `form-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
