import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FormDraftRequest, FormSubmitRequest } from '@/services/api'
import { db } from '@/services/storage/db'
import { saveAttachment } from '@/services/storage/attachments'
import {
  createLocalFormDraft, getFormSubmission, markFormSubmissionLocallyFinal, queueFormDraftDiscard, saveLocalFormDraft
} from '@/services/storage/formSubmissions'
import { mergeOwnFormHistory } from '@/services/sync/formHistorySync'
import { pushPendingFormDrafts } from '@/services/sync/formDraftSync'
import { pushPendingFormFinals } from '@/services/sync/formSubmitSync'

/**
 * A server that keeps the rule of `FormSubmissionService.upsertDraft`: a save is accepted on the
 * version it was based on, or over a save this device itself sent. Its answers can be lost.
 */
const server = vi.hoisted(() => ({
  row: undefined as undefined | { note: unknown; actionId?: string; updatedAt: number; status: string },
  loseAnswer: false,
  calls: [] as string[]
}))

vi.mock('@/services/api', async () => {
  const { ApiError: Lost } = await import('@/services/api/client')
  const answer = (result: object) => {
    if (server.loseAnswer) { server.loseAnswer = false; throw new Lost(0, 'connection lost') }
    return result
  }
  const stale = (body: FormDraftRequest | FormSubmitRequest, own: (string | undefined)[]) =>
    server.row != null && server.row.updatedAt !== body.expectedUpdatedAt && !own.includes(server.row.actionId ?? 'none')
  const store = (body: FormDraftRequest | FormSubmitRequest, status: string) => {
    if (server.row?.status === 'DRAFT' || !server.row) {
      server.row = { note: body.formData?.note, actionId: body.clientActionId, updatedAt: (server.row?.updatedAt ?? 100) + 1, status }
    }
    return { outcome: 'OK', submissionId: 52, status, updatedAt: server.row.updatedAt }
  }
  const conflict = { outcome: 'CONFLICT', submissionId: 52, message: 'stale' }
  return {
    upsertFormDraft: vi.fn(async (body: FormDraftRequest) => {
      server.calls.push('draft')
      return answer(stale(body, [body.clientActionId, ...(body.unansweredActionIds ?? [])]) ? conflict : store(body, 'DRAFT'))
    }),
    submitFormFinal: vi.fn(async (body: FormSubmitRequest) => {
      server.calls.push('final')
      return answer(stale(body, []) ? conflict : store(body, 'SUBMITTED'))
    }),
    discardFormDraft: vi.fn(async (_id: string, _signal: unknown, version: { draftClientActionId?: string; unansweredActionIds?: string[]; expectedUpdatedAt?: number }) =>
      server.row?.updatedAt === version.expectedUpdatedAt || version.unansweredActionIds?.includes(server.row?.actionId ?? '')
        ? (server.row = undefined, { outcome: 'OK' }) : conflict),
    uploadAttachment: vi.fn(async () => { server.calls.push('upload'); return { id: 'photo' } }),
    deleteRemoteAttachment: vi.fn(async () => { server.calls.push('delete') })
  }
})

vi.mock('@/services/auth/sessionContext', () => ({ getSessionUserId: vi.fn(async () => 'user-1') }))

const form = () => createLocalFormDraft({
  formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData: { note: 'first' }
})

/** The save lands, its answer does not. */
async function loseTheSave() {
  server.loseAnswer = true
  await pushPendingFormDrafts()
  expect(server.row?.note).toBe('first')
}

const history = () => mergeOwnFormHistory([{
  id: 52, localId: currentLocalId, formDefinitionId: 10, reporterUnitId: 1, subjectUnitId: 1,
  status: 'DRAFT', updatedAt: server.row!.updatedAt, formData: { note: server.row!.note }, reportedByUserId: 'user-1'
} as never], new Map(), 'user-1')
let currentLocalId = ''

beforeEach(async () => {
  Object.assign(server, { row: undefined, loseAnswer: false, calls: [] })
  if (!db.isOpen()) await db.open()
  await db.formSubmissions.clear()
  await db.attachments.clear()
})

describe('a draft save whose answer was lost', () => {
  it('does not make the next edit a conflict', async () => {
    const row = await form()
    await loseTheSave()
    await saveLocalFormDraft(row.localId, { note: 'edited' })
    await pushPendingFormDrafts()

    const after = (await getFormSubmission(row.localId))!
    expect(server.row?.note).toBe('edited')
    expect(after).toMatchObject({ serverId: '52', serverUpdatedAt: server.row!.updatedAt, draftSyncStatus: 'synced' })
    expect(after.syncConflict).toBeFalsy()
    expect(after.unansweredDraftIds).toBeUndefined()
  })

  it.each([false, true])('does not make the final a conflict (history named the row first: %s)', async (named) => {
    const row = await form()
    currentLocalId = row.localId
    await loseTheSave()
    await markFormSubmissionLocallyFinal(row.localId, { note: 'finished' })
    if (named) {
      await history()
      expect((await getFormSubmission(row.localId))!.serverId).toBe('52')
    }
    await pushPendingFormFinals()

    expect(server.row).toMatchObject({ note: 'finished', status: 'SUBMITTED' })
    expect((await getFormSubmission(row.localId))!.syncStatus).toBe('synced')
  })

  it('still reaches a final that carries a photograph', async () => {
    const row = await form()
    currentLocalId = row.localId
    await saveAttachment({
      id: 'photo', formSubmissionLocalId: row.localId, fieldKey: 'picture', kind: 'IMAGE', mimeType: 'image/webp',
      sizeBytes: 3, blob: new Blob(['abc'], { type: 'image/webp' }), syncStatus: 'pending', createdAt: 1, createdByUserId: 'user-1'
    })
    await markFormSubmissionLocallyFinal(row.localId, { note: 'finished', picture: { type: 'attachment', ids: ['photo'] } })
    server.loseAnswer = true
    expect((await pushPendingFormFinals()).transientError).toBeTruthy()
    await history()
    await pushPendingFormFinals()

    expect(server.calls).toEqual(['draft', 'draft', 'upload', 'final'])
    expect(server.row).toMatchObject({ note: 'finished', status: 'SUBMITTED' })
  })

  it('is still a conflict when somebody else wrote after it', async () => {
    const row = await form()
    await loseTheSave()
    server.row = { note: 'written in the panel', actionId: 'web', updatedAt: 500, status: 'DRAFT' }
    await saveLocalFormDraft(row.localId, { note: 'edited' })
    await pushPendingFormDrafts()

    expect(server.row.note).toBe('written in the panel')
    const kept = (await getFormSubmission(row.localId))!
    expect(kept.syncConflict).toBe(true)
    expect(kept.formData.note).toBe('edited')
  })

  it('can be cancelled after an edit', async () => {
    const row = await form()
    currentLocalId = row.localId
    await loseTheSave()
    await saveLocalFormDraft(row.localId, { note: 'edited' })
    await history()
    await queueFormDraftDiscard(row.localId)
    await pushPendingFormDrafts()

    expect(server.row).toBeUndefined()
    expect(await getFormSubmission(row.localId)).toBeUndefined()
  })

  it('remembers a save the tablet died waiting for', async () => {
    const row = await form()
    server.loseAnswer = true
    await pushPendingFormDrafts()
    expect((await getFormSubmission(row.localId))!.unansweredDraftIds).toEqual([row.draftClientActionId])
  })
})
