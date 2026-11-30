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

const upsertFormDraft = vi.fn()
const discardFormDraft = vi.fn()
const submitFormFinal = vi.fn()

vi.mock('@/services/api', () => ({
  upsertFormDraft: (...args: unknown[]) => upsertFormDraft(...args),
  discardFormDraft: (...args: unknown[]) => discardFormDraft(...args),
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

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.formSubmissions.clear()
  upsertFormDraft.mockReset()
  discardFormDraft.mockReset()
  submitFormFinal.mockReset()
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
    expect(await getFormSubmission(row.localId)).toBeUndefined()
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

    expect(discardFormDraft).toHaveBeenCalledWith('55')
    expect(submitFormFinal).not.toHaveBeenCalled()
    expect(await getFormSubmission(row.localId)).toBeUndefined()
  })
})
