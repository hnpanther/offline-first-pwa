import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, getLogSheetByServerId, saveLogSheet } from '@/services/storage'
import { archiveLogSheetForUser, getArchivedLogSheet } from '@/services/storage/logSheetArchive'
import { applyLogSheetBundle, mergeInboxIntoLocalSheets, toBatchPayload } from '@/services/sync/logSheetSync'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet } from '@/types'

/**
 * A server put back from a backup gives id 55 to a second round (backend V92, issue S-61). The readings
 * held for the first one must neither be shown in the second nor be delivered to it.
 */
const FIRST = '11111111-aaaa-4aaa-8aaa-000000000001'
const SECOND = '22222222-bbbb-4bbb-8bbb-000000000002'
const NOW = Date.now()

function held(overrides: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'first', localId: 'first', serverId: '55', roundKey: FIRST, templateId: '3', templateName: 'راند شب', scopeSummary: '',
    assigneeUserId: '7', localOwnerUserId: '7', status: 'draft', syncStatus: 'pending', serverStatus: 'IN_PROGRESS', dueAt: NOW + 3_600_000,
    entries: [{ assetId: '1', assetName: 'پمپ', subFunctionCode: '', subFunctionTag: '', classId: '2', formData: { temp: 91 }, locallyEditedAt: NOW }],
    createdAt: NOW, updatedAt: NOW, ...overrides
  }
}

const bundle = (roundKey: string | null) => ({
  sheet: { id: 55, roundKey, templateId: 3, templateName: 'راند صبح', status: 'IN_PROGRESS', assigneeUserId: 7, dueAt: NOW + 3_600_000 },
  entries: [{ assetId: 1, assetName: 'پمپ', classId: 2, formData: {} }],
  context: { assetClasses: [], assetEntries: [], fieldDefinitions: [] }
}) as unknown as LogSheetBundleDto

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.logSheets, db.logSheetUserArchives, db.attachments, db.nfcFaultReports, db.syncMeta].map(t => t.clear()))
  await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
})

describe('an id given to a second round', () => {
  it('opens the second round empty and keeps the first beside it', async () => {
    await saveLogSheet(held())
    await db.attachments.add({ id: 'photo', logSheetLocalId: 'first', logSheetServerId: '55', syncStatus: 'pending' } as never)
    await db.nfcFaultReports.add({ id: 'fault', logSheetServerId: '55', assetId: '1', syncStatus: 'pending' } as never)

    await mergeInboxIntoLocalSheets([bundle(SECOND)])

    const second = (await getLogSheetByServerId('55'))!
    expect(second).toMatchObject({ roundKey: SECOND, templateName: 'راند صبح' })
    expect(second.entries[0].formData).toEqual({})
    const first = (await getLogSheet('first'))!
    expect(first).toMatchObject({ serverId: '55~11111111', roundKey: FIRST })
    expect(first.entries[0].formData).toEqual({ temp: 91 })
    expect((await db.attachments.get('photo'))?.logSheetServerId).toBe('55~11111111')
    expect((await db.nfcFaultReports.get('fault'))?.logSheetServerId).toBe('55~11111111')
  })

  it('goes on offering a finished round under its own key, so the server never stores it on the other', async () => {
    await saveLogSheet(held({ status: 'submitted', clientActionId: 'a1', completedAt: NOW }))

    await applyLogSheetBundle(bundle(SECOND))

    expect(toBatchPayload((await getLogSheet('first'))!)).toMatchObject({ serverId: 55, roundKey: FIRST })
    expect((await getLogSheetByServerId('55'))?.roundKey).toBe(SECOND)
  })

  it('moves what another operator of this tablet left in the archive', async () => {
    await archiveLogSheetForUser(held(), '8')

    await applyLogSheetBundle(bundle(SECOND))

    expect(await getArchivedLogSheet('55', '8')).toBeUndefined()
    expect((await getArchivedLogSheet('55~11111111', '8'))?.entries[0].formData).toEqual({ temp: 91 })
  })

  it('merges as before when the key is the same, unknown, or not sent by an older server', async () => {
    for (const [mine, theirs] of [[FIRST, FIRST], [undefined, FIRST], [FIRST, null]] as const) {
      await db.logSheets.clear()
      await saveLogSheet(held({ roundKey: mine }))
      await applyLogSheetBundle(bundle(theirs))
      expect(await db.logSheets.count()).toBe(1)
      expect(await getLogSheetByServerId('55')).toMatchObject({ localId: 'first', roundKey: FIRST })
      expect((await getLogSheet('first'))!.entries[0].formData).toEqual({ temp: 91 })
    }
  })
})
