import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, saveLogSheet, updateLogSheetFrom } from '@/services/storage'
import { pushPendingLogSheetProgress } from '@/services/sync/progressSync'
import { applyLogSheetBundle, mergeInboxIntoLocalSheets, toBatchPayload } from '@/services/sync/logSheetSync'
import { markBeforeServerRead, resetDeliveryOrderForTests } from '@/services/sync/deliveryOrder'
import { nextEditMarker } from '@/services/sync/undelivered'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet } from '@/types'

const pushLogSheetProgressBatch = vi.fn()
vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(),
  pushLogSheetProgressBatch: (...args: unknown[]) => pushLogSheetProgressBatch(...args)
}))

/**
 * A reading the server took while an inbox answer was on its way (issue S-55). The answer still says
 * what the reading replaced, and the accepted push has cleared the only mark that said otherwise.
 */
const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const OPERATOR = '7'

const stored = (): LogSheet => ({
  id: 'r', localId: 'r', serverId: '55', templateId: '3', templateName: 'راند', scopeSummary: '',
  assigneeUserId: OPERATOR, localOwnerUserId: OPERATOR, status: 'draft', syncStatus: 'pending',
  serverStatus: 'IN_PROGRESS', dueAt: NOW + HOUR, createdAt: NOW - HOUR, updatedAt: NOW - HOUR,
  entries: ['1', '2'].map(assetId => ({
    assetId, assetName: `پمپ ${assetId}`, subFunctionCode: '', subFunctionTag: '', classId: '2',
    formData: { temp: 65 }, createdAt: NOW - HOUR, updatedAt: NOW - HOUR, filledVia: 'nfc' as const
  }))
})

/** What the server says; asset 1 and 2 hold 65 unless told otherwise. */
const bundle = (values: Record<string, { formData: Record<string, unknown>; updatedAt?: number; filledByName?: string }> = {},
  sheet: Partial<LogSheetBundleDto['sheet']> = {}) => ({
  sheet: {
    id: 55, templateId: 3, templateName: 'راند', status: 'IN_PROGRESS', assigneeUserId: Number(OPERATOR),
    dueAt: NOW + HOUR, createdAt: NOW - HOUR, updatedAt: NOW - HOUR, ...sheet
  },
  entries: [1, 2].map(assetId => ({
    assetId, assetName: `پمپ ${assetId}`, classId: 2,
    createdAt: NOW - HOUR, updatedAt: NOW - HOUR, ...(values[String(assetId)] ?? { formData: { temp: 65 } })
  })),
  context: null
}) as unknown as LogSheetBundleDto

const row = async () => (await getLogSheet('r'))!
const reading = async (assetId = '1') => (await row()).entries.find(e => e.assetId === assetId)!
const read = (assetId: string, formData: Record<string, unknown>) => updateLogSheetFrom('r', current => ({
  entries: current.entries.map(entry => entry.assetId === assetId
    ? applyOperatorEntrySave(entry, formData, 'manual', Date.now(), nextEditMarker(current)) : entry),
  progressSyncStatus: 'pending'
}))

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.logSheets.clear(), db.logSheetUserArchives.clear(), db.syncMeta.clear()])
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(OPERATOR) })
  resetDeliveryOrderForTests()
  pushLogSheetProgressBatch.mockReset()
  pushLogSheetProgressBatch.mockResolvedValue([{ localId: 'r', serverId: 55, outcome: 'SAVED', savedAt: NOW }])
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  await saveLogSheet(stored())
})

describe('an inbox answer older than a delivered reading', () => {
  it('leaves the reading, its times and how it was taken, and the final carries it', async () => {
    await read('1', { temp: 82 })
    const mark = markBeforeServerRead()
    await pushPendingLogSheetProgress()

    await mergeInboxIntoLocalSheets([bundle()], { readMark: mark })

    expect(await reading()).toMatchObject({ formData: { temp: 82 }, updatedAt: NOW, filledVia: 'manual' })
    expect((await reading()).locallyEditedAt).toBeUndefined()
    const sent = toBatchPayload({ ...await row(), status: 'submitted' }).entries!
    expect(sent.find(e => String(e.assetId) === '1')).toMatchObject({ formData: { temp: 82 }, updatedAt: NOW })
  })

  it('leaves a delivered clear empty', async () => {
    await read('1', { temp: '' })
    const mark = markBeforeServerRead()
    await pushPendingLogSheetProgress()

    await mergeInboxIntoLocalSheets([bundle()], { readMark: mark })

    expect((await reading()).formData).toEqual({ temp: '' })
  })

  it('still speaks for every other asset', async () => {
    await read('1', { temp: 82 })
    const mark = markBeforeServerRead()
    await pushPendingLogSheetProgress()

    await mergeInboxIntoLocalSheets(
      [bundle({ 2: { formData: { temp: 70 }, filledByName: 'سارا' } })], { readMark: mark })

    expect(await reading('2')).toMatchObject({ formData: { temp: 70 }, filledByName: 'سارا' })
  })

  it('protects an answer opened from the fill page the same way', async () => {
    await read('1', { temp: 82 })
    const readMark = markBeforeServerRead()
    await pushPendingLogSheetProgress()

    await applyLogSheetBundle(bundle(), { readMark })

    expect((await reading()).formData).toEqual({ temp: 82 })
  })
})

describe('what the protection never covers', () => {
  it('a read that began after the delivery: a supervisor’s correction arrives', async () => {
    await read('1', { temp: 82 })
    await pushPendingLogSheetProgress()
    const mark = markBeforeServerRead()

    await mergeInboxIntoLocalSheets(
      [bundle({ 1: { formData: { temp: 90 }, updatedAt: NOW + 5, filledByName: 'سارا' } })], { readMark: mark })

    expect(await reading()).toMatchObject({ formData: { temp: 90 }, updatedAt: NOW + 5, filledByName: 'سارا' })
  })

  it('a push the server refused: the reading keeps its own mark instead', async () => {
    pushLogSheetProgressBatch.mockResolvedValue([{ localId: 'r', serverId: 55, outcome: 'VALIDATION_ERROR', error: 'x' }])
    await read('1', { temp: 82 })
    const mark = markBeforeServerRead()
    await pushPendingLogSheetProgress()

    await mergeInboxIntoLocalSheets([bundle()], { readMark: mark })

    expect(await reading()).toMatchObject({ formData: { temp: 82 }, locallyEditedAt: NOW })
  })

  it('a round given to somebody else: their readings are shown', async () => {
    await read('1', { temp: 82 })
    const mark = markBeforeServerRead()
    await pushPendingLogSheetProgress()
    await db.syncMeta.put({ key: 'sessionUserId', value: 9 })

    await mergeInboxIntoLocalSheets([bundle({}, { assigneeUserId: 9 })], { readMark: mark })

    expect((await reading()).formData).toEqual({ temp: 65 })
  })

  it('an edit made after the push: it stays marked and is sent again', async () => {
    await read('1', { temp: 82 })
    const mark = markBeforeServerRead()
    pushLogSheetProgressBatch.mockImplementationOnce(async () => {
      await read('1', { temp: 83 })
      return [{ localId: 'r', serverId: 55, outcome: 'SAVED', savedAt: NOW }]
    })
    await pushPendingLogSheetProgress()

    await mergeInboxIntoLocalSheets([bundle()], { readMark: mark })

    expect((await reading()).formData).toEqual({ temp: 83 })
    expect((await reading()).locallyEditedAt).toBeGreaterThan(NOW)
    expect((await row()).progressSyncStatus).toBe('pending')
  })
})
