import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { unusedCapturesText } from '@/components/forms/FinalSubmitDialog'
import { submitFormFinal, upsertFormDraft } from '@/services/api'
import { db } from '@/services/storage/db'
import {
  createLocalFormDraft, getFormSubmission, saveAndFinalizeForm, saveLocalFormDraft, unusedCapturesOfForm
} from '@/services/storage/formSubmissions'
import { purgeLocalFormSubmissions } from '@/services/sync/cleanupFormSubmissions'
import { pushPendingFormDrafts } from '@/services/sync/formDraftSync'
import { pushPendingFormFinals } from '@/services/sync/formSubmitSync'
import { holdsUndeliveredAnswers } from '@/services/sync/undelivered'
import { addUnsent, unsentAtSignOut, unsentByOwner } from '@/services/sync/unsentByOwner'
import type { AttachmentKind, LocalAttachment, LocalFormSubmission } from '@/types'
import type { FieldDefinition } from '@/types/sync'

vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(),
  upsertFormDraft: vi.fn(), submitFormFinal: vi.fn(), uploadAttachment: vi.fn()
}))

const DAY = 24 * 60 * 60 * 1000
const field = (key: string, dataType: string, validation?: unknown) =>
  ({ id: key, key, label: key, dataType, order: 1, version: 1, validation }) as unknown as FieldDefinition
const whenOff = { dependsOn: { v: 1, effect: 'SHOW', match: 'ALL', when: [{ field: 'state', op: 'in', values: ['off'] }] } }
const read = async (localId: string) => (await getFormSubmission(localId))!
const counts = async () => addUnsent((await unsentByOwner()).values())

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.formSubmissions.clear(), db.attachments.clear(), db.syncMeta.clear()])
  await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
  vi.resetAllMocks()
  vi.mocked(submitFormFinal).mockResolvedValue({ outcome: 'OK', submissionId: 50, status: 'SUBMITTED', updatedAt: 200 } as never)
})

describe('a draft saved again while its first save was on its way (S-57)', () => {
  const save = (row: LocalFormSubmission, a: number) => saveLocalFormDraft(row.localId, { a }, '1', undefined, undefined, row)

  it('stays unsent, is said at sign-out, and goes out once on the next pass', async () => {
    const draft = await save(await createLocalFormDraft({
      formDefinitionId: '1', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData: { a: 0 }
    }), 1)
    vi.mocked(upsertFormDraft).mockImplementationOnce(async () => {
      await save(await read(draft.localId), 2)
      return { outcome: 'OK', submissionId: 50, updatedAt: 100 } as never
    })
    await pushPendingFormDrafts()

    expect(await read(draft.localId)).toMatchObject({ formData: { a: 2 }, draftSyncStatus: 'pending', serverId: '50' })
    expect((await unsentAtSignOut('7'))?.counts.forms).toBe(1)

    // The app was closed and opened again before the second one could go.
    db.close(); await db.open()
    vi.mocked(upsertFormDraft).mockResolvedValueOnce({ outcome: 'OK', submissionId: 50, updatedAt: 101 } as never)
    await pushPendingFormDrafts()
    await pushPendingFormDrafts()

    expect(vi.mocked(upsertFormDraft)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(upsertFormDraft).mock.calls[1][0].formData).toEqual({ a: 2 })
    expect((await read(draft.localId)).draftSyncStatus).toBe('synced')
    expect(await unsentAtSignOut('7')).toBeNull()
  })

  it('is recognised in a row an earlier build marked as sent', () => {
    const row = { status: 'draft', serverId: '50', draftSyncStatus: 'synced', syncStatus: 'pending', draftSyncedAt: 80 }
    expect(holdsUndeliveredAnswers({ ...row, locallyEditedAt: 200 } as LocalFormSubmission)).toBe(true)
    expect(holdsUndeliveredAnswers({ ...row, locallyEditedAt: 80 } as LocalFormSubmission)).toBe(false)
  })
})

describe.each<[AttachmentKind, string]>([['IMAGE', 'image'], ['VIDEO', 'video'], ['AUDIO', 'audio']])(
  'a hidden capture (S-58): %s', (kind, dataType) => {
    const fields = [field('state', 'select'), field('shot', dataType, whenOff)]
    const capture = (form: LocalFormSubmission, id: string, over: Partial<LocalAttachment> = {}) => db.attachments.put({
      id, fieldKey: 'shot', kind, formSubmissionLocalId: form.localId, createdByUserId: '7', mimeType: 'x/y',
      blob: new Blob(['x']), sizeBytes: 1, syncStatus: 'pending', createdAt: 1, ...over
    } as LocalAttachment)
    const draft = () => createLocalFormDraft({
      formDefinitionId: '1', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: fields, formData: {}
    })
    const named = (id: string) => ({ state: 'off', shot: { type: 'attachment', ids: [id] } })
    const finish = (row: LocalFormSubmission, answers: Record<string, unknown>) =>
      saveAndFinalizeForm(row.localId, answers, '1', 1, undefined, row)

    it('is offered back while the form is a draft and leaves with the final submit', async () => {
      const opened = await draft()
      await capture(opened, 'shot-1')
      // «خاموش», a photograph, and then «روشن» before the save.
      const saved = await saveLocalFormDraft(opened.localId, { ...named('shot-1'), state: 'on' }, '1', 1, undefined, opened)
      expect(await db.attachments.get('shot-1')).toBeDefined()
      expect((await unusedCapturesOfForm(saved, saved.formData)).map(f => f.id)).toEqual(['shot-1'])

      await finish(saved, { state: 'on' })
      expect(await db.attachments.count()).toBe(0)
      vi.mocked(upsertFormDraft).mockResolvedValue({ outcome: 'OK', submissionId: 50, updatedAt: 100 } as never)
      await pushPendingFormFinals()

      expect((await counts()).files).toBe(0)
      expect(await purgeLocalFormSubmissions([await read(opened.localId)], Date.now() + 400 * DAY)).toEqual([])
    })

    it('keeps the file the answer names, and a colleague’s', async () => {
      const opened = await draft()
      await capture(opened, 'used')
      await capture(opened, 'retake')
      await capture(opened, 'colleague', { createdByUserId: '8' })

      await finish(opened, named('used'))

      expect((await db.attachments.toArray()).map(f => f.id).sort()).toEqual(['colleague', 'used'])
    })

    it('asks the server to drop one it may already hold', async () => {
      const opened = await draft()
      await capture(opened, 'sent', { formSubmissionId: '50', syncStatus: 'synced' })

      await finish(opened, { state: 'on' })

      expect(await db.attachments.get('sent')).toMatchObject({ pendingDelete: true })
    })

    it('no longer holds back a form an earlier build delivered, while a named file still does', async () => {
      const opened = await draft()
      await capture(opened, 'left')
      const delivered = { ...opened, status: 'submitted' as const, syncStatus: 'synced' as const, serverStatus: 'SUBMITTED' as const, syncedAt: 1 }
      const later = Date.now() + 400 * DAY

      await db.formSubmissions.put({ ...delivered, formData: named('left') })
      expect(await purgeLocalFormSubmissions([await read(opened.localId)], later)).toHaveLength(1)
      expect(await db.attachments.count()).toBe(1)

      await db.formSubmissions.put({ ...delivered, formData: { state: 'on' } })
      expect(await purgeLocalFormSubmissions([await read(opened.localId)], later)).toEqual([])
      expect(await db.attachments.count()).toBe(0)
    })
  })

describe('the sentence before the final submit', () => {
  it('counts the files by kind, and says nothing when there are none', () => {
    expect(unusedCapturesText([])).toBeNull()
    expect(unusedCapturesText(['IMAGE', 'VIDEO', 'IMAGE'])).toContain('۲ عکس و ۱ ویدئو روی این تبلت')
  })
})
