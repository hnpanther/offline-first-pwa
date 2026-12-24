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
  noteFormDraftSent,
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
      const result = await sendFormDraft(fresh, signal)
      await settleDraft(fresh, result, editedAt)
      if (result.outcome === 'OK') pushed++
      else refused++
    } catch (err) {
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500 || [401, 408, 425, 429].includes(err.status))) break
      refused++
      await applyFormDraftSyncResult(row.localId, {
        outcome: 'DENIED',
        message: err instanceof Error ? err.message : 'خطا در همگام‌سازی پیش‌نویس'
      })
    }
  }

  return { pushed, refused }
}

/** One draft save. The draft lane and the final lane both deliver through here. */
export async function sendFormDraft(row: LocalFormSubmission, signal?: AbortSignal): Promise<FormSubmitResult> {
  if (row.draftClientActionId) await noteFormDraftSent(row.localId, row.draftClientActionId)
  return upsertFormDraft(
    {
      submissionId: row.serverId ?? null,
      formDefinitionId: row.formDefinitionId,
      ...formSchemaEvidence(row),
      expectedUpdatedAt: row.serverUpdatedAt ?? 0,
      reporterUnitId: row.reporterUnitId,
      subjectUnitId: row.subjectUnitId,
      localId: row.localId,
      clientActionId: row.draftClientActionId,
      unansweredActionIds: row.unansweredDraftIds,
      formData: row.formData,
      deviceTimeAt: row.deviceTimeAt ?? Date.now()
    },
    signal
  )
}

async function pushPendingFormDiscards(userId: string | null, signal?: AbortSignal): Promise<void> {
  const pending = await getPendingFormDiscards(userId)
  for (const row of pending) {
    if (signal?.aborted) return
    if (!row.serverId) {
      // The save may already have created a server draft whose answer was lost. Ask by the
      // tablet's key before deleting the only row that can still name it. Offline, keep it.
      try {
        const result = await discardFormDraftByLocalId(row.localId, signal, {
          draftClientActionId: row.draftClientActionId, unansweredActionIds: row.unansweredDraftIds
        })
        if (result.outcome === 'OK' || result.outcome === 'NOT_FOUND') {
          await deleteLocalFormDraft(row.localId)
        } else {
          await updateFormSubmission(row.localId, {
            pendingDiscard: false,
            syncConflict: true,
            draftSyncError: result.message ?? 'لغو پیش‌نویس پذیرفته نشد.'
          })
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 0 || err.status >= 500 || [401, 408, 425, 429].includes(err.status))) return
        await updateFormSubmission(row.localId, {
          pendingDiscard: true,
          draftSyncError: err instanceof Error ? err.message : 'لغو پیش‌نویس به سرور نرسید.'
        })
      }
      continue
    }
    try {
      const result = await discardFormDraft(row.serverId, signal, {
        expectedUpdatedAt: row.serverUpdatedAt,
        draftClientActionId: row.draftClientActionId,
        unansweredActionIds: row.unansweredDraftIds
      })
      if (result.outcome === 'OK' || result.outcome === 'NOT_FOUND') {
        await deleteLocalFormDraft(row.localId)
      } else {
        await updateFormSubmission(row.localId, {
          pendingDiscard: false,
          syncConflict: result.outcome === 'CONFLICT',
          draftSyncError: result.message ?? 'لغو پیش‌نویس پذیرفته نشد.'
        })
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500 || [401, 408, 425, 429].includes(err.status))) return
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
      await updateFormSubmission(row.localId, { serverId, serverUpdatedAt: result.updatedAt ?? undefined, pendingDiscard: true, status: 'draft' })
      try {
        const discarded = await discardFormDraft(serverId, undefined, { expectedUpdatedAt: result.updatedAt ?? undefined, draftClientActionId: row.draftClientActionId })
        if (discarded.outcome === 'OK' || discarded.outcome === 'NOT_FOUND') {
          await deleteLocalFormDraft(row.localId)
        } else {
          await updateFormSubmission(row.localId, { pendingDiscard: false, syncConflict: true, draftSyncError: discarded.message ?? undefined })
        }
      } catch (err) {
        if (!(err instanceof ApiError) || !(err.status === 0 || err.status >= 500 || [401, 408, 425, 429].includes(err.status))) {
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
