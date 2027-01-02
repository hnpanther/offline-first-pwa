import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, saveLogSheet, updateLogSheetFrom } from '@/services/storage'
import { pushPendingLogSheetProgress } from '@/services/sync/progressSync'
import { holdsUndeliveredReadings, isLateProgressDue, isUndeliveredRound, nextEditMarker } from '@/services/sync/undelivered'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import type { LogSheet } from '@/types'

const pushLogSheetProgressBatch = vi.fn()
vi.mock('@/services/api', () => ({ pushLogSheetProgressBatch: (...args: unknown[]) => pushLogSheetProgressBatch(...args) }))

/** An edit made after the tablet's clock was set back, on another asset than the one last sent (S-59). */
const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const expired = (): LogSheet => ({
  id: 'r', localId: 'r', serverId: '55', templateId: '3', templateName: 'راند', scopeSummary: '',
  assigneeUserId: '7', localOwnerUserId: '7', status: 'draft', syncStatus: 'pending', serverStatus: 'EXPIRED',
  dueAt: NOW - 3 * HOUR, createdAt: NOW - 9 * HOUR, updatedAt: NOW - 9 * HOUR,
  entries: ['1', '2'].map(assetId => ({
    assetId, assetName: `پمپ ${assetId}`, subFunctionCode: '', subFunctionTag: '', classId: '2', formData: {}
  }))
})
const read = (assetId: string, temp: number) => updateLogSheetFrom('r', current => ({
  entries: current.entries.map(entry => entry.assetId === assetId
    ? applyOperatorEntrySave(entry, { temp }, 'nfc', Date.now(), nextEditMarker(current)) : entry),
  progressSyncStatus: 'pending'
}))
const row = async () => (await getLogSheet('r'))!

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.logSheets.clear(), db.logSheetUserArchives.clear(), db.syncMeta.clear()])
  await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
  pushLogSheetProgressBatch.mockReset()
  pushLogSheetProgressBatch.mockResolvedValue([{ localId: 'r', serverId: 55, outcome: 'EXPIRED', kept: true, savedAt: NOW }])
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  await saveLogSheet(expired())
})

describe('a clock set back after a late receipt', () => {
  it('counts and sends the next edit, and keeps when it was really taken', async () => {
    await read('1', 42)
    await pushPendingLogSheetProgress()
    expect(holdsUndeliveredReadings(await row())).toBe(false)

    vi.spyOn(Date, 'now').mockReturnValue(NOW - HOUR)
    await read('2', 50)

    const edited = await row()
    expect(edited.entries[1].createdAt).toBe(NOW - HOUR)
    expect(isLateProgressDue(edited)).toBe(true)
    expect(holdsUndeliveredReadings(edited)).toBe(true)
    expect(isUndeliveredRound(edited, NOW)).toBe(true)

    await pushPendingLogSheetProgress()
    const sent = pushLogSheetProgressBatch.mock.calls[1][0][0].entries as Array<{ assetId: number }>
    expect(sent.find(e => e.assetId === 2)).toMatchObject({ createdAt: NOW - HOUR })
    expect(holdsUndeliveredReadings(await row())).toBe(false)
    expect(isLateProgressDue(await row())).toBe(false)
  })

  it('stands above every marker the round has, whichever part of it carries the highest', () => {
    const round = (over: Partial<LogSheet>) => nextEditMarker({ ...expired(), ...over }, 100)
    expect(round({})).toBe(100)
    expect(round({ sheetFormLocallyEditedAt: 200 })).toBe(201)
    expect(round({ lateProgressSentMarker: 300 })).toBe(301)
    expect(round({ lateProgressKeptMarker: 400, lateProgressSentMarker: 300 })).toBe(401)
  })
})
