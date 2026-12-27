import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import { archiveLogSheetForUser, getArchivedLogSheet } from '@/services/storage/logSheetArchive'
import type { LogSheet, LogSheetEntryData } from '@/types'

const USER = '7'
const SERVER_ID = '91'
const NOW = 1_700_000_000_000

function entry(assetId: string, formData: Record<string, unknown>, edited?: number): LogSheetEntryData {
  return {
    assetId, assetName: `پمپ ${assetId}`, subFunctionCode: '', subFunctionTag: '', classId: '3', formData,
    ...(edited != null ? { locallyEditedAt: edited } : {})
  }
}

function round(entries: LogSheetEntryData[], overrides: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'r', localId: 'r', serverId: SERVER_ID, templateId: '4', templateName: 'راند',
    assigneeUserId: USER, localOwnerUserId: USER, status: 'draft', syncStatus: 'pending',
    serverStatus: 'IN_PROGRESS', entries, createdAt: NOW, updatedAt: NOW, ...overrides
  } as LogSheet
}

const archived = async () => (await getArchivedLogSheet(SERVER_ID, USER))!
const readings = async () => Object.fromEntries((await archived()).entries.map(e => [e.assetId, e.formData]))

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.logSheetUserArchives.clear()
})

/**
 * One archive row per round and operator. The round came back to the operator, who read some more
 * without restoring the first archive, and the tablet changed hands again (issue S-37).
 */
describe('a second archive of the same round for the same operator', () => {
  it('keeps the readings and round answers of the first that the second does not hold', async () => {
    await archiveLogSheetForUser(
      round([entry('1', { temp: 10 }, NOW), entry('2', {})], { sheetFormData: { note: 'لوله ترک دارد' } }), USER)
    await archiveLogSheetForUser(
      round([entry('1', {}), entry('2', { temp: 20 }, NOW + 1)], { sheetFormData: { checked: 'yes' } }), USER)

    expect(await readings()).toEqual({ 1: { temp: 10 }, 2: { temp: 20 } })
    expect((await archived()).sheetFormData).toEqual({ note: 'لوله ترک دارد', checked: 'yes' })
  })

  it('keeps an undelivered reading over the value the server holds from somebody else', async () => {
    await archiveLogSheetForUser(round([entry('1', { temp: 10 }, NOW)]), USER)
    await archiveLogSheetForUser(round([entry('1', { temp: 99 }), entry('2', { temp: 20 }, NOW + 1)]), USER)

    expect(await readings()).toEqual({ 1: { temp: 10 }, 2: { temp: 20 } })
  })

  it('takes the operator\'s newer reading of the same asset', async () => {
    await archiveLogSheetForUser(round([entry('1', { temp: 10 }, NOW)]), USER)
    await archiveLogSheetForUser(round([entry('1', { temp: 12 }, NOW + 5)]), USER)

    expect(await readings()).toEqual({ 1: { temp: 12 } })
  })

  it('does not replace a completion the server has not answered with a later draft', async () => {
    const done = { status: 'submitted', syncStatus: 'pending', clientActionId: 'a-1', completedAt: NOW } as const
    await archiveLogSheetForUser(round([entry('1', { temp: 10 }, NOW)], done), USER, { markRevoked: true })
    await archiveLogSheetForUser(round([entry('1', {}), entry('2', { temp: 20 }, NOW + 1)]), USER)

    expect(await archived()).toMatchObject({ status: 'submitted', completedAt: NOW })
    // The server may hold the first attempt, without the later reading.
    expect((await archived()).clientActionId).not.toBe('a-1')
    expect((await archived()).syncedAt).toBeUndefined()
    expect(await readings()).toEqual({ 1: { temp: 10 }, 2: { temp: 20 } })
  })

  it('does not bring back work the server already holds', async () => {
    const kept = { status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: 'SUPERSEDED', syncedAt: NOW } as const
    await archiveLogSheetForUser(round([entry('1', { temp: 10 }, NOW)], kept as Partial<LogSheet>), USER)
    await archiveLogSheetForUser(round([entry('1', {}), entry('2', { temp: 20 }, NOW + 1)]), USER)

    expect(await readings()).toEqual({ 1: {}, 2: { temp: 20 } })
  })
})
