import { discardFormDraft, discardFormDraftByLocalId, upsertFormDraft, type FormSubmitResult } from '@/services/api'
import { formSchemaEvidence } from '@/services/forms/mapFormFields'
import { ApiError } from '@/services/api/client'
import { getSessionUserId } from '@/services/auth/sessionContext'
import {
  applyFormDraftSyncResult,
  deleteLocalFormDraft,
  getFormSubmission,
  getPendingFormDiscards,
  getPendingFormDrafts,
  updateFormSubmission
} from '@/services/storage/formSubmissions'
import { bindAttachmentsToServerForm } from '@/services/storage/attachments'
import type { LocalFormSubmission } from '@/types'

export interface FormDraftSyncResult {
  pushed: number
  refused: number
}

/**
 * Draft upsert lane for ad-hoc forms — the progress-queue twin.
 *
 * Never writes `syncStatus` / `syncError` / `status`. A refused draft costs nothing: the values
 * stay on the device and still deliver on final submit. Not counted in the pending badge.
 */
export async function pushPendingFormDrafts(signal?: AbortSignal): Promise<FormDraftSyncResult> {
  const userId = await getSessionUserId()
  await pushPendingFormDiscards(userId, signal)
  const pending = await getPendingFormDrafts(userId)
  let pushed = 0
  let refused = 0

  for (const row of pending) {
    if (signal?.aborted) break
    const fresh = await getFormSubmission(row.localId)
    // Cancelled while this pass was waiting, or edited after the queue snapshot was taken.
    // The body is the row as it is now. Sending the snapshot would mark the newer edit synced.
    if (!fresh || fresh.pendingDiscard || fresh.status !== 'draft') continue
    const editedAt = fresh.locallyEditedAt
    try {
      const result = await upsertFormDraft(
        {
          submissionId: fresh.serverId ?? null,
          formDefinitionId: fresh.formDefinitionId,
          ...formSchemaEvidence(fresh),
          expectedUpdatedAt: fresh.serverUpdatedAt ?? 0,
          reporterUnitId: fresh.reporterUnitId,
          subjectUnitId: fresh.subjectUnitId,
          localId: fresh.localId,
          clientActionId: fresh.draftClientActionId,
          formData: fresh.formData,
          deviceTimeAt: fresh.deviceTimeAt ?? Date.now()
        },
        signal
      )
      await settleDraft(row, result, editedAt)
      if (result.outcome === 'OK') pushed++
      else refused++
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) break
      refused++
      await applyFormDraftSyncResult(row.localId, {
        outcome: 'DENIED',
        message: err instanceof Error ? err.message : 'خطا در همگام‌سازی پیش‌نویس'
      })
    }
  }

  return { pushed, refused }
}

async function pushPendingFormDiscards(userId: string | null, signal?: AbortSignal): Promise<void> {
  const pending = await getPendingFormDiscards(userId)
  for (const row of pending) {
    if (signal?.aborted) return
    if (!row.serverId) {
      // The save may already have created a server draft whose answer was lost. Ask by the
      // tablet's key before deleting the only row that can still name it. Offline, keep it.
      try {
        const result = await discardFormDraftByLocalId(row.localId, signal)
        if (result.outcome === 'OK' || result.outcome === 'NOT_FOUND') {
          await deleteLocalFormDraft(row.localId)
        } else {
          await updateFormSubmission(row.localId, {
            pendingDiscard: true,
            draftSyncError: result.message ?? 'لغو پیش‌نویس پذیرفته نشد.'
          })
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 0) return
        await updateFormSubmission(row.localId, {
          pendingDiscard: true,
          draftSyncError: err instanceof Error ? err.message : 'لغو پیش‌نویس به سرور نرسید.'
        })
      }
      continue
    }
    try {
      const result = await discardFormDraft(row.serverId, signal)
      if (result.outcome === 'OK' || result.outcome === 'NOT_FOUND') {
        await deleteLocalFormDraft(row.localId)
      } else {
        await updateFormSubmission(row.localId, {
          pendingDiscard: false,
          draftSyncError: result.message ?? 'لغو پیش‌نویس پذیرفته نشد.'
        })
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) return
      await updateFormSubmission(row.localId, {
        pendingDiscard: false,
        draftSyncError: err instanceof Error ? err.message : 'لغو پیش‌نویس به سرور نرسید.'
      })
    }
  }
}

async function settleDraft(
  row: LocalFormSubmission,
  result: FormSubmitResult,
  editedAt: number | undefined
): Promise<void> {
  const serverId =
    result.submissionId != null ? String(result.submissionId) : undefined
  const current = await getFormSubmission(row.localId)
  // The operator cancelled while this save was in flight. Drop the server row it just created
  // instead of leaving a draft that a later pass could finalise.
  if (current?.pendingDiscard) {
    if (result.outcome === 'OK' && serverId) {
      await updateFormSubmission(row.localId, { serverId, pendingDiscard: true, status: 'draft' })
      try {
        const discarded = await discardFormDraft(serverId)
        if (discarded.outcome === 'OK' || discarded.outcome === 'NOT_FOUND') {
          await deleteLocalFormDraft(row.localId)
        }
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 0) {
          await updateFormSubmission(row.localId, {
            pendingDiscard: false,
            draftSyncError: err instanceof Error ? err.message : 'لغو پیش‌نویس به سرور نرسید.'
          })
        }
      }
    }
    return
  }
  await applyFormDraftSyncResult(row.localId, {
    serverId,
    outcome: result.outcome,
    status: result.status ?? undefined,
    message: result.message,
    updatedAt: result.updatedAt,
    editedAt
  })
  // Once the server has a draft id, form-owned media finally has somewhere to go.
  if (result.outcome === 'OK' && serverId) {
    await bindAttachmentsToServerForm(row.localId, serverId)
  }
}
