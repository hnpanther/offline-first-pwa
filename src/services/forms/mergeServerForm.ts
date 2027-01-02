import type { FormSubmissionDto } from '@/services/api'
import { mapFormFieldSnapshots } from '@/services/forms/mapFormFields'
import { approvalPolicyOf } from '@/utils/formVerification'
import { filingNeeds } from '@/utils/filingNeeds'
import { toIdString } from '@/utils/ids'
import { coerceFormSubmissionServerStatus, type LocalFormSubmission } from '@/types'

export type FormTitles = Map<string, { title?: string; code?: string }>

/**
 * The local row for a filing as the server holds it. The caller has already decided that no local work
 * is in the way. `undefined` for a status this build does not know: the stored row is left alone.
 */
export function mergeServerForm(
  dto: FormSubmissionDto, existing: LocalFormSubmission | undefined,
  titles: FormTitles = new Map(), userId: string | null = null
): LocalFormSubmission | undefined {
  const serverStatus = coerceFormSubmissionServerStatus(dto.status)
  if (!serverStatus) return undefined
  const isDraft = serverStatus === 'DRAFT'
  const serverId = toIdString(dto.id)
  const localKey = dto.localId?.trim() || `server-form:${serverId}`
  const named = titles.get(toIdString(dto.formDefinitionId))
  const fields = mapFormFieldSnapshots(dto.fieldDefinitionsSnapshot)
  const now = Date.now()
  if (existing) {
    return {
      ...existing,
      serverId,
      serverStatus,
      status: isDraft ? 'draft' : 'submitted',
      syncStatus: 'synced',
      serverUpdatedAt: dto.updatedAt,
      approvalPolicy: isDraft ? undefined : approvalPolicyOf(dto.approvalPolicy) ?? existing.approvalPolicy,
      verificationNumber: isDraft ? undefined : dto.verificationNumber ?? existing.verificationNumber,
      needs: isDraft ? undefined : filingNeeds(dto.needs),
      lastSavedByName: dto.lastSavedByName === undefined ? existing.lastSavedByName : dto.lastSavedByName ?? undefined,
      reporterUnitId: toIdString(dto.reporterUnitId),
      subjectUnitId: toIdString(dto.subjectUnitId),
      ...(isDraft ? {
        clientActionId: undefined, unansweredDraftIds: undefined, locallyEditedAt: undefined, draftSyncedAt: undefined,
        draftSyncStatus: 'synced' as const, draftSyncError: undefined,
        syncError: undefined, lastSubmitOutcome: undefined
      } : {}),
      formTitle: named?.title ?? existing.formTitle,
      formCode: named?.code ?? existing.formCode,
      formData: dto.formData ?? existing.formData,
      fieldDefinitionsSnapshot: fields.length > 0 ? fields : existing.fieldDefinitionsSnapshot,
      layoutSnapshot: dto.layoutSnapshot ?? existing.layoutSnapshot,
      submittedAt: isDraft ? undefined : dto.submittedAt ?? existing.submittedAt,
      // Retention counts from the final delivery. A draft's own stamp is weeks older when the filing
      // is finished elsewhere, and kept here it removed the form the moment it arrived (issue S-50).
      syncedAt: (existing.status === 'submitted' ? existing.syncedAt : undefined) ?? dto.syncedAt ?? now,
      createdByUserId: existing.createdByUserId ??
        (dto.reportedByUserId != null ? toIdString(dto.reportedByUserId) : undefined),
      underCorrection: undefined,
      deferredServerVersion: undefined,
      updatedAt: now
    }
  }

  return {
    id: localKey,
    localId: localKey,
    serverId,
    serverUpdatedAt: dto.updatedAt,
    formDefinitionId: toIdString(dto.formDefinitionId),
    lastSavedByName: dto.lastSavedByName ?? undefined,
    formTitle: named?.title,
    formCode: named?.code,
    reporterUnitId: toIdString(dto.reporterUnitId),
    subjectUnitId: toIdString(dto.subjectUnitId),
    status: isDraft ? 'draft' : 'submitted',
    serverStatus,
    approvalPolicy: isDraft ? undefined : approvalPolicyOf(dto.approvalPolicy),
    verificationNumber: isDraft ? undefined : dto.verificationNumber ?? undefined,
    needs: isDraft ? undefined : filingNeeds(dto.needs),
    formData: dto.formData ?? {},
    fieldDefinitionsSnapshot: fields,
    layoutSnapshot: dto.layoutSnapshot ?? undefined,
    createdByUserId:
      dto.reportedByUserId != null ? toIdString(dto.reportedByUserId) : userId ?? undefined,
    syncStatus: 'synced',
    // Without it a draft filled on another tablet counted here as unsent work (issue S-53).
    ...(isDraft ? { draftSyncStatus: 'synced' as const } : {}),
    syncError: undefined,
    createdAt: dto.createdAt ?? now,
    updatedAt: dto.updatedAt ?? now,
    submittedAt: dto.submittedAt,
    syncedAt: dto.syncedAt ?? now,
    deviceTimeAt: dto.deviceTimeAt
  }
}
