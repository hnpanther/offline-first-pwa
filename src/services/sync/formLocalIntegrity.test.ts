import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import {
  discardFormDraft, discardFormDraftByLocalId, fetchFormHistoryPage, submitFormFinal, upsertFormDraft,
  type FormSubmissionDto
} from '@/services/api'
import {
  applyFormFinalSyncResult, claimUnattributedForm, correctRejectedForm, createLocalFormDraft, FormSaveRefusedError,
  getFormSubmission, getPendingFormDrafts, getPendingFormFinals, getUnattributedForms, markFormSubmissionLocallyFinal,
  queueFormDraftDiscard, saveAndFinalizeForm, saveLocalFormDraft
} from '@/services/storage/formSubmissions'
import { mergeOwnFormHistory, pullOwnFormHistory } from '@/services/sync/formHistorySync'
import { pushPendingFormDrafts } from '@/services/sync/formDraftSync'
import { pushPendingFormFinals } from '@/services/sync/formSubmitSync'
import { isEligibleForFormLocalPurge } from '@/services/sync/cleanupFormSubmissions'
import { LOCAL_WORK } from '@/services/sync/localWork'
import { withDeliveryState } from '@/utils/formReadOnlyNotice'
import { isFormSubmissionVisibleToSession } from '@/utils/formSubmissionVisibility'
import type { LocalAttachment, LocalFormSubmission } from '@/types'

/** Answers one device holds, and what may never happen to them (issues S-42 to S-47 and S-50). */
vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(),
  fetchFormHistoryPage: vi.fn(), discardFormDraft: vi.fn(), discardFormDraftByLocalId: vi.fn(),
  upsertFormDraft: vi.fn(), submitFormFinal: vi.fn()
}))

const DAY = 24 * 60 * 60 * 1000
const newForm = (formData: Record<string, unknown> = { a: 0, b: 0 }) => createLocalFormDraft({
  formDefinitionId: '1', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData
})
const read = async (localId = 'x') => (await getFormSubmission(localId))!
const save = (row: LocalFormSubmission, formData: Record<string, unknown>) =>
  saveLocalFormDraft(row.localId, formData, '1', undefined, undefined, row)
const finalize = (row: LocalFormSubmission, formData: Record<string, unknown>) =>
  saveAndFinalizeForm(row.localId, formData, '1', 1, undefined, row)
const refusal = async (attempt: Promise<unknown>) => {
  const error = await attempt.then(() => null, (err: unknown) => err)
  expect(error).toBeInstanceOf(FormSaveRefusedError)
  return error as FormSaveRefusedError
}
const dto = (overrides: Partial<FormSubmissionDto>): FormSubmissionDto => ({
  id: 50, localId: 'x', formDefinitionId: 1, status: 'DRAFT', reporterUnitId: 1, subjectUnitId: 1,
  reportedByUserId: 7, formData: {}, ...overrides
})
const put = async (overrides: Partial<LocalFormSubmission>) => {
  await db.formSubmissions.put({
    id: 'x', localId: 'x', serverId: '50', serverUpdatedAt: 100, formDefinitionId: '1', reporterUnitId: '1',
    subjectUnitId: '1', status: 'submitted', syncStatus: 'pending', clientActionId: 'k', formData: { a: 'local' },
    fieldDefinitionsSnapshot: [], createdByUserId: '7', createdAt: 1, updatedAt: 1, ...overrides
  })
  return read()
}
const refused = () => put({ syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR', syncError: 'فشار خالی است' })

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.formSubmissions.clear(), db.attachments.clear(), db.syncMeta.clear()])
  await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
  vi.resetAllMocks()
})

describe('two editors of one draft (S-42)', () => {
  it('refuses the second save and leaves the first one stored', async () => {
    const opened = await newForm()
    const first = await save(opened, { a: 1, b: 0 })
    const refusedSave = await refusal(save(opened, { a: 0, b: 2 }))
    expect(refusedSave.refusal).toBe('changed')
    expect(refusedSave.stored?.formData).toEqual({ a: 1, b: 0 })
    expect(await read(opened.localId)).toEqual(first)
  })

  it('takes the second copy once the operator has compared the two', async () => {
    const opened = await newForm()
    await save(opened, { a: 1, b: 0 })
    const { stored } = await refusal(save(opened, { a: 0, b: 2 }))
    expect((await save(stored!, { a: 1, b: 2 })).formData).toEqual({ a: 1, b: 2 })
  })

  it('is not a conflict when only the server metadata moved', async () => {
    const opened = await newForm()
    vi.mocked(upsertFormDraft).mockResolvedValue({ outcome: 'OK', submissionId: 50, status: 'DRAFT', updatedAt: 200 })
    await pushPendingFormDrafts()
    expect((await read(opened.localId)).serverUpdatedAt).toBe(200)
    const saved = await save(opened, { a: 5, b: 0 })
    expect(saved).toMatchObject({ formData: { a: 5, b: 0 }, syncConflict: false })
  })

  it('refuses before touching a file the other window added', async () => {
    const opened = await newForm({ photo: null })
    const file = { id: 'f1', fieldKey: 'photo', kind: 'IMAGE', formSubmissionLocalId: opened.localId, createdAt: 1,
      syncStatus: 'pending', sizeBytes: 1, mimeType: 'image/webp', createdByUserId: '7' } as LocalAttachment
    await db.attachments.add(file)
    await save(opened, { photo: { type: 'attachment', ids: ['f1'] } })
    await refusal(save(opened, { photo: null }))
    expect(await db.attachments.get('f1')).toMatchObject({ syncStatus: 'pending' })
    expect((await db.attachments.get('f1'))?.pendingDelete).toBeFalsy()
  })

  it('keeps a photo whose id was re-minted while the editor was open', async () => {
    const answer = (id: string) => ({ photo: { type: 'attachment', ids: [id] } })
    const opened = await newForm(answer('old'))
    await db.attachments.add({ id: 'new', idRemintedFrom: 'old', fieldKey: 'photo', kind: 'IMAGE', createdAt: 1,
      formSubmissionLocalId: opened.localId, syncStatus: 'pending', sizeBytes: 1, mimeType: 'image/webp' } as LocalAttachment)
    await db.formSubmissions.update(opened.id, { formData: answer('new') })
    const saved = await save(opened, { ...answer('old'), note: 'typed' })
    expect(saved.formData).toEqual({ ...answer('new'), note: 'typed' })
    expect(await db.attachments.get('new')).toBeDefined()
  })
})

describe('a cancelled draft (S-43)', () => {
  it('takes no save and no final submit, whichever window asks', async () => {
    const opened = await newForm()
    await queueFormDraftDiscard(opened.localId)
    const reopened = await read(opened.localId)
    for (const displayed of [opened, reopened]) {
      expect((await refusal(save(displayed, { a: 9 }))).refusal).toBe('discarded')
      expect((await refusal(finalize(displayed, { a: 9 }))).refusal).toBe('discarded')
    }
    expect((await read(opened.localId)).formData).toEqual({ a: 0, b: 0 })
    vi.mocked(discardFormDraftByLocalId).mockResolvedValue({ outcome: 'NOT_FOUND' })
    await pushPendingFormDrafts()
    expect((await refusal(save(opened, { a: 9 }))).refusal).toBe('gone')
  })

  it('takes edits again when the server refuses the cancel', async () => {
    await put({ status: 'draft', clientActionId: undefined })
    await queueFormDraftDiscard('x')
    vi.mocked(discardFormDraft).mockResolvedValue({ outcome: 'DENIED', message: 'no' })
    await pushPendingFormDrafts()
    expect((await save(await read(), { a: 1 })).formData).toEqual({ a: 1 })
  })

  it('closes an editor that is open in another window', async () => {
    const opened = await newForm()
    await queueFormDraftDiscard(opened.localId)
    expect(withDeliveryState(opened, await read(opened.localId))).toMatchObject({ pendingDiscard: true, formData: { a: 0, b: 0 } })
  })
})

describe('correcting a refused filing (S-44)', () => {
  it('survives a newer server copy, says why it was refused, and sends nothing by itself', async () => {
    await refused()
    await correctRejectedForm('x')
    await mergeOwnFormHistory([dto({ updatedAt: 200, formData: { a: 'server' } })], new Map(), '7')
    expect(await read()).toMatchObject({ formData: { a: 'local' }, underCorrection: { reason: 'فشار خالی است' } })
    expect(await getPendingFormDrafts('7')).toHaveLength(0)
    expect(await getPendingFormFinals('7')).toHaveLength(0)
    expect(await LOCAL_WORK.forms.count('7')).toEqual({ waiting: 0, refused: 1 })
  })

  it('is sent after a deliberate save, on the version it was based on', async () => {
    await refused()
    const corrected = (await correctRejectedForm('x'))!
    const saved = await save(corrected, { a: 'fixed' })
    expect(saved.underCorrection).toBeUndefined()
    expect(await LOCAL_WORK.forms.count('7')).toEqual({ waiting: 0, refused: 0 })
    vi.mocked(upsertFormDraft).mockResolvedValue({ outcome: 'CONFLICT', submissionId: 50, message: 'stale' })
    await pushPendingFormDrafts()
    expect(vi.mocked(upsertFormDraft).mock.calls[0][0]).toMatchObject({ expectedUpdatedAt: 100, formData: { a: 'fixed' } })
    expect(await read()).toMatchObject({ syncConflict: true, formData: { a: 'fixed' } })
  })
})

describe('a filing with no known author (S-45)', () => {
  it('is not started before the person is known', async () => {
    await db.syncMeta.delete('sessionUserId')
    await expect(newForm()).rejects.toThrow('شناسهٔ کاربری')
    expect(await db.formSubmissions.count()).toBe(0)
  })

  it('an old one is nobody’s to send or open, and stays on the device', async () => {
    const row = await put({ createdByUserId: undefined })
    for (const user of ['7', '8']) {
      expect(await getPendingFormFinals(user)).toHaveLength(0)
      expect(isFormSubmissionVisibleToSession(row, { userId: user, accessibleUnitIds: ['1'] })).toBe(false)
    }
    expect(await getUnattributedForms({ accessibleUnitIds: new Set(['1']) })).toHaveLength(1)
    expect(await getUnattributedForms({ accessibleUnitIds: new Set(['2']) })).toHaveLength(0)
  })

  it('goes out under the person who claims it, and only once', async () => {
    await put({ createdByUserId: undefined })
    expect(await claimUnattributedForm('x')).toBe(true)
    await db.syncMeta.put({ key: 'sessionUserId', value: 8 })
    expect(await claimUnattributedForm('x')).toBe(false)
    expect(await getPendingFormFinals('7')).toHaveLength(1)
  })

  it('takes its author from the server’s own record', async () => {
    await put({ createdByUserId: undefined })
    await mergeOwnFormHistory([dto({ updatedAt: 200 })], new Map(), '7')
    expect(await read()).toMatchObject({ createdByUserId: '7', formData: { a: 'local' } })
  })
})

describe('finalising (S-46)', () => {
  it('never queues answers older than the stored ones', async () => {
    const first = await save(await newForm(), { a: 10 })
    await save(first, { a: 20 })
    expect((await refusal(finalize(first, { a: 10 }))).refusal).toBe('changed')
    expect(await read(first.localId)).toMatchObject({ status: 'draft', formData: { a: 20 } })
  })

  it('queues what is on the screen under one action id that survives a timeout', async () => {
    const queued = await finalize(await newForm(), { a: 30 })
    expect(queued).toMatchObject({ status: 'submitted', syncStatus: 'pending', formData: { a: 30 } })
    vi.mocked(submitFormFinal).mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(
      { outcome: 'DUPLICATE', submissionId: 50, status: 'SUBMITTED', updatedAt: 300 })
    await pushPendingFormFinals()
    db.close()
    await db.open()
    await pushPendingFormFinals()
    const keys = vi.mocked(submitFormFinal).mock.calls.map(([body]) => body.clientActionId)
    expect(keys).toEqual([queued.clientActionId, queued.clientActionId])
    expect((await read(queued.localId)).syncStatus).toBe('synced')
  })
})

describe('a server change that arrives before the receipt (S-47)', () => {
  const page = (item: FormSubmissionDto) => vi.mocked(fetchFormHistoryPage)
    .mockResolvedValueOnce({ ownerId: 7, next: 5, through: 5, hasMore: false, items: [item] })
  const receipt = (status: string, updatedAt: number) =>
    applyFormFinalSyncResult('x', { actionId: 'k', serverId: '50', outcome: 'DUPLICATE', status, updatedAt })

  it('is applied with the receipt, after a restart too', async () => {
    await put({})
    page(dto({ status: 'APPROVED', updatedAt: 300, verificationNumber: 'N-1', formData: { a: 'local', total: 9 } }))
    await pullOwnFormHistory()
    expect(await read()).toMatchObject({ status: 'submitted', syncStatus: 'pending', formData: { a: 'local' } })
    db.close()
    await db.open()
    await receipt('APPROVED', 300)
    const row = await read()
    expect(row).toMatchObject({ serverStatus: 'APPROVED', verificationNumber: 'N-1', formData: { a: 'local', total: 9 }, syncStatus: 'synced' })
    expect(row.deferredServerVersion).toBeUndefined()
  })

  it('brings a reopened filing back as a draft', async () => {
    await put({})
    page(dto({ status: 'DRAFT', updatedAt: 300, formData: { a: 'reopened' } }))
    await pullOwnFormHistory()
    await receipt('DRAFT', 300)
    expect(await read()).toMatchObject({ status: 'draft', formData: { a: 'reopened' } })
  })

  it('gives way to a receipt that is newer', async () => {
    await put({})
    page(dto({ status: 'DRAFT', updatedAt: 150, formData: { a: 'old draft' } }))
    await pullOwnFormHistory()
    await receipt('SUBMITTED', 300)
    expect(await read()).toMatchObject({ status: 'submitted', serverStatus: 'SUBMITTED', formData: { a: 'local' } })
  })
})

describe('how long a delivered form stays (S-50)', () => {
  const now = 200 * DAY
  const purged = async (at: number) => isEligibleForFormLocalPurge(await read(), at, { syncedMs: 30 * DAY } as never)

  it('counts from the final delivery, not from the draft', async () => {
    await mergeOwnFormHistory([dto({ updatedAt: 1, syncedAt: now - 60 * DAY })], new Map(), '7')
    await mergeOwnFormHistory([dto({ status: 'SUBMITTED', updatedAt: 2, syncedAt: now })], new Map(), '7')
    expect(await purged(now + 30 * DAY)).toBe(false)
    expect(await purged(now + 30 * DAY + 1)).toBe(true)
    // A later review does not start the window again.
    await mergeOwnFormHistory([dto({ status: 'APPROVED', updatedAt: 3, syncedAt: now + 20 * DAY })], new Map(), '7')
    expect(await purged(now + 30 * DAY + 1)).toBe(true)
  })

  it('starts again for a filing that was reopened and finished once more', async () => {
    await mergeOwnFormHistory([dto({ status: 'SUBMITTED', updatedAt: 1, syncedAt: now - 60 * DAY })], new Map(), '7')
    await mergeOwnFormHistory([dto({ status: 'DRAFT', updatedAt: 2, syncedAt: now - 60 * DAY })], new Map(), '7')
    await mergeOwnFormHistory([dto({ status: 'SUBMITTED', updatedAt: 3, syncedAt: now })], new Map(), '7')
    expect(await purged(now + DAY)).toBe(false)
  })

  it('never takes a row that was never finished here', async () => {
    const draft = await newForm()
    await markFormSubmissionLocallyFinal(draft.localId, { a: 1 })
    expect(isEligibleForFormLocalPurge(await read(draft.localId), now * 9, { syncedMs: 1 } as never)).toBe(false)
  })
})
