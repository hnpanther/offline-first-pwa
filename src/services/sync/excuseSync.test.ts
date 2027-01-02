import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, resetLogSheetToOpenDraft, saveLogSheet, updateLogSheet } from '@/services/storage'
import { getOwnPendingExcuses, getOwnRefusedExcuses, pushPendingExcuses } from '@/services/sync/excuseSync'
import { applyLogSheetBundle, toBatchPayload } from '@/services/sync/logSheetSync'
import { isEligibleForLocalPurge } from '@/services/sync/cleanupLogSheets'
import { holdsUndeliveredReadings, holdsUndeliveredWork } from '@/services/sync/undelivered'
import { wipeInventory } from '@/services/sync/backlogReport'
import { markBeforeServerRead } from '@/services/sync/deliveryOrder'
import { ApiError } from '@/services/api/client'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet, RoundExcuse, RoundExcuseRequest } from '@/types'

/**
 * «نتوانستم انجام دهم» from the tablet to the server (backend V79), on a real (fake) IndexedDB.
 * The rule under every case: the reason is the operator's word and exists nowhere else until the
 * server says it holds it, and it never touches the round's own delivery.
 */

const submitRoundExcuses = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/api')>()),
  submitRoundExcuses
}))

const NOW = 1_800_000_000_000
const YEAR = 365 * 24 * 3_600_000

const request = (overrides: Partial<RoundExcuseRequest> = {}): RoundExcuseRequest => ({
  userId: '7', reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی', comment: 'باد شدید', saidAt: NOW,
  clientActionId: 'say-1', state: 'pending', ...overrides
})

function round(overrides: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'r1', localId: 'r1', serverId: '55', templateId: '3', templateName: 'راند روزانه', scopeSummary: '',
    assigneeUserId: '7', status: 'draft', syncStatus: 'pending', serverStatus: 'ASSIGNED', dueAt: NOW + 3_600_000,
    entries: [], createdAt: NOW, updatedAt: NOW, ...overrides
  } as LogSheet
}

const signIn = (userId: number) => db.syncMeta.put({ key: 'sessionUserId', value: userId })
const answer = (outcome: string, error?: string) =>
  submitRoundExcuses.mockImplementation((items: Array<{ clientActionId: string }>) =>
    Promise.resolve(items.map(item => ({ clientActionId: item.clientActionId, outcome, error }))))

function bundle(excuse?: RoundExcuse, status = 'EXPIRED'): LogSheetBundleDto {
  return {
    sheet: { id: 55, templateId: 3, templateName: 'راند روزانه', status, assigneeUserId: 7, dueAt: NOW, requireRoundAnswers: true },
    entries: [],
    context: { assetClasses: [], assetEntries: [], fieldDefinitions: [] },
    ...(excuse ? { excuse } : {})
  } as unknown as LogSheetBundleDto
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.logSheets.clear(), db.logSheetUserArchives.clear(), db.syncMeta.clear()])
  await signIn(7)
  submitRoundExcuses.mockReset()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
})

describe('delivery', () => {
  it('sends what was said once, and then shows it as waiting for the supervisor', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    answer('RECORDED')

    await pushPendingExcuses()
    await pushPendingExcuses()

    expect(submitRoundExcuses).toHaveBeenCalledTimes(1)
    expect(submitRoundExcuses.mock.calls[0][0]).toEqual([
      { logSheetId: 55, reasonCode: 'WEATHER', comment: 'باد شدید', deviceAt: NOW, clientActionId: 'say-1' }
    ])
    const sheet = await getLogSheet('r1')
    expect(sheet?.excuseRequest).toBeUndefined()
    expect(sheet?.excuse).toMatchObject({ kind: 'NOT_DONE', state: 'REQUESTED', reasonLabel: 'شرایط جوی' })
    // The round itself is untouched: still a draft its operator may go on with.
    expect(sheet).toMatchObject({ status: 'draft', syncStatus: 'pending', serverStatus: 'ASSIGNED' })
  })

  it('keeps it, key and all, when the link dies or the server asks to try later', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    submitRoundExcuses.mockRejectedValueOnce(new ApiError(0, 'بدون اتصال'))
    await pushPendingExcuses()
    expect((await getLogSheet('r1'))?.excuseRequest).toEqual(request())
    answer('RETRY_LATER')
    await pushPendingExcuses()
    expect((await getLogSheet('r1'))?.excuseRequest).toEqual(request())
    // The answer to the first attempt was lost: the same key, so the server sees a repeat.
    answer('DUPLICATE')
    await pushPendingExcuses()
    expect(submitRoundExcuses.mock.calls.map(call => call[0][0].clientActionId)).toEqual(['say-1', 'say-1', 'say-1'])
    expect((await getLogSheet('r1'))?.excuseRequest).toBeUndefined()
  })

  it('keeps a refusal with its reason and does not repeat it', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    answer('REFUSED', 'این لاگ‌شیت دیگر به شما اختصاص ندارد.')
    await pushPendingExcuses()
    await pushPendingExcuses()
    expect(submitRoundExcuses).toHaveBeenCalledTimes(1)
    const sheet = await getLogSheet('r1')
    expect(sheet?.excuseRequest).toMatchObject({ state: 'refused', error: 'این لاگ‌شیت دیگر به شما اختصاص ندارد.' })
    // Nothing about the round's own delivery is marked failed.
    expect(sheet).toMatchObject({ syncStatus: 'pending' })
    expect(sheet?.syncError).toBeUndefined()
  })

  it('does not take a reason changed while the first was on its way for the first one', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    submitRoundExcuses.mockImplementationOnce(async () => {
      await updateLogSheet('r1', { excuseRequest: request({ reasonCode: 'EMERGENCY', clientActionId: 'say-2' }) })
      return [{ clientActionId: 'say-1', outcome: 'RECORDED' }]
    })
    await pushPendingExcuses()
    expect((await getLogSheet('r1'))?.excuseRequest).toMatchObject({ clientActionId: 'say-2', state: 'pending' })
    expect(await getOwnPendingExcuses()).toHaveLength(1)
  })

  it("leaves a colleague's reason on a shared tablet for their own session", async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    await signIn(8)
    answer('RECORDED')
    await pushPendingExcuses()
    expect(submitRoundExcuses).not.toHaveBeenCalled()
    await signIn(7)
    await pushPendingExcuses()
    expect(submitRoundExcuses).toHaveBeenCalledTimes(1)
  })

  it('finds one said after a pass that had nothing to send', async () => {
    await saveLogSheet(round())
    expect(await getOwnPendingExcuses()).toEqual([])
    await updateLogSheet('r1', { excuseRequest: request() })
    expect(await getOwnPendingExcuses()).toHaveLength(1)
  })
})

describe('a reason not yet sent is work', () => {
  it('keeps its round on the tablet, whatever the retention says', () => {
    const windows = { syncedMs: 1, failedMs: 1, expiredDraftMs: 1 }
    const expired = round({ serverStatus: 'EXPIRED', dueAt: NOW - YEAR, createdAt: NOW - YEAR, updatedAt: NOW - YEAR })
    expect(isEligibleForLocalPurge(expired, NOW, windows)).toBe(true)
    expect(isEligibleForLocalPurge({ ...expired, excuseRequest: request() }, NOW, windows)).toBe(false)
    // Refused is not delivered: nobody but this tablet holds what the operator said (issue S-28).
    expect(isEligibleForLocalPurge({ ...expired, excuseRequest: request({ state: 'refused' }) }, NOW, windows)).toBe(false)
    // A completed round needs no reason any more, so an old refusal does not keep it for ever.
    const done = { ...expired, status: 'submitted' as const, syncStatus: 'synced' as const, syncedAt: NOW - YEAR }
    expect(isEligibleForLocalPurge({ ...done, excuseRequest: request({ state: 'refused' }) }, NOW, windows)).toBe(true)
  })

  it('is still counted after a refusal, until it is said again or the round is completed', async () => {
    await saveLogSheet(round({ excuseRequest: request({ state: 'refused' }) }))
    expect(await getOwnPendingExcuses()).toHaveLength(0)
    expect((await getOwnRefusedExcuses()).map(sheet => sheet.localId)).toEqual(['r1'])
    expect((await wipeInventory()).rounds).toBe(1)

    await updateLogSheet('r1', { excuseRequest: request({ clientActionId: 'say-2' }) })
    expect(await getOwnRefusedExcuses()).toHaveLength(0)
    expect(await getOwnPendingExcuses()).toHaveLength(1)

    await updateLogSheet('r1', { excuseRequest: request({ state: 'refused' }), status: 'submitted', syncStatus: 'synced' })
    expect(await getOwnRefusedExcuses()).toHaveLength(0)
  })

  it('is counted before a sign-out and before a wipe', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    expect((await wipeInventory()).rounds).toBe(1)
    const sheet = (await getLogSheet('r1'))!
    expect(holdsUndeliveredReadings(sheet)).toBe(false)
    expect(holdsUndeliveredWork(sheet)).toBe(true)
  })
})

describe('a shared tablet', () => {
  // Issue S-30: a colleague's waiting reason brought the read of every round back on every tick.
  it('reads the rounds once per change, whoever has a reason waiting', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    await signIn(8)
    const reads = vi.spyOn(db.logSheets, 'toArray')

    for (let tick = 0; tick < 3; tick++) expect(await getOwnPendingExcuses()).toHaveLength(0)
    expect(reads).toHaveBeenCalledTimes(1)

    // The owner back on the tablet finds it, with no change to the rounds in between.
    await signIn(7)
    expect(await getOwnPendingExcuses()).toHaveLength(1)
    expect(reads).toHaveBeenCalledTimes(1)

    // A change is seen at the next look.
    await saveLogSheet(round({ id: 'r2', localId: 'r2', serverId: '56', excuseRequest: request({ clientActionId: 'say-2' }) }))
    expect(await getOwnPendingExcuses()).toHaveLength(2)
    expect(reads).toHaveBeenCalledTimes(2)
    reads.mockRestore()
  })
})

describe('the round itself', () => {
  it('carries «پایان ناتمام» inside its submission, and nothing on a normal one', () => {
    const done = round({ status: 'submitted', completedAt: NOW, clientActionId: 'done-1' })
    expect(toBatchPayload(done)).not.toHaveProperty('excuse')
    expect(toBatchPayload({ ...done, unfinishedReason: { reasonCode: 'WEATHER', comment: 'طوفان' } }).excuse)
      .toEqual({ reasonCode: 'WEATHER', comment: 'طوفان' })
  })

  it("takes the supervisor's answer and the template's rule from its bundle", async () => {
    await saveLogSheet(round({ excuse: { kind: 'NOT_DONE', state: 'REQUESTED', reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی' } }))
    const verdict: RoundExcuse = {
      kind: 'NOT_DONE', state: 'REJECTED', reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی', decisionComment: 'هوا صاف بود', decidedAt: NOW
    }
    await applyLogSheetBundle(bundle(verdict))
    expect(await getLogSheet('r1')).toMatchObject({ excuse: verdict, requireRoundAnswers: true })
    // Taken back on the server: a full bundle without one says so.
    await applyLogSheetBundle(bundle())
    expect((await getLogSheet('r1'))?.excuse).toBeUndefined()
  })

  it('does not forget a delivered reason because of a bundle read before it was sent', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    const readMark = markBeforeServerRead()
    answer('RECORDED')
    await pushPendingExcuses()
    await applyLogSheetBundle(bundle(), { readMark })
    expect((await getLogSheet('r1'))?.excuse?.state).toBe('REQUESTED')
    // The next read knows of it, so its silence means it was taken back.
    await applyLogSheetBundle(bundle(), { readMark: markBeforeServerRead() })
    expect((await getLogSheet('r1'))?.excuse).toBeUndefined()
  })

  it('does not lose an unsent reason to a bundle', async () => {
    await saveLogSheet(round({ excuseRequest: request() }))
    await applyLogSheetBundle(bundle())
    expect((await getLogSheet('r1'))?.excuseRequest).toEqual(request())
  })

  it('starts clean when a completion is undone, so the next one is not sent as unfinished', async () => {
    await saveLogSheet(round({
      status: 'submitted', unfinishedReason: { reasonCode: 'WEATHER' },
      excuse: { kind: 'UNFINISHED', state: 'REQUESTED', reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی' }
    }))
    await resetLogSheetToOpenDraft('r1')
    const sheet = await getLogSheet('r1')
    expect(sheet?.unfinishedReason).toBeUndefined()
    expect(sheet?.excuse).toBeUndefined()
  })
})
