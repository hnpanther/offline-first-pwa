import { askedAnswers } from '@/utils/fieldDependencies'
import type { FormSubmissionDto } from '@/services/api'
import { mergeServerForm } from '@/services/forms/mergeServerForm'
import { attachmentIdsOf, attachmentKindForDataType, removeAttachment } from './attachments'
import { clockBehindMs, clockOffsetMs, serverNow } from '@/services/clock/serverClock'
import { v4 as uuidv4 } from 'uuid'
import { db } from '@/services/storage/db'
import { getSessionUserId } from '@/services/auth/sessionContext'
import type { FieldDefinition } from '@/types/sync'
import {
  coerceFormSubmissionServerStatus,
  type LocalAttachment,
  type LocalFormSubmission,
  type SyncStatus
} from '@/types'
import { hasUnsentDraftEdit, isFormUnderCorrection, isRefusedForm } from '@/services/sync/undelivered'
import { canBeSentAgain, fileAgain } from '@/services/sync/restoredServer'
import { isFormSubmissionVisibleToSession } from '@/utils/formSubmissionVisibility'
import { replaceAttachmentReference } from '@/utils/attachmentReference'
import { formEditorBaseDigest } from '@/utils/formEditorRecovery'
import { t } from '@/i18n'

export type FormSaveRefusal = 'discarded' | 'finalized' | 'changed' | 'gone'

/**
 * Nothing was written, so the caller must keep what was typed (issues S-42, S-43).
 *
 * Thrown rather than returned: a returned row looked like a saved one, and the page said «ذخیره شد»
 * over answers that were about to be deleted.
 */
export class FormSaveRefusedError extends Error {
  constructor(readonly refusal: FormSaveRefusal, readonly stored?: LocalFormSubmission) {
    super(t.forms.saveRefused[refusal])
    this.name = 'FormSaveRefusedError'
  }
}

/**
 * Whether this form submission may be pushed under the signed-in user.
 *
 * Fourth outbound-owned table — same rule as NFC fault reports and attachment rows:
 * a shared tablet keeps every user's undelivered work, and only the owner may deliver it.
 *
 * A row that names no author belongs to nobody (issue S-45). It used to belong to whoever was signed
 * in, so the next operator's session could deliver it under the wrong name. It waits for
 * {@link claimUnattributedForm} or for the server's history to name its author.
 */
export function isFormSubmissionOutboundOwnedByUser(
  row: Pick<LocalFormSubmission, 'createdByUserId'>,
  userId: string | null
): boolean {
  return !!userId && row.createdByUserId === userId
}

/** Draft upsert lane — open drafts this operator dirtied, not yet mirrored / remirrored. */
export function isFormDraftOwnedByUser(
  row: Pick<LocalFormSubmission, 'status' | 'createdByUserId' | 'locallyEditedAt' | 'draftSyncedAt' | 'syncConflict' | 'pendingDiscard'>,
  userId: string | null
): boolean {
  if (!isFormSubmissionOutboundOwnedByUser(row, userId)) return false
  if (row.pendingDiscard) return false
  if (row.status !== 'draft' || row.syncConflict) return false
  // Already mirrored at this exact edit stamp — wait for a newer save.
  return hasUnsentDraftEdit(row)
}

/** Final-submit lane — finished work waiting for a server outcome. */
export function isFormFinalOwnedByUser(
  row: Pick<LocalFormSubmission, 'status' | 'syncStatus' | 'lastSubmitOutcome' | 'createdByUserId' | 'clientActionId' | 'syncConflict' | 'pendingDiscard'>,
  userId: string | null
): boolean {
  if (!isFormSubmissionOutboundOwnedByUser(row, userId)) return false
  if (row.pendingDiscard) return false
  if (row.status !== 'submitted' || row.syncConflict) return false
  if (row.syncStatus === 'failed' && row.lastSubmitOutcome === 'VALIDATION_ERROR') return false
  // SyncManager serializes final passes; syncing may survive an interrupted attempt.
  if (!['pending', 'failed', 'syncing'].includes(row.syncStatus)) return false
  return true
}

export async function getFormSubmission(localId: string): Promise<LocalFormSubmission | undefined> {
  return db.formSubmissions.where('localId').equals(localId).first()
}

export async function getFormSubmissionById(id: string): Promise<LocalFormSubmission | undefined> {
  return db.formSubmissions.get(id)
}

/**
 * Personal list for the signed-in operator, scoped to accessible units.
 *
 * Unit filter is load-bearing on a shared tablet: IndexedDB holds every operator's
 * rows, and cross-unit filing stores a foreign `subjectUnitId` without granting
 * that other unit's operators a view of the row on this device.
 */
export async function getFormSubmissionsForUser(
  userId: string | null,
  opts?: {
    accessibleUnitIds?: ReadonlySet<string> | Iterable<string>
    plantWide?: boolean
  }
): Promise<LocalFormSubmission[]> {
  const all = await db.formSubmissions.orderBy('createdAt').reverse().toArray()
  const accessibleUnitIds = opts?.accessibleUnitIds ?? []
  const plantWide = opts?.plantWide === true
  return all.filter(r =>
    isFormSubmissionVisibleToSession(r, { userId, accessibleUnitIds, plantWide })
  )
}

export async function getAllFormSubmissions(): Promise<LocalFormSubmission[]> {
  return db.formSubmissions.toArray()
}

/** Drop a draft and the files that belong only to it. The server discard removes its copies. */
export async function deleteLocalFormDraft(localId: string): Promise<void> {
  const row = await getFormSubmission(localId)
  const files = await db.attachments.where('formSubmissionLocalId').equals(localId).toArray()
  await db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    for (const file of files) await db.attachments.delete(file.id)
    if (row) await db.formSubmissions.delete(row.id)
  })
}

/**
 * Author cancel. The row is marked and kept until the draft lane has asked the server,
 * so a save already in flight can still see the cancel and drop the draft it creates.
 * A filing the server already accepted is left alone.
 *
 * `'busy'`: the final submit of this filing is on the wire. Turning it into a discard now would
 * drop the final's action id, so the server's acceptance would be ignored while the server
 * keeps the filing — the operator would be told «cancelled» about a submitted form (issue
 * P-15). The caller says so and the operator tries again once the send has an outcome.
 */
export async function queueFormDraftDiscard(localId: string): Promise<'gone' | 'queued' | 'busy'> {
  return db.transaction('rw', db.formSubmissions, async (): Promise<'gone' | 'queued' | 'busy'> => {
    const row = await getFormSubmission(localId)
    if (!row) return 'gone'
    // A filing the server already accepted as final is not a draft to drop.
    if (row.status === 'submitted' && row.syncStatus === 'synced') return 'gone'
    if (row.status === 'submitted' && row.syncStatus === 'syncing') return 'busy'
    if (row.status !== 'draft' && row.status !== 'submitted') return 'gone'
    await db.formSubmissions.put({
      ...row,
      pendingDiscard: true,
      status: 'draft',
      syncStatus: 'pending',
      clientActionId: undefined,
      locallyEditedAt: undefined,
      updatedAt: Date.now()
    })
    // Keep the row until the draft lane runs. A save already in flight can still return a
    // server id after the network looks down; deleting now would leave that draft behind.
    return 'queued'
  })
}

export async function getPendingFormDiscards(userId: string | null): Promise<LocalFormSubmission[]> {
  const drafts = await db.formSubmissions.where('status').equals('draft').toArray()
  return drafts.filter(row => row.pendingDiscard === true && isFormSubmissionOutboundOwnedByUser(row, userId))
}

export async function getPendingFormDrafts(userId: string | null): Promise<LocalFormSubmission[]> {
  const drafts = await db.formSubmissions.where('status').equals('draft').toArray()
  return drafts.filter(r => isFormDraftOwnedByUser(r, userId))
}

/** This operator's filings that need them: see {@link isRefusedForm}. */
export async function getRefusedForms(userId: string | null): Promise<LocalFormSubmission[]> {
  if (!userId) return []
  return db.formSubmissions.where('createdByUserId').equals(userId).filter(isRefusedForm).toArray()
}

/** Refused filings this operator reopened and has not saved: see {@link isFormUnderCorrection}. */
export async function countFormsUnderCorrection(userId: string): Promise<number> {
  return db.formSubmissions.where('createdByUserId').equals(userId)
    .filter(row => isFormUnderCorrection(row) && !isRefusedForm(row)).count()
}

export async function getPendingFormFinals(userId: string | null): Promise<LocalFormSubmission[]> {
  // By sync status: the delivered history kept on the tablet is most of the finished rows (S-52).
  const undelivered = await db.formSubmissions.where('syncStatus').anyOf('pending', 'syncing', 'failed').toArray()
  return undelivered.filter(r => isFormFinalOwnedByUser(r, userId))
}

export async function putFormSubmission(row: LocalFormSubmission): Promise<void> {
  await db.formSubmissions.put(row)
}

export async function updateFormSubmission(
  localId: string,
  patch: Partial<LocalFormSubmission>
): Promise<void> {
  return db.transaction('rw', db.formSubmissions, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing) return
    await db.formSubmissions.put({ ...existing, ...patch, updatedAt: Date.now() })
  })
}

/**
 * Filings on this tablet that name no author, in the units this person works in (issue S-45).
 *
 * Only builds before the author became compulsory could write one. The list shows a title and a time,
 * never an answer: until somebody claims the filing, nobody here is known to be its author.
 */
export async function getUnattributedForms(opts: {
  accessibleUnitIds: ReadonlySet<string>
  plantWide?: boolean
}): Promise<LocalFormSubmission[]> {
  const rows = await db.formSubmissions.filter(row => !row.createdByUserId && !row.pendingDiscard).toArray()
  return rows.filter(row => opts.plantWide ||
    opts.accessibleUnitIds.has(row.reporterUnitId) || opts.accessibleUnitIds.has(row.subjectUnitId))
}

/** The signed-in person says «this one is mine». Never called by the app on its own. */
export async function claimUnattributedForm(localId: string): Promise<boolean> {
  const userId = await getSessionUserId()
  if (!userId) return false
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const row = await getFormSubmission(localId)
    if (!row || row.createdByUserId) return false
    await db.formSubmissions.update(row.id, { createdByUserId: userId })
    await db.attachments.where('formSubmissionLocalId').equals(localId)
      .filter(file => !file.createdByUserId).modify({ createdByUserId: userId })
    return true
  })
}

/**
 * Starts a filing. It needs a known author: a filing without one could not be opened again by the
 * person who typed it, and could be delivered by somebody else (issue S-45).
 */
export async function createLocalFormDraft(input: {
  lastSavedByName?: string
  recordedAt?: number
  schemaVersionId?: string
  formDefinitionId: string
  formCode?: string
  formTitle?: string
  reporterUnitId: string
  subjectUnitId: string
  fieldDefinitionsSnapshot: FieldDefinition[]
  layoutSnapshot?: LocalFormSubmission['layoutSnapshot']
  unitChoices?: LocalFormSubmission['unitChoices']
  formData?: Record<string, unknown>
}): Promise<LocalFormSubmission> {
  const createdByUserId = await getSessionUserId()
  if (!createdByUserId) throw new Error(t.forms.authorUnknown)
  const now = Date.now()
  const localId = uuidv4()
  const row: LocalFormSubmission = {
    id: localId,
    localId,
    formDefinitionId: input.formDefinitionId,
    schemaVersionId: input.schemaVersionId,
    lastSavedByName: input.lastSavedByName,
    formCode: input.formCode,
    formTitle: input.formTitle,
    reporterUnitId: input.reporterUnitId,
    subjectUnitId: input.subjectUnitId,
    status: 'draft',
    formData: askedAnswers(input.formData ?? {}, input.fieldDefinitionsSnapshot),
    fieldDefinitionsSnapshot: input.fieldDefinitionsSnapshot,
    ...(input.layoutSnapshot && input.layoutSnapshot.length > 0 ? { layoutSnapshot: input.layoutSnapshot } : {}),
    ...(input.unitChoices?.length ? { unitChoices: input.unitChoices } : {}),
    draftClientActionId: uuidv4(),
    syncStatus: 'pending',
    locallyEditedAt: now,
    draftSyncStatus: 'pending',
    createdAt: now,
    updatedAt: now,
    deviceTimeAt: input.recordedAt ?? serverNow(),
    createdByUserId
  }
  await db.formSubmissions.add(row)
  return row
}

/** Run inside the answer write transaction, including when a signature was cleared/replaced. */
async function reconcileRemovedMedia(form: LocalFormSubmission, next: Record<string, unknown>) {
  const local = await db.attachments.where('formSubmissionLocalId').equals(form.localId).toArray()
  for (const file of local) {
    if (file.createdByUserId && file.createdByUserId !== form.createdByUserId) continue
    if (file.pendingDelete) {
      if (attachmentIdsOf(next[file.fieldKey]).includes(file.id)) {
        await db.attachments.update(file.id, { pendingDelete: false })
      }
      continue
    }
    const before = attachmentIdsOf(form.formData?.[file.fieldKey])
    if (before.includes(file.id) && !attachmentIdsOf(next[file.fieldKey]).includes(file.id)) {
      await removeAttachment(file.id)
    }
  }
  // Reopened drafts can name server files that this tablet never downloaded.
  if (!form.serverId) return
  for (const field of form.fieldDefinitionsSnapshot ?? []) {
    const kind = field.dataType === 'lines' ? 'IMAGE' : attachmentKindForDataType(field.dataType)
    if (!kind) continue
    const kept = attachmentIdsOf(next[field.key])
    for (const id of attachmentIdsOf(form.formData[field.key])) {
      if (kept.includes(id) || await db.attachments.get(id)) continue
      await db.attachments.add({
        id, fieldKey: field.key, kind, formSubmissionLocalId: form.localId,
        formSubmissionId: form.serverId, createdByUserId: form.createdByUserId,
        createdAt: Date.now(), syncStatus: 'synced', pendingDelete: true, sizeBytes: 0, mimeType: ''
      })
    }
  }
}

/**
 * The files this form's author captured here that none of `answers` names: taken and then hidden by
 * another answer, taken again, or left by an edit that was never saved. While the form is a draft its
 * fields offer them back; the final submit removes them (issue S-58).
 */
export async function unusedCapturesOfForm(
  form: Pick<LocalFormSubmission, 'localId' | 'createdByUserId' | 'fieldDefinitionsSnapshot'>,
  answers: Record<string, unknown>
): Promise<LocalAttachment[]> {
  const asked = askedAnswers(await withRemintedFileIds(form.localId, answers), form.fieldDefinitionsSnapshot ?? [])
  return db.attachments.where('formSubmissionLocalId').equals(form.localId).filter(file =>
    !file.pendingDelete && (!file.createdByUserId || file.createdByUserId === form.createdByUserId) &&
    !attachmentIdsOf(asked[file.fieldKey]).includes(file.id)).toArray()
}

/** Local work the server has not received: an edit not yet mirrored, or a refused final being corrected. */
function hasUnsentAnswers(row: LocalFormSubmission): boolean {
  return !!row.underCorrection || hasUnsentDraftEdit(row)
}

/**
 * The editor's answers with every file id that was re-minted meanwhile put right (see
 * `attachmentIdTaken.ts`). That rewrite is this device's own bookkeeping, not somebody's edit: read as
 * an edit it would raise a conflict, and saved over it would drop the photograph.
 */
async function withRemintedFileIds(localId: string, answers: Record<string, unknown>): Promise<Record<string, unknown>> {
  const reminted = await db.attachments.where('formSubmissionLocalId').equals(localId)
    .filter(file => file.idRemintedFrom != null).toArray()
  let next = answers
  for (const file of reminted) {
    const { value, replaced } = replaceAttachmentReference(next[file.fieldKey], file.idRemintedFrom!, file.id,
      { lineRowId: file.lineRowId, lineColumnKey: file.lineColumnKey })
    if (replaced) next = { ...next, [file.fieldKey]: value }
  }
  return next
}

/**
 * Saves the editor's answers over the stored draft.
 *
 * `displayed` is the row the editor was showing. When the stored answers are no longer those, one of
 * two things happened:
 *
 * - **the server holds the stored version** (history refreshed a clean draft, or it was finalised):
 *   the typed answers are saved and marked as a conflict, and the two are compared on the page;
 * - **only this device holds it** (a second window saved, issue S-42): nothing is written and
 *   {@link FormSaveRefusedError} carries the stored row, because writing would destroy the only copy.
 */
export async function saveLocalFormDraft(
  localId: string,
  typed: Record<string, unknown>,
  reporterUnitId?: string,
  recordedAt = serverNow(),
  saverName?: string,
  displayed?: LocalFormSubmission
): Promise<LocalFormSubmission> {
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing) throw new FormSaveRefusedError('gone')
    if (existing.pendingDiscard) throw new FormSaveRefusedError('discarded', existing)
    const finalizedWhileOpen = displayed?.status === 'draft' && existing.status === 'submitted' &&
      existing.syncStatus === 'synced'
    if (existing.status !== 'draft' && !finalizedWhileOpen) throw new FormSaveRefusedError('finalized', existing)
    // Never an answer nobody is asked for (backend roadmap §84); its files go below, as any removed one.
    const formData = askedAnswers(await withRemintedFileIds(localId, typed), existing.fieldDefinitionsSnapshot ?? [])
    const answersMoved = displayed != null && formEditorBaseDigest(existing) !== formEditorBaseDigest(
      { ...displayed, formData: await withRemintedFileIds(localId, displayed.formData) })
    const serverHoldsStored = !hasUnsentAnswers(existing) && existing.serverUpdatedAt !== displayed?.serverUpdatedAt
    if (answersMoved && !finalizedWhileOpen && !serverHoldsStored) throw new FormSaveRefusedError('changed', existing)
    // A clean draft can be refreshed from history while its editor still displays older answers.
    const changedBehindEditor = finalizedWhileOpen || answersMoved
    if (!changedBehindEditor && !existing.syncConflict && !displayed?.syncConflict) await reconcileRemovedMedia(existing, formData)
    const now = Math.max(Date.now(), (existing.locallyEditedAt ?? 0) + 1, (existing.draftSyncedAt ?? 0) + 1)
    const next: LocalFormSubmission = {
      ...existing,
      formData,
      draftClientActionId: uuidv4(),
      status: 'draft',
      syncConflict: existing.syncConflict || !!displayed?.syncConflict || !!changedBehindEditor,
      lastSavedByName: saverName ?? existing.lastSavedByName,
      reporterUnitId: reporterUnitId ?? existing.reporterUnitId,
      subjectUnitId: reporterUnitId ?? existing.reporterUnitId,
      locallyEditedAt: now,
      draftSyncStatus: 'pending',
      draftSyncError: undefined,
      underCorrection: undefined,
      updatedAt: now,
      deviceTimeAt: recordedAt
    }
    await db.formSubmissions.put(next)
    return next
  })
}

/**
 * «ارسال نهایی»: saves what is on the screen and queues it, in one transaction (issue S-46).
 *
 * Saving and finalising used to be two, and the second wrote the answers it was handed: a save that
 * landed between them was replaced by the older answers and never sent. A conflict is saved as a
 * draft and returned as one, so the caller can tell that nothing was queued.
 */
export async function saveAndFinalizeForm(
  localId: string,
  formData: Record<string, unknown>,
  reporterUnitId: string,
  recordedAt: number,
  saverName: string | undefined,
  displayed: LocalFormSubmission
): Promise<LocalFormSubmission> {
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const saved = await saveLocalFormDraft(localId, formData, reporterUnitId, recordedAt, saverName, displayed)
    if (saved.syncConflict) return saved
    return (await markFormSubmissionLocallyFinal(localId, saved.formData, recordedAt)) ?? saved
  })
}

/**
 * Marks the row as locally finalised. Sync delivers it; never invents a server outcome.
 * The page goes through {@link saveAndFinalizeForm}, which checks what the editor was showing.
 * Required fields must already have been checked by the caller.
 */
export async function markFormSubmissionLocallyFinal(
  localId: string,
  formData: Record<string, unknown>,
  recordedAt = serverNow()
): Promise<LocalFormSubmission | undefined> {
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing || existing.pendingDiscard || existing.status !== 'draft' || existing.syncConflict) return existing
    await reconcileRemovedMedia(existing, formData)
    // Nothing would ever send or offer them after this; the dialog has just said how many there are.
    for (const file of await unusedCapturesOfForm(existing, formData)) await removeAttachment(file.id)
    const now = Date.now()
    const next: LocalFormSubmission = {
      ...existing,
      formData,
      status: 'submitted',
      clientActionId: existing.clientActionId ?? uuidv4(),
      syncStatus: 'pending',
      syncError: undefined,
      submittedAt: now,
      updatedAt: now,
      deviceTimeAt: recordedAt,
      clockOffsetMs: clockOffsetMs(),
      clockBehindMs: clockBehindMs(),
      // Final owns delivery from here; draft lane ignores submitted rows.
      locallyEditedAt: undefined,
      draftSyncStatus: existing.draftSyncStatus
    }
    await db.formSubmissions.put(next)
    return next
  })
}

/** Longer than any real run of unanswered saves; the server only needs the one it stored. */
const MAX_UNANSWERED_DRAFTS = 20

/** Written before the request leaves, so a tablet that dies while waiting still knows it was sent. */
export async function noteFormDraftSent(localId: string, actionId: string): Promise<void> {
  await db.transaction('rw', db.formSubmissions, async () => {
    const row = await getFormSubmission(localId)
    if (!row || row.unansweredDraftIds?.includes(actionId)) return
    await db.formSubmissions.update(row.id, {
      unansweredDraftIds: [...(row.unansweredDraftIds ?? []), actionId].slice(-MAX_UNANSWERED_DRAFTS)
    })
  })
}

/** Which version the server holds is not known, because a save was sent and never answered. */
export function formDraftBaseIsUnknown(row: LocalFormSubmission): boolean {
  return !!row.unansweredDraftIds?.length
}

export async function applyFormDraftSyncResult(
  localId: string,
  result: {
    serverId?: string
    outcome: string
    status?: string
    message?: string | null
    updatedAt?: number
    editedAt?: number
  }
): Promise<void> {
  return db.transaction('rw', db.formSubmissions, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing) return
    if (existing.syncConflict || (result.updatedAt != null && result.updatedAt < (existing.serverUpdatedAt ?? 0))) return
    if (existing.status !== 'draft') {
      // A local final can be queued while its draft HTTP acknowledgement is in flight.
      if (result.outcome === 'OK' && existing.syncStatus !== 'synced' && result.updatedAt != null &&
          result.updatedAt >= (existing.serverUpdatedAt ?? 0)) {
        await db.formSubmissions.update(existing.id, {
          serverId: result.serverId, serverUpdatedAt: result.updatedAt, unansweredDraftIds: undefined
        })
      }
      return
    }

    if (result.outcome === 'OK') {
      // Conditional clear: only clear dirty if no newer edit landed while the request flew.
      const stillSameEdit =
        result.editedAt != null &&
        existing.locallyEditedAt != null &&
        existing.locallyEditedAt === result.editedAt
      await db.formSubmissions.put({
        ...existing,
        serverId: result.serverId != null ? String(result.serverId) : existing.serverId,
        serverStatus: 'DRAFT',
        serverUpdatedAt: result.updatedAt ?? existing.serverUpdatedAt,
        unansweredDraftIds: undefined,
        // A save made meanwhile is still on this device only (issue S-57).
        draftSyncStatus: stillSameEdit || existing.locallyEditedAt == null ? 'synced' : 'pending',
        draftSyncedAt: stillSameEdit ? existing.locallyEditedAt : existing.draftSyncedAt,
        draftSyncError: undefined,
        updatedAt: Date.now()
      })
      return
    }

    await db.formSubmissions.put({
      ...existing,
      serverId: result.serverId ?? existing.serverId,
      syncConflict: result.outcome === 'CONFLICT' || existing.syncConflict,
      draftSyncStatus: 'failed',
      draftSyncError: result.message ?? result.outcome,
      updatedAt: Date.now()
    })
  })
}

export async function applyFormFinalSyncResult(
  localId: string,
  result: {
    actionId?: string
    updatedAt?: number
    serverId?: string
    outcome: string
    status?: string
    message?: string | null
  }
): Promise<void> {
  return db.transaction('rw', db.formSubmissions, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing) return

    if (existing.syncConflict || (result.actionId && result.actionId !== existing.clientActionId) ||
        (result.updatedAt != null && result.updatedAt < (existing.serverUpdatedAt ?? 0))) return
    const accepted = result.outcome === 'OK' || result.outcome === 'DUPLICATE'
    if (accepted) {
      // Prefer the server's status when present (SUBMITTED today; APPROVED/VOIDED later)
      // so a review/void API does not leave the local row disagreeing with the wire.
      const serverStatus =
        coerceFormSubmissionServerStatus(result.status) ??
        existing.serverStatus ??
        'SUBMITTED'
      const { deferredServerVersion: deferred, ...sent } = existing
      const delivered: LocalFormSubmission = {
        ...sent,
        serverId: result.serverId != null ? String(result.serverId) : existing.serverId,
        serverStatus,
        serverUpdatedAt: result.updatedAt ?? existing.serverUpdatedAt,
        status: 'submitted',
        syncStatus: 'synced',
        syncedAt: Date.now(),
        lastSubmitOutcome: result.outcome,
        syncError: undefined,
        updatedAt: Date.now()
      }
      // The feed already passed this version and will not send it again. A receipt newer than it means
      // the filing moved once more, and that later change is still ahead in the feed.
      const stillNews = deferred != null && (deferred.updatedAt ?? 0) >= (delivered.serverUpdatedAt ?? 0)
      await db.formSubmissions.put((stillNews && mergeServerForm(deferred, delivered)) || delivered)
      return
    }

    // Keep the work — never discard. Operator can reopen a VALIDATION_ERROR draft path later.
    await db.formSubmissions.put({
      ...existing,
      syncStatus: 'failed',
      lastSubmitOutcome: result.outcome,
      serverId: result.serverId ?? existing.serverId,
      syncConflict: result.outcome === 'CONFLICT' || existing.syncConflict,
      syncError: result.message ?? result.outcome,
      updatedAt: Date.now()
    })
  })
}

export async function setFormSubmissionSyncStatus(
  localId: string,
  syncStatus: SyncStatus,
  extra?: Partial<LocalFormSubmission>
): Promise<void> {
  return db.transaction('rw', db.formSubmissions, async () => {
    const existing = await getFormSubmission(localId)
    if (!existing) return
    if (existing.syncConflict) return
    await db.formSubmissions.put({ ...existing, syncStatus, ...extra, updatedAt: Date.now() })
  })
}


/** Explicit correction after a definite validation refusal; ambiguous transport failures stay queued. */
export async function correctRejectedForm(localId: string): Promise<LocalFormSubmission | undefined> {
  const userId = await getSessionUserId()
  return db.transaction('rw', db.formSubmissions, async () => {
    const row = await getFormSubmission(localId)
    if (!row || !isFormSubmissionOutboundOwnedByUser(row, userId) ||
        row.status !== 'submitted' || row.syncStatus !== 'failed' ||
        row.lastSubmitOutcome !== 'VALIDATION_ERROR') return undefined
    const next: LocalFormSubmission = {
      ...row, status: 'draft', syncStatus: 'pending', clientActionId: undefined,
      submittedAt: undefined, syncError: undefined, lastSubmitOutcome: undefined,
      underCorrection: { reason: row.syncError }, deferredServerVersion: undefined,
      // Correction alone must not send the rejected payload again. A deliberate save dirties it.
      locallyEditedAt: undefined, draftSyncedAt: undefined,
      draftSyncStatus: undefined, draftSyncError: undefined, updatedAt: Date.now()
    }
    await db.formSubmissions.put(next)
    return next
  })
}

/** The operator compared the server's answers and chose to save their local answers as a draft. */
export async function saveReviewedFormDraft(localId: string, remote: FormSubmissionDto,
  values: Record<string, unknown>, reporterUnitId: string, recordedAt?: number, saverName?: string): Promise<LocalFormSubmission> {
  const userId = await getSessionUserId()
  return db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const row = await getFormSubmission(localId)
    if (!row?.syncConflict || !isFormSubmissionOutboundOwnedByUser(row, userId) ||
        row.serverId !== String(remote.id) || String(remote.formDefinitionId) !== row.formDefinitionId ||
        remote.status !== 'DRAFT' || remote.updatedAt == null) {
      throw new Error('این نسخه برای اصلاح پیش‌نویس در دسترس نیست.')
    }
    await reconcileRemovedMedia(row, values)
    await reconcileRemovedMedia({ ...row, formData: remote.formData ?? {} }, values)
    // A restored server may have lost the files with the answers that named them (issue S-61).
    for (const file of await db.attachments.where('formSubmissionLocalId').equals(localId).toArray()) {
      if (canBeSentAgain(file) && !attachmentIdsOf(remote.formData?.[file.fieldKey]).includes(file.id)) {
        await db.attachments.put({ ...fileAgain(file), formSubmissionId: String(remote.id) })
      }
    }
    const next: LocalFormSubmission = {
      ...row, formData: values, reporterUnitId, subjectUnitId: reporterUnitId,
      deviceTimeAt: recordedAt ?? row.deviceTimeAt, lastSavedByName: saverName ?? row.lastSavedByName,
      status: 'draft', serverStatus: 'DRAFT', syncStatus: 'pending', syncConflict: false,
      draftSyncStatus: 'pending', serverUpdatedAt: remote.updatedAt, locallyEditedAt: Date.now(),
      draftSyncedAt: undefined, syncError: undefined, draftSyncError: undefined,
      lastSubmitOutcome: undefined, clientActionId: undefined, submittedAt: undefined,
      draftClientActionId: uuidv4(), unansweredDraftIds: undefined, updatedAt: Date.now()
    }
    await db.formSubmissions.put(next)
    return next
  })
}
