import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { db } from '@/services/storage/db'
import { saveAttachment, getAttachment } from '@/services/storage/attachments'
import {
  correctRejectedForm,
  saveReviewedFormDraft,
  createLocalFormDraft,
  markFormSubmissionLocallyFinal
} from '@/services/storage/formSubmissions'
import { pushPendingFormFinals } from '@/services/sync/formSubmitSync'
import { mapFormFieldSnapshots, formSchemaEvidence } from '@/services/forms/mapFormFields'
import { formCanStillCarryAttachmentReference } from '@/services/sync/attachmentIdTaken'
import type { LocalAttachment } from '@/types'

const order: string[] = []
const upsertFormDraft = vi.fn()
const submitFormFinal = vi.fn()
const uploadAttachment = vi.fn()
const deleteRemoteAttachment = vi.fn()

vi.mock('@/services/api', () => ({
  upsertFormDraft: (...args: unknown[]) => upsertFormDraft(...args),
  submitFormFinal: (...args: unknown[]) => submitFormFinal(...args),
  uploadAttachment: (...args: unknown[]) => uploadAttachment(...args),
  deleteRemoteAttachment: (...args: unknown[]) => deleteRemoteAttachment(...args)
}))

vi.mock('@/services/auth/sessionContext', () => ({
  getSessionUserId: vi.fn(async () => 'user-1')
}))

function signature(localId: string, id = 'sig-1', extra: Partial<LocalAttachment> = {}): LocalAttachment {
  return {
    id,
    formSubmissionLocalId: localId,
    fieldKey: 'operatorSig',
    kind: 'IMAGE',
    mimeType: 'image/png',
    sizeBytes: 8,
    blob: new Blob(['png'], { type: 'image/png' }),
    syncStatus: 'pending',
    createdAt: 1,
    createdByUserId: 'user-1',
    ...extra
  }
}

beforeEach(async () => {
  order.length = 0
  upsertFormDraft.mockReset()
  submitFormFinal.mockReset()
  uploadAttachment.mockReset()
  deleteRemoteAttachment.mockReset()
  upsertFormDraft.mockImplementation(async () => {
    order.push('draft')
    return { outcome: 'OK', submissionId: 12, status: 'DRAFT' }
  })
  uploadAttachment.mockImplementation(async () => {
    order.push('upload')
    return { id: 'sig-1' }
  })
  submitFormFinal.mockImplementation(async () => {
    order.push('submit')
    return { outcome: 'OK', submissionId: 12, status: 'SUBMITTED' }
  })
  if (!db.isOpen()) await db.open()
  await db.formSubmissions.clear()
  await db.attachments.clear()
  await db.logSheets.clear()
})

describe('a refusal met while preparing the filing (issue S-25)', () => {
  async function queuedWithSignature(): Promise<string> {
    const row = await createLocalFormDraft({
      formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1',
      fieldDefinitionsSnapshot: [], formData: { operatorSig: 'sig-1' }
    })
    await saveAttachment(signature(row.localId))
    await markFormSubmissionLocallyFinal(row.localId, { operatorSig: 'sig-1' })
    return row.localId
  }
  const stored = async (localId: string) => (await db.formSubmissions.where('localId').equals(localId).first())!

  // Each of these left the filing «در انتظار ارسال» for ever, with nothing said.
  it.each([
    ['403', new ApiError(403, 'دسترسی ندارید'), 'DENIED'],
    ['404', new ApiError(404, 'یافت نشد'), 'DENIED'],
    ['409 for an old app', new ApiError(409, 'نسخهٔ برنامه قدیمی است', { code: 'CLIENT_UPGRADE_REQUIRED' }), 'DENIED'],
    ['422', new ApiError(422, 'مقدار نامعتبر'), 'VALIDATION_ERROR'],
    ['a fault on this device', new Error('خراب'), 'DENIED']
  ])('%s is recorded with its reason, and nothing is lost', async (_name, error, outcome) => {
    const localId = await queuedWithSignature()
    upsertFormDraft.mockRejectedValue(error)

    expect(await pushPendingFormFinals()).toEqual({ synced: 0, failed: 1 })

    expect(await stored(localId)).toMatchObject({
      status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: outcome, syncError: error.message,
      formData: { operatorSig: 'sig-1' }
    })
    expect((await getAttachment('sig-1'))?.blob).toBeDefined()
    expect(submitFormFinal).not.toHaveBeenCalled()
  })

  it.each([0, 401, 408, 425, 429, 503])('%s says nothing about the filing, which stays queued', async status => {
    const localId = await queuedWithSignature()
    upsertFormDraft.mockRejectedValue(new ApiError(status, 'بعداً'))
    expect((await pushPendingFormFinals()).transientError).toBeTruthy()
    expect(await stored(localId)).toMatchObject({ syncStatus: 'pending' })
    expect((await stored(localId)).syncError).toBeUndefined()
  })

  async function queuedPlain(note: string): Promise<string> {
    const row = await createLocalFormDraft({
      formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1',
      fieldDefinitionsSnapshot: [], formData: { note }
    })
    await markFormSubmissionLocallyFinal(row.localId, { note })
    return row.localId
  }

  it('a filing the server fails on stays queued and does not hold back the ones behind it (S-31)', async () => {
    const poisoned = await queuedPlain('poisoned')
    const behind = await queuedPlain('behind')
    submitFormFinal.mockImplementation(async (request: { formData: { note: string } }) => {
      if (request.formData.note === 'poisoned') throw new ApiError(500, 'خطای داخلی')
      return { outcome: 'OK', submissionId: 13, status: 'SUBMITTED' }
    })

    const result = await pushPendingFormFinals()

    expect(result).toMatchObject({ synced: 1, failed: 1 })
    expect(result.transientError).toBeUndefined()
    expect(result.refusedError).toBeTruthy()
    expect(await stored(poisoned)).toMatchObject({ syncStatus: 'pending', formData: { note: 'poisoned' } })
    expect(await stored(behind)).toMatchObject({ syncStatus: 'synced' })
  })

  it('the same when the server fails while its draft is prepared', async () => {
    const poisoned = await queuedWithSignature()
    const behind = await queuedPlain('behind')
    upsertFormDraft.mockRejectedValue(new ApiError(500, 'خطای داخلی'))

    expect(await pushPendingFormFinals()).toMatchObject({ synced: 1, failed: 1 })
    expect(await stored(poisoned)).toMatchObject({ syncStatus: 'pending' })
    expect((await getAttachment('sig-1'))?.blob).toBeDefined()
    expect(await stored(behind)).toMatchObject({ syncStatus: 'synced' })
  })

  // Issue S-33: with the file store down every upload answers 503, and a filing without files is still taken.
  it.each([429, 503, 504])('a photograph answered %i holds its own filing and no other', async status => {
    const withPhoto = await queuedWithSignature()
    const behind = await queuedPlain('behind')
    uploadAttachment.mockRejectedValue(new ApiError(status, 'بعداً'))

    const result = await pushPendingFormFinals()
    expect(result).toMatchObject({ synced: 1, failed: 0 })
    expect(result.transientError).toBeUndefined()
    expect(await stored(withPhoto)).toMatchObject({ syncStatus: 'pending', formData: { operatorSig: 'sig-1' } })
    expect((await stored(withPhoto)).syncError).toBeUndefined()
    expect(await getAttachment('sig-1')).toMatchObject({ syncError: 'بعداً' })
    expect(await stored(behind)).toMatchObject({ syncStatus: 'synced' })

    uploadAttachment.mockResolvedValue({ id: 'sig-1' })
    expect(await pushPendingFormFinals()).toEqual({ synced: 1, failed: 0 })
    expect(await stored(withPhoto)).toMatchObject({ syncStatus: 'synced' })
  })

  it('a photograph this tablet gives up on holds its own filing and no other (S-35)', async () => {
    const withPhoto = await queuedWithSignature()
    const behind = await queuedPlain('behind')
    uploadAttachment.mockRejectedValue(new ApiError(0, 'زمان', { code: 'CLIENT_TIMEOUT' }))

    const result = await pushPendingFormFinals()
    expect(result).toMatchObject({ synced: 1, failed: 0 })
    expect(result.transientError).toBeUndefined()
    expect(await stored(withPhoto)).toMatchObject({ syncStatus: 'pending', formData: { operatorSig: 'sig-1' } })
    expect(await getAttachment('sig-1')).toMatchObject({ syncError: 'زمان', failedUploads: 1 })
    expect(await stored(behind)).toMatchObject({ syncStatus: 'synced' })
  })

  it.each([0, 401])('a photograph answered %i ends the pass, with nothing marked', async status => {
    const withPhoto = await queuedWithSignature()
    uploadAttachment.mockRejectedValue(new ApiError(status, 'قطع'))

    expect((await pushPendingFormFinals()).transientError).toBeTruthy()
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(await stored(withPhoto)).toMatchObject({ syncStatus: 'pending' })
    expect(await getAttachment('sig-1')).toMatchObject({ syncStatus: 'pending' })
  })

  it.each([403, 500])('a removal answered %s does not keep the filing on the tablet (S-31)', async status => {
    const localId = await queuedPlain('photo removed')
    await db.formSubmissions.where('localId').equals(localId).modify({ serverId: '12', serverStatus: 'DRAFT', serverUpdatedAt: 5 })
    await saveAttachment(signature(localId, 'old-photo', {
      formSubmissionId: '12', syncStatus: 'synced', pendingDelete: true, blob: undefined
    }))
    deleteRemoteAttachment.mockRejectedValue(new ApiError(status, 'نشد'))

    expect(await pushPendingFormFinals()).toMatchObject({ synced: 1, failed: 0 })
    expect(deleteRemoteAttachment).toHaveBeenCalled()
  })

  it('a removal that meets a dead link stops the pass, with everything kept', async () => {
    const localId = await queuedPlain('photo removed')
    await db.formSubmissions.where('localId').equals(localId).modify({ serverId: '12', serverStatus: 'DRAFT', serverUpdatedAt: 5 })
    await saveAttachment(signature(localId, 'old-photo', {
      formSubmissionId: '12', syncStatus: 'synced', pendingDelete: true, blob: undefined
    }))
    deleteRemoteAttachment.mockRejectedValue(new ApiError(0, 'قطع'))

    expect((await pushPendingFormFinals()).transientError).toBeTruthy()
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(await getAttachment('old-photo')).toBeDefined()
  })

  it('goes out by itself once the refusal no longer holds', async () => {
    const localId = await queuedWithSignature()
    upsertFormDraft.mockRejectedValueOnce(new ApiError(403, 'دسترسی ندارید'))
    await pushPendingFormFinals()
    expect(await pushPendingFormFinals()).toEqual({ synced: 1, failed: 0 })
    expect(await stored(localId)).toMatchObject({ syncStatus: 'synced', serverId: '12' })
    expect((await stored(localId)).syncError).toBeUndefined()
  })
})

describe('form final waits for signature and other media', () => {
  it('upserts a draft, uploads the signature, then submits', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [],
      formData: {}
    })
    await saveAttachment(signature(row.localId))
    await markFormSubmissionLocallyFinal(row.localId, {
      operatorSig: { type: 'signature', ids: ['sig-1'], signedAt: 1 }
    })

    await saveAttachment({
      ...signature('other', 'sheet-photo'),
      formSubmissionLocalId: undefined,
      logSheetLocalId: 'sheet-local',
      logSheetServerId: '9',
      assetId: '1',
      fieldKey: 'photo'
    })

    const result = await pushPendingFormFinals()
    expect(order).toEqual(['draft', 'upload', 'submit'])
    expect(result.synced).toBe(1)
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(uploadAttachment.mock.calls[0][0]).toMatchObject({ formSubmissionId: '12' })
    const stored = await db.formSubmissions.get(row.id)
    expect(stored?.formData).toMatchObject({ operatorSig: { ids: ['sig-1'] } })
    expect(await getAttachment('sig-1')).toMatchObject({ syncStatus: 'synced' })
    expect(await getAttachment('sheet-photo')).toMatchObject({ syncStatus: 'pending' })
  })

  it('does not submit, and does not mark the signature lost, when the upload is refused', async () => {
    uploadAttachment.mockImplementation(async () => {
      order.push('upload')
      throw new ApiError(409, 'Submitted form cannot be edited.')
    })
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [],
      formData: {}
    })
    await db.formSubmissions.update(row.id, { serverId: '12', serverStatus: 'DRAFT' })
    await saveAttachment(signature(row.localId, 'sig-1', { formSubmissionId: '12' }))
    await markFormSubmissionLocallyFinal(row.localId, {
      operatorSig: { type: 'signature', ids: ['sig-1'], signedAt: 1 }
    })

    const result = await pushPendingFormFinals()
    expect(order).toEqual(['upload'])
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(result.synced).toBe(0)
    const stored = await db.formSubmissions.get(row.id)
    expect(stored?.status).toBe('submitted')
    expect(stored?.syncStatus).toBe('pending')
    expect(stored?.formData).toMatchObject({ operatorSig: { ids: ['sig-1'] } })
    const sig = await getAttachment('sig-1')
    expect(sig?.blob).toBeTruthy()
    expect(sig?.permanentFailure).toBeUndefined()
    expect(sig?.id).toBe('sig-1')
  })

  it('still lets a not-yet-accepted final carry a new signature id', () => {
    expect(
      formCanStillCarryAttachmentReference({ syncStatus: 'pending', serverStatus: 'DRAFT' })
    ).toBe(true)
    expect(
      formCanStillCarryAttachmentReference({ syncStatus: 'pending', serverStatus: undefined })
    ).toBe(true)
    expect(
      formCanStillCarryAttachmentReference({ syncStatus: 'synced', serverStatus: 'SUBMITTED' })
    ).toBe(false)
  })
})


describe('form final media failure recovery', () => {
  it('submits the updated reference after an attachment id collision', async () => {
    uploadAttachment.mockRejectedValueOnce(new ApiError(409, 'taken', { code: 'ATTACHMENT_ID_TAKEN' }))
    const row = await createLocalFormDraft({
      formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: []
    })
    await saveAttachment(signature(row.localId))
    await markFormSubmissionLocallyFinal(row.localId, {
      operatorSig: { type: 'signature', ids: ['sig-1'], signedAt: 1 }
    })
    await pushPendingFormFinals()
    const stored = (await db.formSubmissions.get(row.id))!
    expect(submitFormFinal).toHaveBeenCalledTimes(1)
    expect(submitFormFinal.mock.calls[0][0].formData).toEqual(stored.formData)
    expect(submitFormFinal.mock.calls[0][0].formData.operatorSig.ids).not.toContain('sig-1')
  })

  it('never treats a permanently refused upload as delivered', async () => {
    uploadAttachment.mockRejectedValue(new ApiError(413, 'too large'))
    const row = await createLocalFormDraft({
      formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: []
    })
    await saveAttachment(signature(row.localId))
    await markFormSubmissionLocallyFinal(row.localId, {
      operatorSig: { type: 'signature', ids: ['sig-1'], signedAt: 1 }
    })
    await pushPendingFormFinals()
    await pushPendingFormFinals()
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(await db.formSubmissions.get(row.id)).toMatchObject({syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR'})
    expect((await getAttachment('sig-1'))!.blob).toBeTruthy()
  })
})


it('recovers a refused photo, replaces it, and confirms only the new file on final', async () => {
  const draft = await createLocalFormDraft({
    formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: []
  })
  const original = { operatorSig: { type: 'attachment', ids: ['photo-A'] }, note: 'keep' }
  await saveAttachment(signature(draft.localId, 'photo-A'))
  await markFormSubmissionLocallyFinal(draft.localId, original)
  uploadAttachment.mockRejectedValueOnce(new ApiError(413, 'too large'))
  await pushPendingFormFinals()
  const corrected = await correctRejectedForm(draft.localId)
  expect(corrected?.formData).toEqual(original)
  await saveAttachment(signature(draft.localId, 'photo-B', { formSubmissionId: '12' }))
  const revised = { ...original, operatorSig: { type: 'attachment', ids: ['photo-B'] } }
  await markFormSubmissionLocallyFinal(draft.localId, revised)
  expect(await getAttachment('photo-A')).toMatchObject({pendingDelete: true})
  expect((await pushPendingFormFinals()).synced).toBe(1)
  expect(await getAttachment('photo-A')).toBeUndefined()
  expect(await getAttachment('photo-B')).toMatchObject({syncStatus: 'synced'})
  expect(submitFormFinal.mock.calls[0][0]).toMatchObject({ ...formSchemaEvidence(draft),
    requireUploadedMedia: true, formData: revised })
})

it('queues a scoped removal for a server-only photo when the replacement is saved', async () => {
  const draft = await createLocalFormDraft({
    formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1',
    fieldDefinitionsSnapshot: mapFormFieldSnapshots([{ id: 2, key: 'photo', dataType: 'image', label: 'Photo' }]),
    formData: { photo: { type: 'attachment', ids: ['remote'] } }
  })
  await db.formSubmissions.update(draft.id, { serverId: '12', serverStatus: 'DRAFT' })
  await markFormSubmissionLocallyFinal(draft.localId, {})
  expect(await getAttachment('remote')).toMatchObject({
    pendingDelete: true, fieldKey: 'photo', formSubmissionId: '12', formSubmissionLocalId: draft.localId
  })
  expect((await pushPendingFormFinals()).synced).toBe(1)
  expect(await getAttachment('remote')).toBeUndefined()
})

it('retains a legacy filing for correction when its draft request is definitively refused', async () => {
  const draft = await createLocalFormDraft({
    formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1',
    fieldDefinitionsSnapshot: mapFormFieldSnapshots([{ key: 'operatorSig', label: 'Photo', dataType: 'image' }])
  })
  const values = { operatorSig: { type: 'attachment', ids: ['photo-A'] } }
  await saveAttachment(signature(draft.localId, 'photo-A'))
  await markFormSubmissionLocallyFinal(draft.localId, values)
  upsertFormDraft.mockRejectedValue(new ApiError(400, 'Invalid draft'))
  await pushPendingFormFinals()
  await pushPendingFormFinals()
  expect(upsertFormDraft).toHaveBeenCalledTimes(1)
  expect(upsertFormDraft.mock.calls[0][0].legacyFields[0].id).toBeUndefined()
  expect(submitFormFinal).not.toHaveBeenCalled()
  expect((await correctRejectedForm(draft.localId))?.formData).toEqual(values)
  expect((await getAttachment('photo-A'))?.blob).toBeTruthy()
})

it('preserves a stale final until the operator reviews the server draft', async () => {
  const draft = await createLocalFormDraft({
    formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: []
  })
  await db.formSubmissions.update(draft.id, { serverId: '12', serverUpdatedAt: 10 })
  await markFormSubmissionLocallyFinal(draft.localId, { note: 'offline' })
  submitFormFinal.mockResolvedValueOnce({ submissionId: 12, outcome: 'CONFLICT' })
  await pushPendingFormFinals()
  await pushPendingFormFinals()
  expect(submitFormFinal).toHaveBeenCalledTimes(1)
  expect(submitFormFinal.mock.calls[0][0].expectedUpdatedAt).toBe(10)
  expect(await db.formSubmissions.get(draft.id)).toMatchObject({
    formData: { note: 'offline' }, syncConflict: true, serverUpdatedAt: 10
  })
  const remote = { id: 12, formDefinitionId: 10, reporterUnitId: 1, subjectUnitId: 1,
    status: 'DRAFT', formData: { note: 'from panel' }, updatedAt: 20 }
  const reviewed = await saveReviewedFormDraft(draft.localId, remote, { note: 'compared' }, '1')
  expect(reviewed).toMatchObject({ syncConflict: false, status: 'draft', serverUpdatedAt: 20 })
  await markFormSubmissionLocallyFinal(draft.localId, reviewed.formData)
  await pushPendingFormFinals()
  expect(submitFormFinal.mock.calls[1][0]).toMatchObject({ expectedUpdatedAt: 20, formData: { note: 'compared' } })
})

it.each([0, 401, 408, 425, 429, 500, 503])('retries a final after HTTP %i with its original key', async status => {
  const row = await createLocalFormDraft({
    formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: []
  })
  await markFormSubmissionLocallyFinal(row.localId, { note: 'saved offline' })
  submitFormFinal.mockRejectedValueOnce(new ApiError(status, 'temporarily unavailable'))
  await pushPendingFormFinals()
  const pending = await db.formSubmissions.get(row.id)
  expect(pending).toMatchObject({ syncStatus: 'pending', formData: { note: 'saved offline' } })
  expect((await pushPendingFormFinals()).synced).toBe(1)
  expect(submitFormFinal.mock.calls.map(([body]) => body.clientActionId))
    .toEqual([pending?.clientActionId, pending?.clientActionId])
})
