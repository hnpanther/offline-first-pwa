import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, DEFAULT_SETTINGS } from '@/services/storage/db'
import { saveSettings } from '@/services/storage'
import { purgeOrphanEditorRecovery } from '@/services/storage/editorRecovery'
import { recordServerTimeSample, resetServerClockForTests } from '@/services/clock/serverClock'
import { useAppStore } from '@/store'
import type { DataPurgeItem } from '@/services/api'
import type { DeviceRetentionPolicy, LocalAttachment, LocalFormSubmission, LogSheet, NfcFaultReport } from '@/types'
import {
  applyDataAgeCeiling,
  DATA_AGE_LEDGER_KEY,
  DATA_PURGE_REPORTS_KEY,
  DAY_MS,
  MAX_WAITING_REPORTS,
  resetDataAgeCeilingMemo,
  sendDataPurgeReports
} from './dataAgeCeiling'

/**
 * Backend V77 — the hard age ceiling, on a real (fake) IndexedDB. It is the one purge that deletes
 * work no server has, so what these cases pin is mostly when it must not.
 */

const reportDataPurges = vi.hoisted(() => vi.fn())
vi.mock('@/services/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/api')>()),
  reportDataPurges
}))

const HOUR = 60 * 60 * 1000
const START = 1_800_000_000_000
const USER = '7'

function at(time: number): void {
  vi.setSystemTime(time)
}

async function policy(over: Partial<DeviceRetentionPolicy> = {}): Promise<void> {
  await saveSettings({
    ...DEFAULT_SETTINGS,
    deviceRetention: {
      syncedRetentionHours: 24, unsyncedPurgeEnabled: false, unsyncedRetentionHours: 168,
      maxDataAgeEnabled: true, maxDataAgeDays: 30, ...over
    }
  })
}

function draft(localId: string, over: Partial<LogSheet> = {}): LogSheet {
  return {
    id: localId, localId, serverId: '501', templateId: '3', templateName: 'راند روزانه', scopeSummary: 'سالن ۱',
    assigneeUserId: USER, localOwnerUserId: USER, status: 'draft', syncStatus: 'pending',
    serverStatus: 'IN_PROGRESS',
    entries: [{ assetId: '7', assetName: 'پمپ', formData: { temp: 70 }, locallyEditedAt: START }],
    createdAt: START, updatedAt: START, ...over
  } as unknown as LogSheet
}

/** Nothing in it that the server does not have. */
const delivered = { entries: [{ assetId: '7', assetName: 'پمپ', formData: { temp: 70 } }] } as unknown as Partial<LogSheet>

function photo(id: string, over: Partial<LocalAttachment> = {}): LocalAttachment {
  return {
    id, createdByUserId: USER, logSheetLocalId: 'r1', logSheetServerId: '501', assetId: '7', fieldKey: 'photo',
    kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 3, blob: new Blob(['abc']), syncStatus: 'pending',
    createdAt: START, ...over
  } as LocalAttachment
}

function form(localId: string, over: Partial<LocalFormSubmission> = {}): LocalFormSubmission {
  return {
    id: localId, localId, formDefinitionId: '4', formTitle: 'پرمیت', reporterUnitId: '1', subjectUnitId: '1',
    status: 'draft', formData: { a: 1 }, fieldDefinitionsSnapshot: [], createdByUserId: USER,
    syncStatus: 'pending', createdAt: START, updatedAt: START, ...over
  }
}

const fault = { id: 'n1', logSheetServerId: '501', assetId: '7', source: 'MOBILE', createdAt: START, syncStatus: 'pending',
  clientActionId: 'c1', createdByUserId: USER } as NfcFaultReport

const newFormKey = 'form-editor:' + JSON.stringify(['http://site', USER, 'new', '4', 's1'])
const roundEditorKey = (sheet: string) => 'form-editor:round:' + JSON.stringify(['http://site', USER, sheet]) + ':7'

const waiting = async () => ((await db.syncMeta.get(DATA_PURGE_REPORTS_KEY))?.value ?? []) as DataPurgeItem[]
const notice = () => useAppStore.getState().dataAgeNotice

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  at(START)
  await Promise.all(db.tables.map(table => table.clear()))
  resetServerClockForTests()
  resetDataAgeCeilingMemo()
  reportDataPurges.mockReset().mockResolvedValue(undefined)
  useAppStore.getState().setDataAgeNotice(null)
  await policy()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a deletion the server has not been told of (issue S-27)', () => {
  const removedPhoto = (over: Partial<LocalAttachment> = {}) => photo('p1', { syncStatus: 'synced', pendingDelete: true, ...over })

  it('is announced and reported like other undelivered work, on an unfinished round', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, dueAt: START + DAY_MS }))
    await db.attachments.add(removedPhoto())
    await applyDataAgeCeiling()

    at(START + 31 * DAY_MS)
    expect(await applyDataAgeCeiling()).toMatchObject({ deleted: 0, expiring: 1 })
    expect(await db.attachments.count()).toBe(1)

    at(START + 33 * DAY_MS)
    expect(await applyDataAgeCeiling()).toMatchObject({ deleted: 1 })
    // Its readings arrived and no file was lost, so none is claimed to be.
    expect(await waiting()).toMatchObject([{ kind: 'FILE', logSheetId: 501, fileCount: 0 }])
  })

  it.each([
    ['a filing still a draft', { status: 'draft' as const, serverId: '9' }, 1],
    ['a filing already delivered', { status: 'submitted' as const, syncStatus: 'synced' as const, serverId: '9' }, 0]
  ])('on %s', async (_name, over, reported) => {
    await db.formSubmissions.add(form('f1', { draftSyncStatus: 'synced', ...over }))
    await db.attachments.add(removedPhoto({
      logSheetLocalId: undefined, logSheetServerId: undefined, assetId: undefined, formSubmissionLocalId: 'f1', formSubmissionId: '9'
    }))
    await applyDataAgeCeiling()
    at(START + 31 * DAY_MS)
    await applyDataAgeCeiling()
    at(START + 33 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.attachments.count()).toBe(0)
    expect(await waiting()).toHaveLength(reported)
  })

  it('has nothing to tell once the round is delivered: the copy on the server is evidence', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED' }))
    await db.attachments.add(removedPhoto())
    await applyDataAgeCeiling()
    at(START + 31 * DAY_MS)
    expect(await applyDataAgeCeiling()).toMatchObject({ deleted: 1, expiring: 0 })
    expect(await waiting()).toHaveLength(0)
  })
})

describe('when it does nothing', () => {
  it.each([
    ['switched off', { maxDataAgeEnabled: false }],
    ['a policy stored before V77', { maxDataAgeEnabled: undefined, maxDataAgeDays: undefined }],
    ['a switch that is not exactly true', { maxDataAgeEnabled: 'true' as unknown as boolean }]
  ])('%s: a year-old unsent round stays', async (_name, over) => {
    await policy(over)
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling({ atStart: true })
    at(START + 365 * DAY_MS)
    expect(await applyDataAgeCeiling({ atStart: true })).toBeNull()
    at(START + 367 * DAY_MS)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
    expect(notice()).toBeNull()
  })

  it('a device that never received any policy', async () => {
    await db.settings.clear()
    await db.logSheets.add(draft('r1', { createdAt: 1, updatedAt: 1 }))
    for (const day of [0, 40, 80, 120]) {
      at(START + day * DAY_MS)
      await applyDataAgeCeiling({ atStart: true })
    }
    expect(await db.logSheets.count()).toBe(1)
  })

  it('a storage failure deletes nothing and does not throw', async () => {
    await db.logSheets.add(draft('r1'))
    const broken = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('disk'))
    expect(await applyDataAgeCeiling({ atStart: true })).toBeNull()
    broken.mockRestore()
    expect(await db.logSheets.count()).toBe(1)
  })
})

describe('the count', () => {
  it('starts when the device learns the setting, never from old stamps', async () => {
    // Work done under a clock that said 2001, or simply two months before the switch was turned on.
    const old = START - 60 * DAY_MS
    await db.logSheets.bulkAdd([
      draft('r1', { createdAt: 1_000_000_000_000, updatedAt: 1_000_000_000_000 }),
      draft('r2', { createdAt: old, updatedAt: old })
    ])
    await applyDataAgeCeiling({ atStart: true })
    at(START + 29 * DAY_MS)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(2)
  })

  it('warns three days ahead, then deletes at the end of the period', async () => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling({ atStart: true })
    at(START + 27 * DAY_MS - 1)
    await applyDataAgeCeiling()
    expect(notice()).toBeNull()

    at(START + 27 * DAY_MS)
    await applyDataAgeCeiling()
    expect(notice()).toEqual({ expiring: 1, firstDeletionAt: START + 30 * DAY_MS, removed: 0 })

    at(START + 30 * DAY_MS - 1)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)

    at(START + 30 * DAY_MS)
    expect((await applyDataAgeCeiling())?.deleted).toBe(1)
    expect(await db.logSheets.count()).toBe(0)
    expect(notice()).toEqual({ expiring: 0, firstDeletionAt: null, removed: 1 })
  })

  it('a tablet left in a locker for months warns first and deletes a day later', async () => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling({ atStart: true })

    const opened = START + 90 * DAY_MS
    at(opened)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
    expect(notice()).toMatchObject({ expiring: 1, firstDeletionAt: opened + DAY_MS })

    at(opened + DAY_MS - 1)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
    at(opened + DAY_MS)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(0)
  })

  it.each([
    ['a new reading', () => db.logSheets.update('r1', {
      entries: [{ assetId: '7', formData: { temp: 71 }, locallyEditedAt: START + 29 * DAY_MS }] as never })],
    ['a final submit', () => db.logSheets.update('r1', { status: 'submitted', submittedAt: START + 29 * DAY_MS })],
    ['a photograph', () => db.attachments.add(photo('p1', { createdAt: START + 29 * DAY_MS }))],
    ['input typed and not saved', () => db.syncMeta.put({ key: roundEditorKey('r1'), value: { temp: 72 } })],
    ['a supervisor extending the deadline', () => db.logSheets.update('r1', { dueAt: START + 60 * DAY_MS })]
  ])('%s starts it again and withdraws the warning', async (_name, change) => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling()
    at(START + 29 * DAY_MS)
    await applyDataAgeCeiling()
    expect(notice()?.expiring).toBe(1)

    await change()
    await applyDataAgeCeiling()
    expect(notice()).toBeNull()
    at(START + 58 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)
    at(START + 59 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(0)
  })

  it('a sync that changes nothing on the round does not start it again', async () => {
    await db.logSheets.add(draft('r1', { status: 'submitted', submittedAt: START, syncStatus: 'failed' }))
    await applyDataAgeCeiling()
    for (let day = 1; day <= 30; day++) {
      at(START + day * DAY_MS)
      await db.logSheets.update('r1', { updatedAt: Date.now(), syncError: `رد شد ${day}` })
      await applyDataAgeCeiling()
    }
    expect(await db.logSheets.count()).toBe(0)
  })

  it('shortening the period leaves three more days; switching off and on starts afresh', async () => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling()
    at(START + 20 * DAY_MS)
    await policy({ maxDataAgeDays: 7 })
    await applyDataAgeCeiling()
    expect(notice()?.firstDeletionAt).toBe(START + 23 * DAY_MS)
    at(START + 23 * DAY_MS - 1)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)

    await policy({ maxDataAgeEnabled: false })
    await applyDataAgeCeiling()
    expect(await db.syncMeta.get(DATA_AGE_LEDGER_KEY)).toBeUndefined()
    expect(notice()).toBeNull()
    await policy({ maxDataAgeDays: 7 })
    await applyDataAgeCeiling()
    at(START + 29 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)
  })

  it('a lost or unreadable ledger starts it again', async () => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling()
    for (const value of ['nonsense', { days: 30, items: { 'round:r1': { marker: 5 } } }, null]) {
      at(START + 31 * DAY_MS)
      await db.syncMeta.put({ key: DATA_AGE_LEDGER_KEY, value })
      resetDataAgeCeilingMemo()
      await applyDataAgeCeiling({ atStart: true })
      expect(await db.logSheets.count()).toBe(1)
    }
  })
})

describe('a wrong clock', () => {
  it('that jumps ahead only warns, and the correction gives the time back', async () => {
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling()
    const wrong = START + 5 * 365 * DAY_MS
    at(wrong)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
    expect(notice()?.expiring).toBe(1)

    // The server answers: the device is five years ahead.
    recordServerTimeSample(START + HOUR, wrong, wrong)
    at(wrong + HOUR)
    await applyDataAgeCeiling({ atStart: true })
    expect(notice()).toBeNull()
    at(wrong + 26 * DAY_MS)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
  })

  it('set back never deletes, and never runs below the server time last seen', async () => {
    recordServerTimeSample(START, START, START)
    await db.logSheets.add(draft('r1'))
    await applyDataAgeCeiling()
    at(1_000_000_000_000)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(1)
  })
})

describe('what goes', () => {
  async function runOut(days = 30): Promise<void> {
    for (const day of [0, days - 1, days]) {
      at(START + day * DAY_MS)
      await applyDataAgeCeiling({ atStart: true })
    }
  }

  it('every kind of work, each reported once with its owner and never a reading', async () => {
    await db.formDefinitions.add({ id: '4', code: 'P', title: 'پرمیت کار گرم' } as never)
    await db.logSheets.add(draft('r1'))
    await db.attachments.bulkAdd([
      photo('p1'), photo('p2', { syncStatus: 'synced' }), photo('orphan', { logSheetLocalId: 'gone' })
    ])
    await db.logSheetUserArchives.add({ id: '9:7', serverId: '9', userId: USER, archivedAt: START, sheet: draft('a1', { serverId: '9' }) })
    await db.formSubmissions.add(form('f1', { serverId: '88' }))
    await db.attachments.add(photo('fp', { logSheetLocalId: undefined, formSubmissionLocalId: 'f1' }))
    await db.nfcFaultReports.add(fault)
    await db.syncMeta.bulkPut([
      { key: roundEditorKey('r1'), value: { temp: 99 } },
      { key: newFormKey, value: { values: { b: 'متن محرمانه' }, savedAt: START } }
    ])

    await runOut()

    for (const table of [db.logSheets, db.logSheetUserArchives, db.formSubmissions, db.attachments, db.nfcFaultReports]) {
      expect(await table.count(), table.name).toBe(0)
    }
    expect(await db.syncMeta.where('key').startsWith('form-editor:').count()).toBe(0)

    const rows = await waiting()
    expect(rows.map(row => row.kind).sort()).toEqual(['ARCHIVE', 'EDITOR', 'FILE', 'FORM', 'NFC_FAULT', 'ROUND'])
    expect(rows.find(row => row.kind === 'ROUND')).toMatchObject({
      logSheetId: 501, title: 'راند روزانه — سالن ۱', fileCount: 1, ownerUserId: 7,
      lastActivityAt: START, purgedAt: START + 30 * DAY_MS
    })
    expect(rows.find(row => row.kind === 'FORM')).toMatchObject({ formSubmissionId: 88, title: 'پرمیت', fileCount: 1 })
    expect(rows.find(row => row.kind === 'EDITOR')).toMatchObject({ title: 'پرمیت کار گرم', ownerUserId: 7 })
    expect(new Set(rows.map(row => row.clientId)).size).toBe(rows.length)
    expect(rows.every(row => /^[A-Za-z0-9-]{8,64}$/.test(row.clientId))).toBe(true)
    expect(JSON.stringify(rows)).not.toContain('محرمانه')
    expect(JSON.stringify(rows)).not.toContain('temp')
  })

  it('never reports a stamp the server would refuse', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, createdAt: 0, updatedAt: 0 }))
    await db.syncMeta.bulkPut([
      { key: roundEditorKey('r1'), value: { temp: 1 } },
      { key: newFormKey, value: { values: {}, savedAt: -5 } }
    ])
    await runOut()
    const rows = await waiting()
    expect(rows).toHaveLength(2)
    expect(rows.every(row => row.lastActivityAt === undefined && row.purgedAt > 0)).toBe(true)
  })

  it('delivered copies go without a report or a warning', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED' }))
    await db.formSubmissions.add(form('f1', { status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED' }))
    await db.nfcFaultReports.add({ ...fault, syncStatus: 'synced' })
    await runOut()
    expect(await db.logSheets.count() + await db.formSubmissions.count() + await db.nfcFaultReports.count()).toBe(0)
    expect(await waiting()).toEqual([])
    expect(notice()).toBeNull()
  })

  it('a round whose readings arrived and whose photo did not is reported as files', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED' }))
    await db.attachments.add(photo('p1'))
    await runOut()
    expect(await waiting()).toMatchObject([{ kind: 'FILE', logSheetId: 501, fileCount: 1 }])
  })

  it('a completion held twice, live and archived, is reported once', async () => {
    const sheet = draft('r1', { status: 'submitted', submittedAt: START, clientActionId: 'same' })
    await db.logSheets.add(sheet)
    await db.logSheetUserArchives.add({ id: '501:7', serverId: '501', userId: USER, archivedAt: START, sheet })
    await runOut()
    expect((await waiting()).map(row => row.kind)).toEqual(['ROUND'])
    expect(await db.logSheetUserArchives.count()).toBe(0)
  })

  it('a draft its author asked to drop is not announced as lost', async () => {
    await db.formSubmissions.add(form('f1', { pendingDiscard: true, serverId: '88' }))
    await runOut()
    expect(await db.formSubmissions.count()).toBe(0)
    expect(await waiting()).toEqual([])
  })

  it('open work the server holds stays while the tablet is in contact, and goes after it stops', async () => {
    await db.logSheets.add(draft('r1', { ...delivered, syncStatus: 'pending' }))
    await db.formSubmissions.add(form('f1', { serverId: '88', draftSyncStatus: 'synced' }))
    for (let day = 0; day <= 40; day += 5) {
      at(START + day * DAY_MS)
      recordServerTimeSample(Date.now(), Date.now(), Date.now())
      await applyDataAgeCeiling()
    }
    expect(await db.logSheets.count()).toBe(1)
    expect(await db.formSubmissions.count()).toBe(1)

    at(START + 70 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(0)
    expect(await db.formSubmissions.count()).toBe(0)
    expect(await waiting()).toEqual([])
  })

  it("the previous operator's photo is not kept alive by the new holder's work", async () => {
    await db.logSheets.add(draft('r1', { localOwnerUserId: '8' }))
    await db.attachments.add(photo('p1'))
    await applyDataAgeCeiling()
    at(START + 29 * DAY_MS)
    await db.logSheets.update('r1', { entries: [{ assetId: '7', formData: {}, locallyEditedAt: Date.now() }] as never })
    await applyDataAgeCeiling()
    at(START + 30 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)
    expect(await db.attachments.count()).toBe(0)
    expect(await waiting()).toMatchObject([{ kind: 'FILE', ownerUserId: 7, logSheetId: 501 }])
  })

  it('a row being sent is left alone, but not one a killed app left so', async () => {
    await db.logSheets.add(draft('r1', { status: 'submitted', submittedAt: START, syncStatus: 'syncing' }))
    await applyDataAgeCeiling()
    at(START + 29 * DAY_MS)
    await applyDataAgeCeiling()
    at(START + 31 * DAY_MS)
    await applyDataAgeCeiling()
    expect(await db.logSheets.count()).toBe(1)
    await applyDataAgeCeiling({ atStart: true })
    expect(await db.logSheets.count()).toBe(0)
  })

  it('unsaved new-form input is the ceiling’s while it is on, the orphan sweep’s otherwise', async () => {
    await db.syncMeta.put({ key: newFormKey, value: { values: {}, savedAt: START - 60 * DAY_MS } })
    expect(await purgeOrphanEditorRecovery(START)).toBe(0)
    await policy({ maxDataAgeEnabled: false })
    expect(await purgeOrphanEditorRecovery(START)).toBe(1)
  })
})

describe('what the panel is told', () => {
  const item = (n: number): DataPurgeItem =>
    ({ clientId: `item-number-${n}`, kind: 'ROUND', fileCount: 0, purgedAt: START })

  it('sends in batches and forgets a row only after the answer', async () => {
    await db.syncMeta.put({ key: DATA_PURGE_REPORTS_KEY, value: Array.from({ length: 250 }, (_, n) => item(n)) })
    reportDataPurges.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'))
    await sendDataPurgeReports()
    expect((await waiting()).length).toBe(150)

    // Refused a moment ago: not asked again on the next tick.
    await sendDataPurgeReports()
    expect(reportDataPurges).toHaveBeenCalledTimes(2)
    at(START + 11 * 60 * 1000)
    expect(await sendDataPurgeReports()).toBe(150)
    expect(reportDataPurges.mock.calls.map(call => call[0].items.length)).toEqual([100, 100, 100, 50])
    expect(await db.syncMeta.get(DATA_PURGE_REPORTS_KEY)).toBeUndefined()
    expect(notice()).toBeNull()
  })

  it('asks nothing when nothing was removed', async () => {
    expect(await sendDataPurgeReports()).toBe(0)
    expect(reportDataPurges).not.toHaveBeenCalled()
  })

  it('keeps the newest rows when the server cannot be told for a long time', async () => {
    await db.syncMeta.put({ key: DATA_PURGE_REPORTS_KEY, value: Array.from({ length: MAX_WAITING_REPORTS }, (_, n) => item(n)) })
    await db.logSheets.add(draft('r1'))
    for (const day of [0, 29, 30]) {
      at(START + day * DAY_MS)
      await applyDataAgeCeiling({ atStart: true })
    }
    const rows = await waiting()
    expect(rows.length).toBe(MAX_WAITING_REPORTS)
    expect(rows.at(-1)).toMatchObject({ kind: 'ROUND', logSheetId: 501 })
    expect(rows[0].clientId).toBe('item-number-1')
  })

  it('still tells it after the ceiling has been switched off', async () => {
    await db.syncMeta.put({ key: DATA_PURGE_REPORTS_KEY, value: [item(1)] })
    await policy({ maxDataAgeEnabled: false })
    await applyDataAgeCeiling()
    expect(notice()).toMatchObject({ removed: 1 })
    expect(await sendDataPurgeReports()).toBe(1)
  })
})

it('a tick that cannot change anything reads no store of work', async () => {
  await db.logSheets.add(draft('r1'))
  await applyDataAgeCeiling()
  const read = vi.spyOn(db.logSheets, 'toArray')
  expect(await applyDataAgeCeiling()).toBeNull()
  expect(read).not.toHaveBeenCalled()
  at(START + HOUR)
  expect(await applyDataAgeCeiling()).not.toBeNull()
  read.mockRestore()
})
