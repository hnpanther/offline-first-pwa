import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DatabaseVersionMismatchError, db, DEFAULT_SETTINGS, openDatabase } from '@/services/storage/db'
import { saveSettings } from '@/services/storage'
import { purgeOrphanEditorRecovery } from '@/services/storage/editorRecovery'
import { localWorkVersion } from '@/services/storage/localWorkVersion'
import { resetServerClockForTests } from '@/services/clock/serverClock'
import { wipeInventory } from '@/services/sync/backlogReport'
import { cleanupLocalFormSubmissions } from '@/services/sync/cleanupFormSubmissions'
import { cleanupLocalLogSheets } from '@/services/sync/cleanupLogSheets'
import { applyDataAgeCeiling, DATA_PURGE_REPORTS_KEY, DAY_MS, resetDataAgeCeilingMemo } from '@/services/sync/dataAgeCeiling'
import { countOwnWork, LOCAL_WORK, type LocalWorkKind } from '@/services/sync/localWork'
import type { AuthSession } from '@/types/auth'
import type { DeviceRetentionPolicy, LocalAttachment, LocalFormSubmission, LogSheet, NfcFaultReport } from '@/types'

/**
 * Issue SA-01: every kind of work that exists only on this tablet, against everything that can delete
 * it or has to count it. The places are separate functions, so a new kind can be forgotten in one of
 * them without anything failing; that is how a refused reason and a removed photo were lost
 * (issues S-27, S-28).
 *
 * **A new kind of offline work gets its samples here first.** The first two tests fail until it has:
 * one compares the samples with `LOCAL_WORK`, the other makes every store say what it holds.
 */
const USER = '7'
const START = 1_800_000_000_000

/** Stores holding work, by what the samples below put there. */
const WORK_STORES = ['attachments', 'formSubmissions', 'logSheets', 'logSheetUserArchives', 'nfcFaultReports', 'syncMeta']

/** Copies of what the server has, and the device's own settings: gone, they are fetched or set again. */
const DISPOSABLE_STORES = [
  'assetClasses', 'assetEntries', 'fieldDefinitions', 'formAssetDirectory', 'formDefinitions', 'locations',
  'logSheetTemplates', 'lookupItems', 'lookupLists', 'mainFunctions', 'operationalUnits', 'plantSystems',
  'settings', 'subFunctions'
]

interface Sample {
  name: string
  put: () => Promise<unknown>
  /** Why the header does not count it. */
  notInHeader?: string
  /** Why a database that cannot be opened may be recreated over it. */
  notInOpenGuard?: string
}

const round = (over: Partial<LogSheet>): LogSheet => ({
  id: 'r1', localId: 'r1', serverId: '501', templateId: '3', templateName: 'راند روزانه', scopeSummary: '',
  assigneeUserId: USER, localOwnerUserId: USER, status: 'draft', syncStatus: 'pending', serverStatus: 'IN_PROGRESS',
  entries: [{ assetId: '9', assetName: 'پمپ', formData: { temp: 70 } }], createdAt: START, updatedAt: START, ...over
} as unknown as LogSheet)

const edited = { entries: [{ assetId: '9', assetName: 'پمپ', formData: { temp: 70 }, locallyEditedAt: START }] } as unknown as Partial<LogSheet>
const finished: Partial<LogSheet> = { ...edited, status: 'submitted', submittedAt: START, clientActionId: 'a1' }
const expired: Partial<LogSheet> = { serverStatus: 'EXPIRED', dueAt: START - DAY_MS }
const reason = (state: 'pending' | 'refused') => ({
  userId: USER, reasonCode: 'WEATHER', reasonLabel: 'طوفان', saidAt: START, clientActionId: 'e1', state
}) as LogSheet['excuseRequest']

const photo = (over: Partial<LocalAttachment> = {}): LocalAttachment => ({
  id: 'p1', createdByUserId: USER, logSheetLocalId: 'r1', logSheetServerId: '501', assetId: '9', fieldKey: 'photo',
  kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 3, blob: new Blob(['abc']), syncStatus: 'pending', createdAt: START, ...over
} as LocalAttachment)

const form = (over: Partial<LocalFormSubmission>): LocalFormSubmission => ({
  id: 'f1', localId: 'f1', formDefinitionId: '4', formTitle: 'پرمیت', reporterUnitId: '1', subjectUnitId: '1',
  status: 'draft', formData: { a: 1 }, fieldDefinitionsSnapshot: [], createdByUserId: USER, syncStatus: 'pending',
  createdAt: START, updatedAt: START, ...over
})
const finalForm: Partial<LocalFormSubmission> = { status: 'submitted', submittedAt: START, clientActionId: 'a2' }

const SAMPLES: Record<LocalWorkKind, Sample[]> = {
  rounds: [
    { name: 'a finished round on its way', put: () => db.logSheets.put(round(finished)) },
    { name: 'a finished round the server refused', put: () => db.logSheets.put(round({ ...finished, syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR' })) },
    {
      name: 'readings in a round whose time has passed', put: () => db.logSheets.put(round({ ...edited, ...expired })),
      notInHeader: 'it is on the «undelivered» card of the dashboard'
    },
    {
      name: 'a finished round archived when another operator took the tablet',
      put: () => db.logSheetUserArchives.put({ id: '501:7', serverId: '501', userId: USER, archivedAt: START, sheet: round(finished) } as never),
      notInHeader: 'an archive is sent by its own queue'
    }
  ],
  files: [
    {
      name: 'a photo of a delivered round',
      put: async () => {
        await db.logSheets.put(round({ status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED', syncedAt: START }))
        await db.attachments.put(photo())
      }
    },
    {
      name: 'a photo removed from a round that is still open',
      put: async () => {
        await db.logSheets.put(round({ dueAt: START + DAY_MS }))
        await db.attachments.put(photo({ syncStatus: 'synced', pendingDelete: true }))
      },
      notInHeader: 'nothing for the operator to do or wait for',
      notInOpenGuard: 'the photo stays on the server; refusing to start would cost more'
    },
    {
      // A form is never delivered before the photos its answers name, so it stands for them in the header.
      name: 'a photo of a form on its way',
      put: async () => {
        await db.formSubmissions.put(form({ ...finalForm, formData: { photo: { type: 'attachment', ids: ['p1'] } } }))
        await db.attachments.put(photo({
          logSheetLocalId: undefined, logSheetServerId: undefined, assetId: undefined, formSubmissionLocalId: 'f1'
        } as Partial<LocalAttachment>))
      }
    }
  ],
  forms: [
    { name: 'a finished form on its way', put: () => db.formSubmissions.put(form(finalForm)) },
    { name: 'a finished form the server refused', put: () => db.formSubmissions.put(form({ ...finalForm, syncStatus: 'failed', lastSubmitOutcome: 'DENIED' })) },
    { name: 'a draft somebody else saved over', put: () => db.formSubmissions.put(form({ serverId: '80', syncConflict: true })) },
    { name: 'a draft that was never sent', put: () => db.formSubmissions.put(form({})), notInHeader: 'a draft is saved like progress' }
  ],
  nfcFaults: [
    {
      name: 'a report of a broken tag',
      put: () => db.nfcFaultReports.put({
        id: 'n1', logSheetServerId: '501', assetId: '9', source: 'MOBILE', createdAt: START, syncStatus: 'pending',
        clientActionId: 'c1', createdByUserId: USER
      } as NfcFaultReport)
    }
  ],
  excuses: [
    { name: 'a reason for a round not done', put: () => db.logSheets.put(round({ ...expired, excuseRequest: reason('pending') })) },
    { name: 'a reason the server refused', put: () => db.logSheets.put(round({ ...expired, excuseRequest: reason('refused') })) }
  ]
}

/** Not a kind of its own in the header: input that was typed and never saved. */
const UNSAVED: Sample = {
  name: 'answers typed into a new form and not saved',
  put: () => db.syncMeta.put({
    key: 'form-editor:' + JSON.stringify(['http://site', USER, 'new', '4', 's1']), value: { savedAt: START, values: { a: 1 } }
  }),
  notInHeader: 'the form shows it when it is opened again'
}

const everything: Sample[] = [...Object.values(SAMPLES).flat(), UNSAVED]

const session = {
  accessToken: 't', username: 'u', expiresAt: START + 400 * DAY_MS, roles: [],
  permissions: Object.values(LOCAL_WORK).flatMap(kind => (kind.permission ? [kind.permission] : []))
} as unknown as AuthSession

/** An administrator who switched every purge on, at its shortest. */
const policy = (over: Partial<DeviceRetentionPolicy> = {}) => saveSettings({
  ...DEFAULT_SETTINGS,
  deviceRetention: {
    syncedRetentionHours: 1, unsyncedPurgeEnabled: true, unsyncedRetentionHours: 72, maxDataAgeEnabled: false, maxDataAgeDays: 7, ...over
  }
})

/** The rows that are the work, without settings and bookkeeping. */
async function rows(): Promise<string[]> {
  const found = await Promise.all(WORK_STORES.map(async store =>
    (await db.table(store).toCollection().primaryKeys()).map(key => `${store}/${String(key)}`)))
  return found.flat().filter(name => !name.startsWith('syncMeta/') || name.startsWith('syncMeta/form-editor:')).sort()
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
  if (!db.isOpen()) await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
  await db.syncMeta.bulkPut([{ key: 'sessionUserId', value: USER }, { key: 'authSession', value: session }])
  resetServerClockForTests()
  resetDataAgeCeilingMemo()
  await policy()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('has a sample of every kind of local work', () => {
  expect(Object.keys(SAMPLES).sort()).toEqual(Object.keys(LOCAL_WORK).sort())
  for (const samples of Object.values(SAMPLES)) expect(samples.length).toBeGreaterThan(0)
})

it('knows of every store whether it can hold work', () => {
  expect(db.tables.map(table => table.name).sort()).toEqual([...WORK_STORES, ...DISPOSABLE_STORES].sort())
})

describe.each(everything)('$name', sample => {
  it('is counted before the tablet is wiped or handed over', async () => {
    const before = localWorkVersion()
    await sample.put()
    expect(Object.values(await wipeInventory()).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0)
    expect(localWorkVersion(), 'the panel is told on the next pass').toBeGreaterThan(before)
  })

  it('survives the ordinary purges, however long it waits', async () => {
    await sample.put()
    const before = await rows()
    // A form nobody saved is kept for its own, shorter time.
    const later = START + (sample === UNSAVED ? 6 * 60 * 60 * 1000 : 400 * DAY_MS)
    vi.setSystemTime(later)
    await cleanupLocalLogSheets(later)
    await cleanupLocalFormSubmissions(later)
    await purgeOrphanEditorRecovery(later)
    expect(await rows()).toEqual(before)
  })

  it('leaves at the age limit only after a warning, and is reported', async () => {
    await policy({ maxDataAgeEnabled: true })
    await sample.put()
    const before = await rows()
    await applyDataAgeCeiling()

    vi.setSystemTime(START + 60 * DAY_MS)
    const warned = await applyDataAgeCeiling()
    expect(warned?.expiring, 'announced').toBeGreaterThan(0)
    expect(warned?.deleted, 'nothing leaves unannounced').toBe(0)
    expect(await rows()).toEqual(before)

    vi.setSystemTime(START + 62 * DAY_MS)
    await applyDataAgeCeiling()
    const reports = (await db.syncMeta.get(DATA_PURGE_REPORTS_KEY))?.value as unknown[] | undefined
    expect(reports?.length ?? 0, 'told to the panel').toBeGreaterThan(0)
  })

  it.skipIf(sample.notInHeader)('is counted in the header', async () => {
    await sample.put()
    const counts = await countOwnWork(session, USER)
    expect(counts.waiting + counts.refused + counts.blocked).toBeGreaterThan(0)
  })

  it.skipIf(sample.notInOpenGuard)('is not deleted when the database cannot be opened', async () => {
    await sample.put()
    const before = await rows()
    db.close()
    vi.spyOn(db, 'open').mockRejectedValueOnce(Object.assign(new Error('newer'), { name: 'VersionError' }) as never)
    await expect(openDatabase()).rejects.toBeInstanceOf(DatabaseVersionMismatchError)
    await db.open()
    expect(await rows()).toEqual(before)
  })
})
