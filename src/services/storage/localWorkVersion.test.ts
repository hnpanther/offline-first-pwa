import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import { localWorkVersion } from '@/services/storage/localWorkVersion'
import type { LogSheet } from '@/types'

/** Issue R-21: the counter moves on writes to the operator's work, and on nothing else. */
describe('local work version', () => {
  beforeEach(async () => {
    if (!db.isOpen()) await db.open()
  })

  it('moves when a round, a file or unsaved editor input is written', async () => {
    let before = localWorkVersion()
    await db.logSheets.put({ id: 'v1', localId: 'v1', status: 'draft', entries: [], createdAt: 0, updatedAt: 0 } as unknown as LogSheet)
    expect(localWorkVersion()).toBeGreaterThan(before)

    before = localWorkVersion()
    await db.syncMeta.put({ key: 'form-editor:["s","7","new","1","x"]', value: { values: {} } })
    expect(localWorkVersion()).toBeGreaterThan(before)

    before = localWorkVersion()
    await db.syncMeta.delete('form-editor:["s","7","new","1","x"]')
    expect(localWorkVersion()).toBeGreaterThan(before)
  })

  it('stays put for bookkeeping and reference data', async () => {
    const before = localWorkVersion()
    await db.syncMeta.put({ key: 'lastBacklogReport', value: { count: 0, at: 1 } })
    await db.syncMeta.put({ key: 'serverClock', value: { offsetMs: 1 } })
    await db.assetEntries.put({ id: 'a1', nfcTagId: 'T', classId: '1', createdAt: 0 } as never)
    expect(localWorkVersion()).toBe(before)
  })
})
