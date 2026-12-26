import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import {
  createLocalFormDraft,
  getFormSubmission,
  getPendingFormFinals,
  markFormSubmissionLocallyFinal,
  queueFormDraftDiscard,
  updateFormSubmission
} from '@/services/storage/formSubmissions'
import { pushPendingFormDrafts } from '@/services/sync/formDraftSync'
import { pushPendingFormFinals } from '@/services/sync/formSubmitSync'
import type { FieldDefinition } from '@/types/sync'

import { ApiError } from '@/services/api/client'

const upsertFormDraft = vi.fn()
const discardFormDraft = vi.fn()
const discardFormDraftByLocalId = vi.fn()
const submitFormFinal = vi.fn()

vi.mock('@/services/api', () => ({
  upsertFormDraft: (...args: unknown[]) => upsertFormDraft(...args),
  discardFormDraft: (...args: unknown[]) => discardFormDraft(...args),
  discardFormDraftByLocalId: (...args: unknown[]) => discardFormDraftByLocalId(...args),
  submitFormFinal: (...args: unknown[]) => submitFormFinal(...args)
}))

vi.mock('@/services/auth/sessionContext', () => ({
  getSessionUserId: vi.fn(async () => 'user-1')
}))

vi.mock('@/services/sync/attachmentSync', () => ({
  syncPendingFormAttachments: vi.fn(async () => undefined)
}))

const field: FieldDefinition = {
  id: 'f1',
  classId: '',
  key: 'note',
  label: 'یادداشت',
  dataType: 'text',
  required: false,
  order: 0,
  version: 1,
  deleted: false,
  synced: true,
  createdAt: 0,
  updatedAt: 0
}

async function draftWithId(id: string, note: string) {
  const row = await createLocalFormDraft({
    formDefinitionId: '10',
    reporterUnitId: '1',
    subjectUnitId: '1',
    fieldDefinitionsSnapshot: [field],
    formData: { note }
  })
  await db.formSubmissions.delete(row.id)
  const renamed = { ...row, id, localId: id }
  await db.formSubmissions.put(renamed)
  return renamed
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.formSubmissions.clear()
  upsertFormDraft.mockReset()
  discardFormDraft.mockReset()
  discardFormDraftByLocalId.mockReset()
  discardFormDraftByLocalId.mockResolvedValue({ outcome: 'NOT_FOUND' })
  submitFormFinal.mockReset()
})

describe('a finished form', () => {
  it('is delivered with what is known of the clock it was finished on (backend V81)', async () => {
    const row = await draftWithId('clocked', 'x')
    await markFormSubmissionLocallyFinal(row.localId, { note: 'x' })
    await updateFormSubmission(row.localId, { clockOffsetMs: 7_200_000, clockBehindMs: 900_000 })
    upsertFormDraft.mockResolvedValue({ outcome: 'OK', submissionId: 1 })
    submitFormFinal.mockResolvedValue({ outcome: 'OK', submissionId: 1 })
    await pushPendingFormFinals()
    expect(submitFormFinal.mock.calls[0]?.[0]).toMatchObject({ clientClockOffsetMs: 7_200_000, clientClockBehindMs: 900_000 })
  })
})

describe('cancelling a form draft', () => {
  it('does not send a local final that the operator cancelled before the server accepted it', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [field],
      formData: { note: 'x' }
    })
    await markFormSubmissionLocallyFinal(row.localId, { note: 'x' })
    expect(await queueFormDraftDiscard(row.localId)).toBe('queued')

    const cancelled = await getFormSubmission(row.localId)
    expect(cancelled?.status).toBe('draft')
    expect(cancelled?.pendingDiscard).toBe(true)
    expect(await getPendingFormFinals('user-1')).toEqual([])

    await pushPendingFormDrafts()
    await pushPendingFormFinals()
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(upsertFormDraft).not.toHaveBeenCalled()
    expect(discardFormDraftByLocalId).toHaveBeenCalledWith(row.localId, undefined, { draftClientActionId: row.draftClientActionId })
    expect(await getFormSubmission(row.localId)).toBeUndefined()
  })

  it('keeps a cancelled never-confirmed draft when the discard itself cannot reach the server', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [field],
      formData: { note: 'x' }
    })
    expect(await queueFormDraftDiscard(row.localId)).toBe('queued')
    discardFormDraftByLocalId.mockRejectedValue(new ApiError(0, 'offline'))

    await pushPendingFormDrafts()

    const kept = await getFormSubmission(row.localId)
    expect(kept?.pendingDiscard).toBe(true)
    expect(kept?.serverId).toBeUndefined()
  })

  it('discards the server draft an in-flight save created after the operator cancelled', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [field],
      formData: { note: 'x' }
    })
    upsertFormDraft.mockImplementation(async () => {
      await updateFormSubmission(row.localId, { pendingDiscard: true, status: 'draft' })
      return { outcome: 'OK', submissionId: 55, status: 'DRAFT' }
    })
    discardFormDraft.mockResolvedValue({ outcome: 'OK' })

    await pushPendingFormDrafts()

    expect(discardFormDraft).toHaveBeenCalledWith('55', undefined, expect.any(Object))
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(await getFormSubmission(row.localId)).toBeUndefined()
  })

  it('sends the answers saved while an earlier draft in the same pass was in flight', async () => {
    const first = await draftWithId('a-first', 'first')
    const second = await draftWithId('b-second', 'stale')
    const sent = new Map<string, unknown>()
    upsertFormDraft.mockImplementation(async (body: { localId: string; formData: { note: string } }) => {
      sent.set(body.localId, body.formData.note)
      if (body.localId === first.localId) {
        await updateFormSubmission(second.localId, {
          formData: { note: 'fresh' },
          locallyEditedAt: Date.now() + 5
        })
      }
      return { outcome: 'OK', submissionId: 9, status: 'DRAFT', updatedAt: Date.now() }
    })

    await pushPendingFormDrafts()

    expect(sent.get(second.localId)).toBe('fresh')
  })

  it('discards a server draft created by a save that was in flight when the operator went offline and cancelled', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [field],
      formData: { note: 'x' }
    })
    const online = Object.getOwnPropertyDescriptor(navigator, 'onLine')
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    upsertFormDraft.mockImplementation(async () => {
      expect(await queueFormDraftDiscard(row.localId)).toBe('queued')
      expect(await getFormSubmission(row.localId)).toBeTruthy()
      return { outcome: 'OK', submissionId: 55, status: 'DRAFT' }
    })
    discardFormDraft.mockResolvedValue({ outcome: 'OK' })

    try {
      await pushPendingFormDrafts()
    } finally {
      if (online) Object.defineProperty(navigator, 'onLine', online)
    }

    expect(discardFormDraft).toHaveBeenCalledWith('55', undefined, expect.any(Object))
    expect(await getFormSubmission(row.localId)).toBeUndefined()
  })
  it('refuses to cancel a final whose submit is on the wire, so its acceptance is not ignored (issue P-15)', async () => {
    const row = await createLocalFormDraft({
      formDefinitionId: '10',
      reporterUnitId: '1',
      subjectUnitId: '1',
      fieldDefinitionsSnapshot: [field],
      formData: { note: 'x' }
    })
    const finalised = await markFormSubmissionLocallyFinal(row.localId, { note: 'x' })
    await updateFormSubmission(row.localId, { syncStatus: 'syncing' })

    expect(await queueFormDraftDiscard(row.localId)).toBe('busy')

    const kept = await getFormSubmission(row.localId)
    expect(kept?.status).toBe('submitted')
    expect(kept?.pendingDiscard).toBeFalsy()
    expect(kept?.clientActionId).toBe(finalised?.clientActionId)
  })
})
