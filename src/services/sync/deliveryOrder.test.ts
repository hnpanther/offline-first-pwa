import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, saveLogSheet } from '@/services/storage'
import { syncManager } from '@/services/sync'
import { mergeInboxIntoLocalSheets } from '@/services/sync/logSheetSync'
import {
  markBeforeServerRead,
  resetDeliveryOrderForTests
} from '@/services/sync/deliveryOrder'
import { resolveLocalLogSheetStatusChip } from '@/utils/logSheetStatus'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet } from '@/types'

const submitLogSheetsBatch = vi.fn()
vi.mock('@/services/api', () => ({
  submitLogSheetsBatch: (...a: unknown[]) => submitLogSheetsBatch(...a),
  pushLogSheetProgressBatch: vi.fn(async () => []),
  reportSyncBacklog: vi.fn(async () => undefined),
  submitNfcFaultReportsBatch: vi.fn(),
  fetchLogSheetBundle: vi.fn(),
  uploadAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
  fetchBootstrap: vi.fn()
}))

/**
 * A round delivered while an inbox pull was out (`deliveryOrder.ts`).
 *
 * Seen on a tablet: History showed a round just delivered as «بازگشایی شده — قابل ادامه», and the
 * label corrected itself only after leaving the page and coming back. The pull's answer was read
 * on the server before the delivery landed — `IN_PROGRESS`, deadline ahead — and its merge wrote
 * that over the delivered row, which is exactly what a supervisor's reopen looks like.
 */

const SESSION_USER_ID = '7'
const SERVER_ID = '55'
const NOW = 1_800_000_000_000
const HOUR = 3_600_000

function completedRound(): LogSheet {
  return {
    id: 'local-1',
    localId: 'local-1',
    serverId: SERVER_ID,
    templateId: '3',
    templateName: 'راند روزانه',
    scopeSummary: 'سالن ۱',
    assigneeUserId: SESSION_USER_ID,
    localOwnerUserId: SESSION_USER_ID,
    status: 'submitted',
    syncStatus: 'pending',
    serverStatus: 'IN_PROGRESS',
    dueAt: NOW + 4 * HOUR,
    clientActionId: 'action-1',
    completedAt: NOW - 60_000,
    submittedAt: NOW - 60_000,
    entries: [
      {
        assetId: '7',
        assetName: 'پمپ ۱',
        subFunctionCode: 'SF-1',
        subFunctionTag: 'TAG-1',
        classId: '2',
        formData: { temp: 42 },
        locallyEditedAt: NOW - 120_000,
        createdAt: NOW - HOUR,
        updatedAt: NOW - 120_000
      }
    ],
    createdAt: NOW - 2 * HOUR,
    updatedAt: NOW - 60_000
  } as LogSheet
}

/** The server's answer for the round while it is still open — before or after a reopen. */
function openBundle(over: Partial<LogSheetBundleDto['sheet']> = {}): LogSheetBundleDto {
  return {
    sheet: {
      id: Number(SERVER_ID),
      templateId: 3,
      templateName: 'راند روزانه',
      scopeSummary: 'سالن ۱',
      status: 'IN_PROGRESS',
      assigneeUserId: Number(SESSION_USER_ID),
      dueAt: NOW + 4 * HOUR,
      createdAt: NOW - 2 * HOUR,
      updatedAt: NOW - HOUR,
      ...over
    },
    entries: [
      { assetId: 7, assetName: 'پمپ ۱', subFunctionCode: 'SF-1', subFunctionTag: 'TAG-1', classId: 2, formData: {} }
    ],
    context: null
  } as unknown as LogSheetBundleDto
}

async function row(): Promise<LogSheet> {
  const found = await getLogSheet('local-1')
  if (!found) throw new Error('the local row disappeared — that is data loss')
  return found
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.logSheets.clear()
  await db.syncMeta.clear()
  await db.attachments.clear()
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(SESSION_USER_ID) })
  await db.syncMeta.put({
    key: 'authSession',
    value: {
      accessToken: 'token',
      tokenType: 'Bearer',
      expiresAt: NOW + 86_400_000,
      username: 'op',
      fullName: 'اپراتور',
      roles: ['OPERATOR'],
      permissions: ['POST:/api/log-sheets/batch', 'POST:/api/log-sheets/progress']
    }
  })
  resetDeliveryOrderForTests()
  submitLogSheetsBatch.mockReset()
  submitLogSheetsBatch.mockImplementation(async (items: Array<{ localId: string; serverId: number }>) =>
    items.map(item => ({ localId: item.localId, serverId: item.serverId, outcome: 'SUBMITTED' })))
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  vi.stubGlobal('navigator', { onLine: true })
})

describe('an inbox answer read before the round was delivered', () => {
  it('does not relabel the delivered round as reopened', async () => {
    await saveLogSheet(completedRound())

    // The pull goes out, the sync engine delivers the round, then the pull's answer is merged.
    const readMark = markBeforeServerRead()
    await syncManager.sync()
    expect((await row()).syncStatus).toBe('synced')
    await mergeInboxIntoLocalSheets([openBundle()], { readMark })

    const merged = await row()
    expect(merged.status).toBe('submitted')
    expect(merged.syncStatus).toBe('synced')
    expect(merged.serverStatus).toBe('SUBMITTED')
    expect(resolveLocalLogSheetStatusChip(merged).label).toBe('ارسال شده')
    // The delivered readings are untouched by the older answer.
    expect(merged.entries[0].formData).toEqual({ temp: 42 })
  })

  it('still shows a real reopen read after the delivery', async () => {
    await saveLogSheet(completedRound())
    await syncManager.sync()

    // A supervisor reopened it; this pull went out after the delivery, so it is believed.
    const readMark = markBeforeServerRead()
    await mergeInboxIntoLocalSheets([openBundle({ dueAt: NOW + 8 * HOUR, updatedAt: NOW + 1000 })], { readMark })

    const merged = await row()
    expect(merged.serverStatus).toBe('IN_PROGRESS')
    expect(merged.dueAt).toBe(NOW + 8 * HOUR)
    expect(resolveLocalLogSheetStatusChip(merged).label).toBe('بازگشایی شده — قابل ادامه')
    // Detection only: the delivered work stays delivered until the operator continues it.
    expect(merged.status).toBe('submitted')
    expect(merged.syncStatus).toBe('synced')
  })

  it('leaves a caller that does not track the order exactly as before', async () => {
    await saveLogSheet(completedRound())
    await syncManager.sync()

    await mergeInboxIntoLocalSheets([openBundle()])

    expect((await row()).serverStatus).toBe('IN_PROGRESS')
  })

  it('still merges other rounds from the same answer', async () => {
    await saveLogSheet(completedRound())
    await saveLogSheet({ ...completedRound(), id: 'local-2', localId: 'local-2', serverId: '56',
      status: 'draft', syncStatus: 'pending', clientActionId: undefined, completedAt: undefined,
      submittedAt: undefined } as LogSheet)

    const readMark = markBeforeServerRead()
    submitLogSheetsBatch.mockImplementation(async (items: Array<{ localId: string; serverId: number }>) =>
      items.map(item => ({ localId: item.localId, serverId: item.serverId, outcome: 'SUBMITTED' })))
    await syncManager.sync()
    await mergeInboxIntoLocalSheets(
      [openBundle(), openBundle({ id: 56, dueAt: NOW + 6 * HOUR })],
      { readMark })

    expect((await row()).serverStatus).toBe('SUBMITTED')
    // The draft was not delivered, so the same answer still updates it.
    expect((await getLogSheet('local-2'))?.dueAt).toBe(NOW + 6 * HOUR)
  })
})
