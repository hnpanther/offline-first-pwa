import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import {
  NEW_FORM_RECOVERY_MAX_AGE_MS,
  parseEditorRecoveryKey,
  purgeOrphanEditorRecovery
} from '@/services/storage/editorRecovery'
import { createLocalFormDraft } from '@/services/storage/formSubmissions'
import type { LogSheet } from '@/types'

const SITE = 'https://site.test/api'

function roundKey(sheet: string, entry: string): string {
  return 'form-editor:round:' + JSON.stringify([SITE, '7', sheet]) + ':' + entry
}

function formKey(mode: 'edit' | 'new', id: string): string {
  return 'form-editor:' + JSON.stringify([SITE, '7', mode, id, 'schema-1'])
}

async function putSheet(localId: string) {
  await db.logSheets.put({
    id: localId,
    localId,
    status: 'draft',
    syncStatus: 'pending',
    entries: [],
    createdAt: 0,
    updatedAt: 0
  } as unknown as LogSheet)
}

/** Issue P-12: recovery rows go with their round or filing, and an unsaved new filing ages out. */
describe('editor recovery housekeeping', () => {
  beforeEach(async () => {
    await db.syncMeta.clear()
    await db.logSheets.clear()
    await db.formSubmissions.clear()
  })

  it('reads the parent out of each key shape', () => {
    expect(parseEditorRecoveryKey(roundKey('sheet-1', '42'))).toEqual({ kind: 'round', sheetLocalId: 'sheet-1' })
    // A site address holding `]:` must not end the array early.
    const odd = 'form-editor:round:' + JSON.stringify(['https://h/x]:y', '7', 'sheet-2']) + ':round-questions'
    expect(parseEditorRecoveryKey(odd)).toEqual({ kind: 'round', sheetLocalId: 'sheet-2' })
    expect(parseEditorRecoveryKey(formKey('edit', 'local-1'))).toEqual({ kind: 'form', mode: 'edit', id: 'local-1' })
    expect(parseEditorRecoveryKey(formKey('new', '15'))).toEqual({ kind: 'form', mode: 'new', id: '15' })
    expect(parseEditorRecoveryKey('form-editor:not-json')).toBeNull()
    expect(parseEditorRecoveryKey('lastBacklogReport')).toBeNull()
  })

  it('removes rows whose round or filing is gone and keeps rows whose parent remains', async () => {
    await putSheet('sheet-live')
    await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
    const draft = await createLocalFormDraft({
      formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData: {}
    })
    await db.syncMeta.bulkPut([
      { key: roundKey('sheet-live', '42'), value: { pressure: 3 } },
      { key: roundKey('sheet-purged', '42'), value: { pressure: 4 } },
      { key: roundKey('archive:55:7', '42'), value: { pressure: 5 } },
      { key: formKey('edit', draft.localId), value: { values: {}, unit: '1' } },
      { key: formKey('edit', 'discarded'), value: { values: {}, unit: '1' } },
      { key: 'form-editor:not-json', value: {} },
      { key: 'lastBacklogReport', value: { count: 0 } }
    ])

    await db.syncMeta.delete('sessionUserId')
    expect(await purgeOrphanEditorRecovery(1_000)).toBe(2)

    const left = (await db.syncMeta.toCollection().primaryKeys()).sort()
    expect(left).toEqual([
      formKey('edit', draft.localId),
      roundKey('archive:55:7', '42'),
      roundKey('sheet-live', '42'),
      'form-editor:not-json',
      'lastBacklogReport'
    ].sort())
  })

  it('ages out unsaved new-filing input, stamping a record that has no time yet', async () => {
    const now = 10 * NEW_FORM_RECOVERY_MAX_AGE_MS
    await db.syncMeta.bulkPut([
      { key: formKey('new', 'fresh'), value: { values: {}, unit: '1', savedAt: now - 1_000 } },
      { key: formKey('new', 'stale'), value: { values: {}, unit: '1', savedAt: now - NEW_FORM_RECOVERY_MAX_AGE_MS - 1 } },
      { key: formKey('new', 'legacy'), value: { values: { a: 1 }, unit: '1' } }
    ])

    expect(await purgeOrphanEditorRecovery(now)).toBe(1)
    expect(await db.syncMeta.get(formKey('new', 'stale'))).toBeUndefined()
    expect((await db.syncMeta.get(formKey('new', 'fresh')))?.value).toMatchObject({ savedAt: now - 1_000 })
    // The legacy row is kept and now ages from this pass.
    expect((await db.syncMeta.get(formKey('new', 'legacy')))?.value).toEqual({ values: { a: 1 }, unit: '1', savedAt: now })
    expect(await purgeOrphanEditorRecovery(now + NEW_FORM_RECOVERY_MAX_AGE_MS + 1)).toBe(2)
  })
})
