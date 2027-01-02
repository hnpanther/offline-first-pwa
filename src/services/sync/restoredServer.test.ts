import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { fetchLogSheetBundle, fetchLogSheetInbox, pushLogSheetProgressBatch, submitLogSheetsBatch, type LogSheetBundleDto } from '@/services/api'
import { setSessionUserId } from '@/services/auth/sessionContext'
import { syncManager } from '@/services/sync'
import { ensureLocalLogSheet, mergeInboxIntoLocalSheets, toBatchPayload } from '@/services/sync/logSheetSync'
import { pullInbox } from '@/services/sync/pullInbox'
import { noteServerLife } from '@/services/sync/restoredServer'
import { holdsUndeliveredReadings } from '@/services/sync/undelivered'
import { updateLogSheet } from '@/services/storage'
import { archiveLogSheetForUser, getArchivedLogSheet } from '@/services/storage/logSheetArchive'
import { db } from '@/services/storage/db'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import type { LocalAttachment, LogSheet, NfcFaultReport } from '@/types'

/** A server restored from a backup, as this tablet meets it (issue S-61). */
vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(), fetchLogSheetInbox: vi.fn(), submitLogSheetsBatch: vi.fn(),
  pushLogSheetProgressBatch: vi.fn(), submitNfcFaultReportsBatch: vi.fn(async () => []), uploadAttachment: vi.fn(async () => ({})),
  submitRoundExcuses: vi.fn(async () => []), fetchBootstrap: vi.fn(), fetchLogSheetBundle: vi.fn()
}))

const HOUR = 3_600_000
const ME = '7'
const now = Date.now()
/** What the server holds of the two assets of round 55, and of its one question. */
let entries: Record<string, { formData: Record<string, unknown>; updatedAt: number }>
let answers: { data: Record<string, unknown> | null; at: number | null }
let status: string
let life: string

const bundle = () => ({
  sheet: { id: 55, templateId: 3, templateName: 'راند', status, assigneeUserId: 7, dueAt: now + HOUR, createdAt: now - HOUR,
    updatedAt: now, sheetFormData: answers.data, sheetFormUpdatedAt: answers.at },
  context: null,
  entries: Object.entries(entries).map(([assetId, e]) => ({ assetId: Number(assetId), assetName: 'پمپ', classId: 2, createdAt: 1, ...e }))
}) as unknown as LogSheetBundleDto

async function inbox(open = true): Promise<void> {
  vi.mocked(fetchLogSheetInbox).mockResolvedValue({ serverTime: now, databaseLife: life, available: [], assigned: open ? [bundle()] : [] })
  await mergeInboxIntoLocalSheets((await pullInbox()).assigned)
}
const round = async () => (await db.logSheets.where('serverId').equals('55').first()) as LogSheet
const reading = async (asset: string) => (await round()).entries.find(e => e.assetId === asset)!.formData.temp
const edit = async (asset: string, temp: number, at = Date.now()) => {
  const sheet = await round()
  await updateLogSheet(sheet.localId, { entries: sheet.entries.map(e =>
    e.assetId === asset ? applyOperatorEntrySave(e, { temp }, 'nfc', at) : e) })
}
/** The server takes what the progress lane sends, as the real one does. */
const acceptProgress = () => vi.mocked(pushLogSheetProgressBatch).mockImplementation(async items => items.map(item => {
  for (const e of item.entries ?? []) entries[String(e.assetId)] = { formData: e.formData as never, updatedAt: e.updatedAt ?? now }
  if (item.sheetFormData) answers = { data: item.sheetFormData, at: Date.now() }
  return { localId: item.localId, serverId: item.serverId, outcome: 'SAVED', savedAt: Date.now() } as never
}))
const blank = () => { entries = { 1: { formData: {}, updatedAt: 1 }, 2: { formData: {}, updatedAt: 1 } }; answers = { data: null, at: null } }

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
  await db.syncMeta.put({ key: 'authSession', value: {
    accessToken: 't', generation: 'g', username: 'op', expiresAt: now + 24 * HOUR,
    permissions: ['POST:/api/log-sheets/batch', 'POST:/api/log-sheets/progress'] } })
  vi.stubGlobal('navigator', { onLine: true })
  await setSessionUserId(ME)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  blank()
  status = 'IN_PROGRESS'
  life = 'one'
  vi.mocked(submitLogSheetsBatch).mockReset()
  acceptProgress()
  await inbox()
})

describe('an open round', () => {
  it('keeps the readings the restored server lost, and sends them again', async () => {
    await edit('1', 40)
    await syncManager.sync()
    expect(entries[1].formData).toEqual({ temp: 40 })
    await inbox()
    expect((await round()).entries.every(e => e.locallyEditedAt == null)).toBe(true)

    blank()
    life = 'two'
    await inbox()
    expect(await reading('1')).toBe(40)
    expect(holdsUndeliveredReadings(await round())).toBe(true)

    await syncManager.sync()
    expect(entries[1].formData).toEqual({ temp: 40 })
    expect(holdsUndeliveredReadings(await round())).toBe(false)
  })

  it('does the same for the round’s own answers', async () => {
    const sheet = await round()
    await updateLogSheet(sheet.localId, { sheetFormData: { leak: 'خیر' }, sheetFormLocallyEditedAt: Date.now() })
    await syncManager.sync()
    await inbox()
    blank()
    life = 'two'
    await inbox()
    expect((await round()).sheetFormData).toEqual({ leak: 'خیر' })
    await syncManager.sync()
    expect(answers.data).toEqual({ leak: 'خیر' })
  })

  it('sends a clear of the round’s answers again, also after the inbox left no map here (S-64)', async () => {
    const save = async (sheetFormData: Record<string, unknown>) =>
      updateLogSheet((await round()).localId, { sheetFormData, sheetFormLocallyEditedAt: Date.now() })
    await save({ leak: 'بله' })
    await syncManager.sync()
    const backup = { data: { leak: 'بله' }, at: Date.now() }
    await save({})
    await syncManager.sync()
    expect(answers.data).toEqual({})
    // The server keeps «no answers» as nothing.
    answers = { data: null, at: Date.now() }
    await inbox()
    expect((await round()).sheetFormData).toBeUndefined()

    answers = backup
    life = 'two'
    await inbox()
    expect((await round()).sheetFormData).toEqual({})
    expect(holdsUndeliveredReadings(await round())).toBe(true)
    await syncManager.sync()
    expect(answers.data).toEqual({})
  })

  it('a completion still waiting says the clear too', async () => {
    const before = await round()
    await db.logSheets.put({ ...before, status: 'submitted', syncStatus: 'pending', clientActionId: 'k', completedAt: now,
      sheetFormData: undefined, sheetFormDeliveredAt: now })
    life = 'two'
    await noteServerLife('two')
    expect(toBatchPayload(await round())).toMatchObject({ clientActionId: 'k', sheetFormData: {} })
  })

  it('claims nothing where the server still has the same reading, and gives way to a newer one', async () => {
    await edit('1', 40)
    await edit('2', 50)
    await syncManager.sync()
    await inbox()
    entries[2] = { formData: { temp: 51 }, updatedAt: entries[2].updatedAt + 1 }
    life = 'two'
    await inbox()
    expect([await reading('1'), await reading('2')]).toEqual([40, 51])
    expect(holdsUndeliveredReadings(await round())).toBe(false)
  })

  it('treats a save made after the restore as an edit like any other', async () => {
    await edit('1', 40)
    await syncManager.sync()
    blank()
    await noteServerLife('two')
    await edit('1', 42, now - HOUR)
    entries[1] = { formData: { temp: 1 }, updatedAt: now + HOUR }
    life = 'two'
    await inbox()
    expect(await reading('1')).toBe(42)
  })

  it('survives a second restore before the first was answered', async () => {
    await edit('1', 40)
    await syncManager.sync()
    blank()
    life = 'two'
    await inbox()
    life = 'three'
    await inbox()
    expect(await reading('1')).toBe(40)
    entries[1] = { formData: { temp: 41 }, updatedAt: now + HOUR }
    await inbox()
    expect(await reading('1')).toBe(41)
  })
})

describe('a completed round', () => {
  const complete = async () => {
    await edit('1', 40)
    const sheet = await round()
    await updateLogSheet(sheet.localId, { status: 'submitted', syncStatus: 'pending', clientActionId: 'key-1', completedAt: now })
    vi.mocked(submitLogSheetsBatch).mockImplementation(async items => items.map(item =>
      ({ localId: item.localId, serverId: 55, outcome: 'SUBMITTED' }) as never))
    await syncManager.sync()
    expect((await round()).syncStatus).toBe('synced')
  }

  it('goes again under its own key, whatever the restored server says about the round', async () => {
    await complete()
    blank()
    life = 'two'
    await inbox()
    expect(await round()).toMatchObject({ status: 'submitted', syncStatus: 'pending', clientActionId: 'key-1' })
    expect(await reading('1')).toBe(40)
    expect(holdsUndeliveredReadings(await round())).toBe(true)

    await syncManager.sync()
    const sent = vi.mocked(submitLogSheetsBatch).mock.lastCall![0][0]
    expect(sent).toMatchObject({ clientActionId: 'key-1', redelivery: true })
    expect((await round()).syncStatus).toBe('synced')
    expect(toBatchPayload(await round()).redelivery).toBeUndefined()
    // Delivered to this life now: the same answer again changes nothing.
    await inbox(false)
    expect((await round()).syncStatus).toBe('synced')
  })

  it('is left alone when the completion is somebody else’s', async () => {
    status = 'SUBMITTED'
    entries[1] = { formData: { temp: 9 }, updatedAt: now }
    await inbox()
    expect((await round()).syncStatus).toBe('synced')
    life = 'two'
    await inbox(false)
    expect((await round()).syncStatus).toBe('synced')
  })

  it('goes again when the server had refused it and kept it for review', async () => {
    await complete()
    await updateLogSheet((await round()).localId, { syncStatus: 'failed', lastSubmitOutcome: 'EXPIRED', serverKeptAt: 5 })
    life = 'two'
    await inbox(false)
    expect(await round()).toMatchObject({ syncStatus: 'pending', clientActionId: 'key-1' })
    expect((await round()).serverKeptAt).toBeUndefined()
  })

  it('goes again from the archive of a shared tablet, for its owner', async () => {
    await complete()
    await archiveLogSheetForUser(await round(), ME)
    await db.logSheets.clear()
    life = 'two'
    await inbox(false)
    expect(await getArchivedLogSheet('55', ME)).toMatchObject({ syncStatus: 'pending', redeliveryOf: 'key-1' })
    await syncManager.sync()
    expect(vi.mocked(submitLogSheetsBatch).mock.lastCall![0][0]).toMatchObject({ clientActionId: 'key-1', redelivery: true })
    expect((await getArchivedLogSheet('55', ME))?.syncStatus).toBe('synced')
  })

  it('takes its files with it, and the fault reports', async () => {
    await complete()
    const { localId } = await round()
    const file = (id: string, more: Partial<LocalAttachment>) => ({ id, logSheetLocalId: localId, logSheetServerId: '55', fieldKey: 'p',
      kind: 'IMAGE', mimeType: 'image/webp', sizeBytes: 1, createdAt: now, uploadedAt: now, syncStatus: 'synced', blob: new Blob(['x']), ...more }) as LocalAttachment
    await db.attachments.bulkAdd([file('whole', {}), file('bytes-gone', { blob: undefined }), file('removed', { pendingDelete: true }),
      file('other-round', { logSheetLocalId: 'elsewhere' })])
    await db.nfcFaultReports.add({ id: 'f', logSheetServerId: '55', assetId: '1', source: 'MOBILE', createdAt: now, syncStatus: 'synced', clientActionId: 'c' } as NfcFaultReport)
    life = 'two'
    await inbox(false)
    const states = Object.fromEntries((await db.attachments.toArray()).map(f => [f.id, f.syncStatus]))
    expect(states).toEqual({ whole: 'pending', 'bytes-gone': 'synced', removed: 'synced', 'other-round': 'synced' })
    expect((await db.nfcFaultReports.get('f'))?.syncStatus).toBe('pending')
  })
})

describe('a delivered photograph whose round has nothing else to send again (S-63)', () => {
  const photo = async (id = 'p') => {
    const { localId } = await round()
    await db.attachments.put({ id, logSheetLocalId: localId, logSheetServerId: '55', fieldKey: 'p', kind: 'IMAGE', mimeType: 'image/webp',
      sizeBytes: 1, createdAt: now, uploadedAt: now, syncStatus: 'synced', blob: new Blob(['x']) } as LocalAttachment)
  }
  const state = async () => (await db.attachments.get('p'))?.syncStatus

  it('the completion is still waiting', async () => {
    await photo()
    await updateLogSheet((await round()).localId, { status: 'submitted', syncStatus: 'pending', clientActionId: 'key-1', completedAt: now })
    await noteServerLife('two')
    expect(await state()).toBe('pending')
    expect(await round()).toMatchObject({ syncStatus: 'pending', clientActionId: 'key-1' })
  })

  it('every reading is being edited', async () => {
    await photo()
    await edit('1', 1)
    await edit('2', 2)
    await noteServerLife('two')
    expect(await state()).toBe('pending')
  })

  it('but not of a round taken from this operator, nor one somebody else completed', async () => {
    await photo()
    const { localId } = await round()
    await updateLogSheet(localId, { status: 'submitted', syncStatus: 'synced' })
    await noteServerLife('two')
    expect(await state()).toBe('synced')
  })
})

describe('which life', () => {
  it('only remembers the first one it sees, and says nothing for an older server', async () => {
    expect(await noteServerLife(undefined)).toBe(false)
    await db.syncMeta.delete('server-life:')
    await db.syncMeta.where('key').startsWith('server-life:').delete()
    expect(await noteServerLife('first')).toBe(false)
    expect(await noteServerLife('first')).toBe(false)
    expect(await noteServerLife('second')).toBe(true)
  })

  it('asks for the reference lists from the start again', async () => {
    await db.lookupLists.put({ id: 'staff', code: 'staff', revision: 50, cursorSince: 50, cursorAfterId: 3, complete: true } as never)
    await noteServerLife('two')
    expect(await db.lookupLists.get('staff')).toMatchObject({ revision: -1, cursorSince: 0, cursorAfterId: 0, complete: true, fullPass: expect.any(String) })
  })
})

it('a round this app cannot show keeps the copy held here and is not taken for a revoked one (backend R-81)', async () => {
  await edit('1', 40)
  const named = { upgradeRequired: true, context: null, entries: [], sheet: { id: 55, templateId: 3, status: 'IN_PROGRESS', assigneeUserId: 7,
    dueAt: now + 2 * HOUR, createdAt: 1, updatedAt: 1, entrySchema: { version: 0, filtered: false, definitions: [], byAsset: {} } } } as unknown as LogSheetBundleDto
  expect((await mergeInboxIntoLocalSheets([named])).skipped).toEqual(['55'])
  expect(await round()).toMatchObject({ dueAt: now + 2 * HOUR, status: 'draft' })
  expect((await round()).syncError).toBeUndefined()
  expect(await reading('1')).toBe(40)

  // Opened: the copy held here, or a sentence — never an empty round.
  const refused = new ApiError(409, 'x', { code: 'CLIENT_UPGRADE_REQUIRED' })
  vi.mocked(fetchLogSheetBundle).mockRejectedValue(refused)
  expect((await ensureLocalLogSheet(named.sheet, { refreshBundleOnline: true })).entries).toHaveLength(2)
  await db.logSheets.clear()
  await expect(ensureLocalLogSheet(named.sheet, { refreshBundleOnline: true })).rejects.toThrow('به‌روزرسانی')
  await expect(ensureLocalLogSheet(named.sheet, { refreshBundleOnline: false })).rejects.toThrow('به‌روزرسانی')
  expect(await db.logSheets.count()).toBe(0)
})
