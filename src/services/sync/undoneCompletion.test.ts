import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LogSheetBundleDto } from '@/services/api'
import { getLogSheet, revertLogSheetToDraft, saveLogSheet } from '@/services/storage'
import { db } from '@/services/storage/db'
import { applyLogSheetBundle } from '@/services/sync/logSheetSync'
import type { LogSheet } from '@/types'

/**
 * «بازگشت به پیش‌نویس» on a completion the server never applied (issue S-36).
 *
 * The readings exist only on this tablet, so they stay marked as its own work: the next bundle
 * carries the server's empty round, and an unmarked reading loses to it.
 */

const USER = '7'
const SERVER_ID = '55'
const NOW = 1_700_000_000_000

function completion(overrides: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'r', localId: 'r', serverId: SERVER_ID, templateId: '3', templateName: 'راند روزانه',
    assigneeUserId: USER, localOwnerUserId: USER, status: 'submitted', syncStatus: 'pending',
    serverStatus: 'IN_PROGRESS', dueAt: Date.now() + 3_600_000, clientActionId: 'a-1', completedAt: NOW,
    entries: [{ assetId: '7', assetName: 'پمپ ۱', subFunctionCode: '', subFunctionTag: '', classId: '2',
      formData: { temp: 42 }, updatedAt: NOW, locallyEditedAt: NOW }],
    sheetFormData: { note: 'لوله ترک دارد' }, sheetFormLocallyEditedAt: NOW,
    createdAt: NOW, updatedAt: NOW, ...overrides
  } as LogSheet
}

/** The round as the server has it: open, still this operator's, nothing recorded. */
const emptyRound = {
  sheet: {
    id: Number(SERVER_ID), templateId: 3, templateName: 'راند روزانه', status: 'IN_PROGRESS',
    assigneeUserId: Number(USER), dueAt: Date.now() + 3_600_000, createdAt: NOW, updatedAt: NOW, sheetFormData: {}
  },
  entries: [{ assetId: 7, assetName: 'پمپ ۱', classId: 2, formData: {} }],
  context: null
} as unknown as LogSheetBundleDto

const row = async () => (await getLogSheet('r'))!

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(USER) })
})

describe('a completion taken back to draft before the server applied it', () => {
  it.each([
    ['undone while offline', {}],
    ['refused for a bad value', { syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR', serverKeptAt: NOW }]
  ] as [string, Partial<LogSheet>][])('keeps every answer through the next bundle: %s', async (_name, state) => {
    await saveLogSheet(completion(state))
    await revertLogSheetToDraft('r')
    await applyLogSheetBundle(emptyRound)

    expect((await row()).entries[0].formData).toEqual({ temp: 42 })
    expect((await row()).sheetFormData).toEqual({ note: 'لوله ترک دارد' })
    // Reported as progress too, so the server holds the readings before the round is finished again.
    expect((await row()).progressSyncStatus).toBe('pending')
    expect((await row()).serverKeptAt).toBeUndefined()
  })

  it('lets the server correct a completion that was delivered and then reopened', async () => {
    await saveLogSheet(completion({ syncStatus: 'synced', serverStatus: 'SUBMITTED' }))
    await revertLogSheetToDraft('r')
    await applyLogSheetBundle({ ...emptyRound,
      entries: [{ ...emptyRound.entries[0], formData: { temp: 50 } }] } as LogSheetBundleDto)

    expect((await row()).entries[0].formData).toEqual({ temp: 50 })
    expect((await row()).progressSyncStatus).toBeUndefined()
  })
})
