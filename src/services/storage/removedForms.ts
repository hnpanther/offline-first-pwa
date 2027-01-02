import { v4 as uuidv4 } from 'uuid'
import type { FormFilingRef } from '@/services/api'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { db } from '@/services/storage/db'
import { EDITOR_RECOVERY_PREFIX, parseEditorRecoveryKey } from '@/services/storage/editorRecovery'
import { holdsUndeliveredFile } from '@/services/sync/undelivered'
import { formHistoryMustKeepLocal } from '@/utils/formHistory'
import { toIdString } from '@/utils/ids'
import type { LocalFormSubmission } from '@/types'

/**
 * Filings the server no longer has (backend issues R-66 and R-67).
 *
 * Two ways lead here: the author discarded the draft on another tablet, or a backup was restored and
 * the filing was made after it. In the first a clean copy is simply removed. In every other case this
 * device may hold the only copy, so it stays, nothing sends it, and its author decides.
 */

/**
 * Whether the server's record is this row. The id alone does not say so: a restored database hands the
 * same ids out again, to other filings.
 */
export function isSameFiling(row: Pick<LocalFormSubmission, 'localId' | 'serverId'>, ref: FormFilingRef): boolean {
  const id = toIdString(ref.id)
  return row.serverId === id && (row.localId === ref.localId?.trim() || row.localId === `server-form:${id}`)
}

/** The stores {@link applyFormRemovals} reads and writes, for the caller's transaction. */
export const REMOVAL_STORES = () => [db.formSubmissions, db.attachments, db.syncMeta]

/** Applies the feed's removals. Runs inside the caller's transaction, with the feed's position. */
export async function applyFormRemovals(removed: FormFilingRef[], userId: string): Promise<void> {
  for (const ref of removed) {
    const rows = await db.formSubmissions.where('serverId').equals(toIdString(ref.id)).toArray()
    const row = rows.find(candidate => candidate.createdByUserId === userId && isSameFiling(candidate, ref))
    if (!row) continue
    if (row.pendingDiscard || await isCleanCopy(row)) await deleteWithFiles(row)
    else await detachFromServer(row)
  }
}

/** After a restore: these filings of this author are not on the server any more. Nothing is deleted. */
export async function keepFormsTheServerLost(rows: LocalFormSubmission[]): Promise<void> {
  for (const row of rows) {
    // A cancel the server has nothing left to do for.
    if (row.pendingDiscard) await deleteWithFiles(row)
    else await detachFromServer(row)
  }
}

async function isCleanCopy(row: LocalFormSubmission): Promise<boolean> {
  if (formHistoryMustKeepLocal(row)) return false
  const files = await db.attachments.where('formSubmissionLocalId').equals(row.localId).toArray()
  if (files.some(holdsUndeliveredFile)) return false
  const typed = await db.syncMeta.where('key').startsWith(EDITOR_RECOVERY_PREFIX).primaryKeys()
  return !typed.some(key => {
    const parsed = parseEditorRecoveryKey(String(key))
    return parsed?.kind === 'form' && parsed.mode === 'edit' && parsed.id === row.localId
  })
}

async function deleteWithFiles(row: LocalFormSubmission): Promise<void> {
  await db.attachments.where('formSubmissionLocalId').equals(row.localId).delete()
  await db.formSubmissions.delete(row.id)
}

/** `syncConflict` is what stops both lanes, counts the filing as needing its author, and keeps it from the purge. */
async function detachFromServer(row: LocalFormSubmission): Promise<void> {
  await db.formSubmissions.put({
    ...row, serverRemoved: true, syncConflict: true, serverId: undefined, serverUpdatedAt: undefined,
    serverStatus: undefined, deferredServerVersion: undefined, unansweredDraftIds: undefined, updatedAt: Date.now()
  })
}

/**
 * The author keeps these answers: they become a new draft with a key of its own, and its files go up
 * again. Final submission stays a separate, deliberate step.
 *
 * @returns the new draft, and how many of its files this device no longer has the bytes of
 */
export async function continueRemovedForm(
  localId: string, values: Record<string, unknown>, reporterUnitId: string, recordedAt: number, saverName?: string
): Promise<{ draft: LocalFormSubmission; missingFiles: number }> {
  const userId = await getSessionUserId()
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const row = await db.formSubmissions.where('localId').equals(localId).first()
    if (!row?.serverRemoved || !userId || row.createdByUserId !== userId) {
      throw new Error('این فرم برای ثبت دوباره در دسترس نیست.')
    }
    const id = uuidv4()
    const now = Date.now()
    const draft: LocalFormSubmission = {
      ...row, id, localId: id, formData: values, reporterUnitId, subjectUnitId: reporterUnitId,
      deviceTimeAt: recordedAt, lastSavedByName: saverName ?? row.lastSavedByName,
      status: 'draft', syncStatus: 'pending', draftSyncStatus: 'pending', serverRemoved: undefined, syncConflict: false,
      clientActionId: undefined, draftClientActionId: uuidv4(), submittedAt: undefined, syncedAt: undefined,
      draftSyncedAt: undefined, locallyEditedAt: now, syncError: undefined, draftSyncError: undefined,
      lastSubmitOutcome: undefined, underCorrection: undefined, approvalPolicy: undefined,
      verificationNumber: undefined, needs: undefined, createdAt: now, updatedAt: now
    }
    let missingFiles = 0
    for (const file of await db.attachments.where('formSubmissionLocalId').equals(localId).toArray()) {
      if (file.pendingDelete) {
        await db.attachments.delete(file.id)
        continue
      }
      if (!file.blob) missingFiles++
      await db.attachments.put({
        ...file, formSubmissionLocalId: id, formSubmissionId: undefined,
        ...(file.blob ? {
          syncStatus: 'pending' as const, syncError: undefined, permanentFailure: undefined,
          failedStatus: undefined, failedUploads: undefined, uploadedAt: undefined
        } : {})
      })
    }
    await db.formSubmissions.add(draft)
    await db.formSubmissions.delete(row.id)
    return { draft, missingFiles }
  })
}
