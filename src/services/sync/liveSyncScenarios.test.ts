import 'fake-indexeddb/auto'
import { execFileSync } from 'node:child_process'
import { v4 as uuidv4 } from 'uuid'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, db } from '@/services/storage/db'
import { getLogSheetByServerId, saveSettings, updateLogSheetFrom } from '@/services/storage'
import { buildAttachmentRef, saveAttachment } from '@/services/storage/attachments'
import { continueRemovedForm } from '@/services/storage/removedForms'
import {
  correctRejectedForm, createLocalFormDraft, getFormSubmission, queueFormDraftDiscard, saveAndFinalizeForm, saveLocalFormDraft
} from '@/services/storage/formSubmissions'
import { clearAuthSession, saveAuthSession } from '@/services/auth'
import { activateUserSession, clearUserSessionContext, reviveOwnedSubmittedQueueOnLogin } from '@/services/auth/sessionContext'
import { fetchBootstrap, login, claimLogSheet } from '@/services/api'
import { mergeInboxIntoLocalSheets, reconcileInboxRevocations } from '@/services/sync/logSheetSync'
import { pullFillableForms } from '@/services/sync/formCatalogSync'
import { getAllFormDefinitions } from '@/services/storage/formDefinitions'
import { pullInbox } from '@/services/sync/pullInbox'
import { pullOwnFormHistory } from '@/services/sync/formHistorySync'
import { syncManager } from '@/services/sync'
import { fetchRecordActions, formActionsPath, roundActionsPath, roundAssetActionsPath } from '@/services/api/recordActions'
import { pressOnce } from '@/utils/recordActions'
import { peopleWithUnsentWork, unsentAtSignOut } from '@/services/sync/unsentByOwner'
import { createNfcFaultReport } from '@/services/storage/nfcFaultReports'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import { clockOffsetMs, serverNow } from '@/services/clock/serverClock'
import type { LogSheet } from '@/types'

/**
 * The shipping delivery code against a **running server and its real database**, over a link that
 * breaks where it is told to. The other suites build the server's half by hand; these cases are about
 * the two halves together: what is in PostgreSQL, and what is left on the tablet, after each accident.
 *
 * Skipped unless pointed at a disposable server (it writes to it). `docs/sync.md` says how to start one:
 *
 *   LIVE_API=http://127.0.0.1:8081 LIVE_DB=<container> LIVE_DB_USER=… LIVE_PASSWORD=… \
 *   npx vitest run src/services/sync/liveSyncScenarios.test.ts
 */
const { LIVE_API: API, LIVE_DB, LIVE_DB_USER = 'live', LIVE_PASSWORD = '' } = process.env

const sql = (query: string): string => execFileSync('docker',
  ['exec', '-i', LIVE_DB!, 'psql', '-U', LIVE_DB_USER, '-d', LIVE_DB_USER, '-qtAX', '-v', 'ON_ERROR_STOP=1'],
  { input: query, encoding: 'utf8' }).trim()

// ---------------------------------------------------------------- the link

type Fault = 'offline' | 'lost-answer' | 'proxy-error'
let fault: { kind: Fault; on: RegExp; times: number } | null = null
const calls: string[] = []
const realFetch = globalThis.fetch

/** `lost-answer`: the server did the work and the tablet never heard. */
function breakLink(kind: Fault, on = /./, times = Infinity): void { fault = { kind, on, times } }
const mendLink = () => { fault = null }

const link: typeof fetch = async (input, init) => {
  const path = String(input).replace(API!, '')
  calls.push(`${init?.method ?? 'GET'} ${path.split('?')[0]}`)
  const hit = fault != null && fault.times > 0 && fault.on.test(path) ? fault : null
  if (hit) hit.times--
  if (hit?.kind === 'proxy-error') return new Response('<html>502</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })
  if (hit?.kind === 'offline') throw new TypeError('Failed to fetch')
  const answer = await realFetch(input, init)
  if (hit) { await answer.arrayBuffer(); throw new TypeError('Failed to fetch') }
  return answer
}

// ---------------------------------------------------------------- people and tablets

async function signIn(username: string): Promise<string> {
  await saveAuthSession(await login({ username, password: LIVE_PASSWORD }) as never)
  const bootstrap = await fetchBootstrap()
  await activateUserSession(username, String(bootstrap.userId))
  await reviveOwnedSubmittedQueueOnLogin(String(bootstrap.userId))
  await pullFillableForms()
  return String(bootstrap.userId)
}

async function signOut(): Promise<void> {
  await clearUserSessionContext()
  await clearAuthSession()
}

async function pull(): Promise<void> {
  const inbox = await pullInbox()
  await mergeInboxIntoLocalSheets(inbox.assigned)
  await reconcileInboxRevocations(inbox.assignedSheets)
  await pullOwnFormHistory()
}

/** Everything one tablet holds, so a second one can be used in the same test. */
type Tablet = Record<string, unknown[]>
async function putAway(): Promise<Tablet> {
  const held: Tablet = {}
  for (const table of db.tables) { held[table.name] = await table.toArray(); await table.clear() }
  await saveSettings({ ...DEFAULT_SETTINGS, serverUrl: API! })
  return held
}
/** A person has one session at a time, so the tablet picked up again asks its operator to sign in. */
async function pickUp(tablet: Tablet, username: string): Promise<void> {
  for (const table of db.tables) { await table.clear(); await table.bulkPut(tablet[table.name]) }
  await signIn(username)
}

// ---------------------------------------------------------------- work

const HOUR = 3_600_000
const newRound = (operator: string | null, dueMs = HOUR): string =>
  sql(`SELECT live_round(${operator ? `'${operator}'` : 'NULL'}, ${dueMs})`)
const round = async (id: string): Promise<LogSheet> => (await getLogSheetByServerId(id))!

/** In the server's order: the tablet may list a round's assets in another one. */
const assetsOf = (sheet: LogSheet) => sheet.entries.map(e => e.assetId).sort((a, b) => Number(a) - Number(b))
const readings = async (id: string, asset: number) => {
  const sheet = await round(id)
  return sheet.entries.find(e => e.assetId === assetsOf(sheet)[asset])!.formData
}

async function read(id: string, asset: number, values: Record<string, unknown>): Promise<void> {
  const ids = assetsOf(await round(id))
  await updateLogSheetFrom((await round(id)).localId, current => ({
    entries: current.entries.map(entry =>
      entry.assetId === ids[asset] ? applyOperatorEntrySave(entry, { ...entry.formData, ...values }, 'nfc') : entry)
  }))
}

async function complete(id: string, userId: string): Promise<void> {
  const at = serverNow()
  await updateLogSheetFrom((await round(id)).localId, () => ({
    status: 'submitted', syncStatus: 'pending', submittedAt: at, completedAt: at, completionClockOffsetMs: clockOffsetMs(),
    clientActionId: uuidv4(), assigneeUserId: userId, localOwnerUserId: userId
  }))
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])
async function photograph(id: string, asset: number, userId: string): Promise<string> {
  const sheet = await round(id)
  const photo = uuidv4()
  await saveAttachment({
    id: photo, logSheetLocalId: sheet.localId, logSheetServerId: id, assetId: assetsOf(sheet)[asset], fieldKey: 'photo',
    kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: JPEG.length, blob: new Blob([JPEG], { type: 'image/jpeg' }), width: 1, height: 1,
    syncStatus: 'pending', createdAt: Date.now(), createdByUserId: userId
  } as never)
  await read(id, asset, { photo: buildAttachmentRef([photo]) })
  return photo
}

const onServer = (id: string) => ({
  status: sql(`SELECT status FROM log_sheets WHERE id = ${id}`),
  temps: sql(`SELECT coalesce(string_agg(coalesce(form_data->>'temp', '-'), ',' ORDER BY asset_id), '') FROM log_sheet_entries WHERE log_sheet_id = ${id}`)
})
const voids = (id: string) => sql(`SELECT count(*) FROM log_sheet_void_submissions WHERE log_sheet_id = ${id}`)

async function newForm(note: string, extra: Record<string, unknown> = {}) {
  const definition = (await getAllFormDefinitions())[0]
  const unit = definition.subjectUnitIds[0]
  return createLocalFormDraft({
    formDefinitionId: definition.id, schemaVersionId: definition.schemaVersionId, formTitle: definition.title,
    reporterUnitId: unit, subjectUnitId: unit, fieldDefinitionsSnapshot: definition.fields, formData: { note, ...extra }
  })
}
const saveForm = async (localId: string, data: Record<string, unknown>) =>
  saveLocalFormDraft(localId, data, undefined, serverNow(), undefined, (await getFormSubmission(localId))!)
const finishForm = async (localId: string, data: Record<string, unknown>) => {
  const row = (await getFormSubmission(localId))!
  return saveAndFinalizeForm(localId, data, row.reporterUnitId, serverNow(), undefined, row)
}
const formRow = (localId: string) =>
  sql(`SELECT count(*) || ' ' || coalesce(max(status), '-') || ' ' || coalesce(max(form_data->>'note'), '-') FROM form_submissions WHERE local_id = '${localId}'`)

/** The supervisor's browser: signed in with a form and a cookie, as the panel is. */
async function panel(username: string) {
  let cookie = ''
  const ask = async (path: string, fields?: Record<string, string>): Promise<string> => {
    const body = fields && new URLSearchParams(fields)
    const answer = await realFetch(API + path, { method: body ? 'POST' : 'GET', body, headers: { cookie }, redirect: 'manual' })
    for (const set of answer.headers.getSetCookie()) if (set.startsWith('JSESSIONID')) cookie = set.split(';')[0]
    return answer.text()
  }
  const token = (page: string) => /name="_csrf"[^>]*value="([^"]+)"/.exec(page)![1]
  await ask('/login', { username, password: LIVE_PASSWORD, _csrf: token(await ask('/login')) })
  return {
    decide: async (id: string, asset: number, choice: Record<string, string>) => {
      const entry = sql(`SELECT id FROM log_sheet_entries WHERE log_sheet_id = ${id} ORDER BY asset_id OFFSET ${asset} LIMIT 1`)
      const path = `/log-sheets/${id}/entries/${entry}/readings`
      const page = await ask(path)
      const seenUpdatedAt = /name="seenUpdatedAt" value="(\d+)"/.exec(page)![1]
      const button = page.split('<button').find(tag => tag.includes(`/readings/${choice.kind.toLowerCase()}"`) && tag.includes('data-source'))
      const sourceId = /data-source="(\d+)"/.exec(button ?? '')?.[1] ?? ''
      const { kind, ...rest } = choice
      await ask(`${path}/${kind.toLowerCase()}`, { sourceId, seenUpdatedAt, reason: 'دلیل زنده', _csrf: token(page), ...rest })
    }
  }
}

describe.skipIf(!API || !LIVE_DB)('a tablet and a running server', () => {
  beforeAll(async () => {
    vi.stubGlobal('navigator', { onLine: true, userAgent: 'live' })
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { origin: 'http://tablet.local' }, setTimeout, clearTimeout }))
    vi.stubGlobal('fetch', link)
    if (!db.isOpen()) await db.open()
  })
  afterEach(async () => {
    if (process.env.LIVE_DEBUG) console.log('FILES', JSON.stringify(await db.attachments.toArray()), calls.slice(-14))
  })
  afterAll(() => vi.unstubAllGlobals())

  let me: string
  beforeEach(async () => {
    mendLink()
    await putAway()
    sql(`UPDATE log_sheets SET status = 'CANCELLED', assignee_user_id = NULL WHERE status IN ('PENDING', 'IN_PROGRESS', 'ASSIGNED')`)
    me = await signIn('op1')
    // Drafts of an earlier case are this person's too, and would arrive on every tablet they use.
    sql(`DELETE FROM form_submission_action_log WHERE form_submission_id IN (SELECT id FROM form_submissions WHERE status = 'DRAFT');
         DELETE FROM attachments WHERE form_submission_id IN (SELECT id FROM form_submissions WHERE status = 'DRAFT');
         DELETE FROM form_submissions WHERE status = 'DRAFT'`)
    calls.length = 0
  })

  describe('a round', () => {
    it('walked and finished without a link arrives whole when the link is back', async () => {
      const id = newRound('op1')
      await pull()
      breakLink('offline')
      await read(id, 0, { temp: 41 }); await read(id, 1, { temp: 42 }); await photograph(id, 2, me)
      await complete(id, me)
      await syncManager.sync()
      expect((await round(id)).syncStatus).not.toBe('synced')
      expect(onServer(id)).toEqual({ status: 'IN_PROGRESS', temps: '-,-,-' })
      expect((await unsentAtSignOut(me))?.counts).toMatchObject({ rounds: 1, files: 1 })
      mendLink()
      await syncManager.sync(); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '41,42,-' })
      expect(sql(`SELECT count(*) FROM attachments WHERE log_sheet_id = ${id}`)).toBe('1')
      expect((await round(id)).syncStatus).toBe('synced')
      expect(await unsentAtSignOut(me)).toBeNull()
    })

    it('whose answer was lost is sent again and is one completion', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 50 }); await complete(id, me)
      breakLink('lost-answer', /log-sheets\/batch/, 1)
      await syncManager.sync()
      expect(onServer(id).status).toBe('SUBMITTED')
      expect((await round(id)).syncStatus).not.toBe('synced')
      await syncManager.sync()
      expect((await round(id)).syncStatus).toBe('synced')
      expect(voids(id)).toBe('0')
      expect(sql(`SELECT count(*) FROM log_sheet_action_log WHERE log_sheet_id = ${id} AND action = 'SUBMIT'`)).toBe('1')
    })

    it('shows its progress, keeps an edit made after it, and a lost progress answer costs nothing', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 10 })
      breakLink('lost-answer', /progress/, 1)
      await syncManager.sync()
      await read(id, 0, { temp: 11 })
      mendLink(); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'IN_PROGRESS', temps: '11,-,-' })
      await pull()
      expect(await readings(id, 0)).toMatchObject({ temp: 11 })
    })

    it('pulled again unchanged is not sent, and a local edit made meanwhile survives the pull', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 1, { temp: 77 })
      const answers: number[] = []
      vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        const answer = await link(input, init)
        if (String(input).includes('/inbox')) answers.push((await answer.clone().arrayBuffer()).byteLength)
        return answer
      })
      await pull(); await pull()
      vi.stubGlobal('fetch', link)
      expect(await readings(id, 1)).toMatchObject({ temp: 77 })
      expect(answers.at(-1)).toBeLessThan(1_000)
    })

    it('edited on the panel reaches the tablet beside what is typed there', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 5 })
      sql(`UPDATE log_sheet_entries SET form_data = '{"temp": 99}', updated_at = updated_at + 5 WHERE log_sheet_id = ${id} AND asset_id = (SELECT max(asset_id) FROM log_sheet_entries WHERE log_sheet_id = ${id})`)
      await pull()
      expect(await readings(id, 0)).toMatchObject({ temp: 5 })
      expect(await readings(id, 2)).toMatchObject({ temp: 99 })
    })

    it('finished after somebody else took it over is kept for a supervisor, never dropped', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 66 }); await complete(id, me)
      sql(`UPDATE log_sheets SET status = 'SUBMITTED', completed_at = 1, submitted_at = 1, completed_by_user_id = (SELECT id FROM users WHERE username = 'op2'), assignee_user_id = (SELECT id FROM users WHERE username = 'op2') WHERE id = ${id}`)
      await syncManager.sync()
      expect(voids(id)).toBe('1')
      expect(sql(`SELECT payload::text LIKE '%66%' FROM log_sheet_void_submissions WHERE log_sheet_id = ${id}`)).toBe('t')
      const held = (await db.logSheets.toArray()).concat((await db.logSheetUserArchives.toArray()).map(a => a.sheet))
      expect(JSON.stringify(held)).toContain('66')
    })

    it('continued after a supervisor chose one reading and rejected another shows what they decided', async () => {
      const user = (name: string) => `(SELECT id FROM users WHERE username = '${name}')`
      const id = newRound('op1')
      // op1 walks it without a link; meanwhile it is given to op2, who finishes it.
      await pull(); await read(id, 0, { temp: 85 }); await complete(id, me)
      const first = await putAway()
      sql(`UPDATE log_sheets SET assignee_user_id = ${user('op2')}, updated_at = updated_at + 5 WHERE id = ${id}`)
      const op2 = await signIn('op2')
      await pull()
      await read(id, 0, { temp: 31 }); await read(id, 1, { temp: 32 }); await read(id, 2, { temp: 33 })
      await complete(id, op2); await syncManager.sync(); await pull()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '31,32,33' })
      const second = await putAway()
      await pickUp(first, 'op1'); await syncManager.sync()
      expect(voids(id)).toBe('1')

      const supervisor = await panel('sup1')
      await supervisor.decide(id, 0, { kind: 'TAKE' })
      await supervisor.decide(id, 1, { kind: 'REJECT' })
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '85,-,33' })

      // Opened again for op2, whose tablet still holds 31 and 32 as its own delivered work.
      const reopen = (assignee: string) => sql(`UPDATE log_sheets SET status = 'IN_PROGRESS', assignee_user_id = ${user(assignee)},
        completed_at = NULL, submitted_at = NULL, completed_by_user_id = NULL, updated_at = updated_at + 5 WHERE id = ${id}`)
      reopen('op2')
      await putAway(); await pickUp(second, 'op2'); await pull()
      expect([await readings(id, 0), await readings(id, 1), await readings(id, 2)].map(r => r.temp ?? null)).toEqual([85, null, 33])
      const sheet = await round(id)
      expect(sheet.entries.find(e => e.assetId === assetsOf(sheet)[1])!.rejection).toMatchObject({ reason: 'دلیل زنده' })
      await read(id, 1, { temp: 50 }); await complete(id, op2); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '85,50,33' })
      expect(await unsentAtSignOut(op2)).toBeNull()

      // And for op1, on a tablet that never saw any of it.
      reopen('op1')
      await putAway(); await signIn('op1'); await pull()
      expect([await readings(id, 0), await readings(id, 1), await readings(id, 2)].map(r => r.temp)).toEqual([85, 50, 33])
    }, 30_000)

    it('past its deadline is kept by the server, not lost', async () => {
      const id = newRound('op1', 1_500)
      await pull(); await read(id, 0, { temp: 33 })
      breakLink('offline')
      await new Promise(done => setTimeout(done, 1_800))
      await complete(id, me)
      mendLink(); await syncManager.sync()
      expect(voids(id)).toBe('1')
      expect((await round(id)).syncStatus).toBe('failed')
    })

    it('claimed twice belongs to one person', async () => {
      const id = newRound(null)
      await claimLogSheet(id)
      const first = await putAway()
      await signIn('op2')
      await expect(claimLogSheet(id)).rejects.toThrow()
      await pickUp(first, 'op1')
      await pull()
      expect((await round(id)).assigneeUserId).toBe(me)
    })

    it('of a big queue goes in pieces and every one arrives', async () => {
      const ids = Array.from({ length: 25 }, () => newRound('op1'))
      await pull()
      for (const id of ids) { await read(id, 0, { temp: 1 }); await complete(id, me) }
      breakLink('offline', /log-sheets\/batch/, 1)
      await syncManager.sync(); await syncManager.sync()
      expect(sql(`SELECT count(*) FROM log_sheets WHERE id IN (${ids.join(',')}) AND status = 'SUBMITTED'`)).toBe('25')
    }, 60_000)
  })

  describe('a round, further', () => {
    it('meeting a proxy that is up and a server that is not loses nothing', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 21 }); await complete(id, me)
      breakLink('proxy-error')
      await syncManager.sync(); await syncManager.sync()
      expect((await unsentAtSignOut(me))?.counts.rounds).toBe(1)
      mendLink(); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '21,-,-' })
    })

    it('whose photograph was stored and the answer lost holds it once', async () => {
      const id = newRound('op1')
      await pull(); const photo = await photograph(id, 0, me); await complete(id, me)
      breakLink('lost-answer', /attachments/, 1)
      for (let pass = 0; pass < 3; pass++) await syncManager.sync()
      expect(sql(`SELECT count(*) FROM attachments WHERE log_sheet_id = ${id}`)).toBe('1')
      expect(sql(`SELECT form_data->'photo'->'ids'->>0 FROM log_sheet_entries WHERE log_sheet_id = ${id} AND form_data ? 'photo'`)).toBe(photo)
      expect(await unsentAtSignOut(me)).toBeNull()
    })

    it('answers its own questions too, before and after the finish', async () => {
      const id = newRound('op1')
      await pull()
      const answer = async (shift: string) => updateLogSheetFrom((await round(id)).localId, current => ({
        sheetFormData: { shift }, sheetFormLocallyEditedAt: Math.max(Date.now(), (current.sheetFormLocallyEditedAt ?? 0) + 1)
      }))
      const stored = () => sql(`SELECT sheet_form_data->>'shift' FROM log_sheets WHERE id = ${id}`)
      await answer('صبح'); await syncManager.sync()
      expect(stored()).toBe('صبح')
      await answer('عصر'); await complete(id, me); await syncManager.sync()
      expect(stored()).toBe('عصر')
    })

    it('cancelled on the panel while it was walked is kept there with its readings', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 88 }); await complete(id, me)
      sql(`UPDATE log_sheets SET status = 'CANCELLED', cancelled_at = 1 WHERE id = ${id}`)
      await syncManager.sync()
      expect(sql(`SELECT count(*) FROM log_sheet_void_submissions WHERE log_sheet_id = ${id} AND payload::text LIKE '%88%'`)).toBe('1')
    })

    it('given away and back keeps the readings that never left the tablet', async () => {
      const id = newRound('op1')
      await pull()
      breakLink('offline', /progress/); await read(id, 0, { temp: 61 }); await syncManager.sync()
      const give = (to: string) => sql(`UPDATE log_sheets SET assignee_user_id = (SELECT id FROM users WHERE username = '${to}'), updated_at = updated_at + 5 WHERE id = ${id}`)
      give('op2'); await pull(); await pull()
      const everything = JSON.stringify([await db.logSheets.toArray(), await db.logSheetUserArchives.toArray()])
      expect(everything).toContain('"temp":61')
      give('op1'); await pull()
      expect(JSON.stringify([await db.logSheets.toArray(), await db.logSheetUserArchives.toArray()])).toContain('"temp":61')
    })

    it('the server no longer has, after a restored backup, stays here and is said to be unsent', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 77 }); await complete(id, me)
      // Backend V86 refuses to delete a round otherwise: this stands for a backup older than it.
      sql(`BEGIN; SET LOCAL app.record_purge = 'on'; DELETE FROM log_sheets WHERE id = ${id}; COMMIT`)
      await syncManager.sync(); await pull(); await syncManager.sync()
      expect((await round(id)).entries.map(e => e.formData.temp)).toContain(77)
      expect((await unsentAtSignOut(me))?.counts.rounds).toBe(1)
    })

    it('waits when the person signs in on another tablet, and goes when they come back', async () => {
      const id = newRound('op1')
      await pull(); await read(id, 0, { temp: 14 }); await complete(id, me)
      const here = await putAway()
      await signIn('op1')
      for (const table of db.tables) { await table.clear(); await table.bulkPut(here[table.name]) }
      await syncManager.sync()
      expect(onServer(id).status).toBe('IN_PROGRESS')
      expect((await round(id)).entries.map(e => e.formData.temp)).toContain(14)
      await signIn('op1'); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '14,-,-' })
    })

    it('that could not be done says so once, whatever answer is lost', async () => {
      const id = newRound('op1')
      await pull()
      await updateLogSheetFrom((await round(id)).localId, () => ({
        excuseRequest: {
          userId: me, reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی', saidAt: serverNow(), clientActionId: uuidv4(), state: 'pending'
        } as LogSheet['excuseRequest']
      }))
      breakLink('lost-answer', /excuse/, 1)
      await syncManager.sync(); await syncManager.sync(); await syncManager.sync()
      expect(sql(`SELECT count(*) FROM log_sheet_excuses WHERE log_sheet_id = ${id}`)).toBe('1')
      expect((await round(id)).excuseRequest?.state).not.toBe('pending')
    })
  })

  describe('two people on one tablet', () => {
    it('sends each one’s work under their own name only', async () => {
      const mine = newRound('op1')
      await pull(); await read(mine, 0, { temp: 71 }); await complete(mine, me)
      breakLink('offline'); await syncManager.sync(); await signOut(); mendLink()

      const other = await signIn('op2')
      await syncManager.sync()
      expect(onServer(mine).status).toBe('IN_PROGRESS')
      expect(await unsentAtSignOut(other)).toBeNull()
      const theirs = newRound('op2')
      await pull(); await read(theirs, 0, { temp: 72 }); await complete(theirs, other); await syncManager.sync()
      await signOut()

      await signIn('op1')
      await syncManager.sync()
      expect(sql(`SELECT string_agg(u.username || ':' || (SELECT min(e.form_data->>'temp') FROM log_sheet_entries e WHERE e.log_sheet_id = s.id), ' ' ORDER BY s.id) FROM log_sheets s JOIN users u ON u.id = s.completed_by_user_id WHERE s.id IN (${mine}, ${theirs})`)).toBe('op1:71 op2:72')
    })

    it('forgets that a reading was waiting once its owner is back and it is delivered', async () => {
      const id = newRound('op1')
      await pull()
      breakLink('offline'); await read(id, 0, { temp: 52 }); await syncManager.sync(); mendLink()
      await signIn('op2'); await pull()
      expect(await peopleWithUnsentWork()).toBe(1)
      await signIn('op1'); await pull(); await syncManager.sync()
      expect(onServer(id).temps).toBe('52,-,-')
      expect(await peopleWithUnsentWork()).toBe(0)
    })

    it('hands a photograph over with whoever took it', async () => {
      const id = newRound('op1')
      await pull()
      const photo = await photograph(id, 0, me)
      breakLink('offline', /attachments/)
      await syncManager.sync(); await signOut(); mendLink()
      sql(`UPDATE log_sheets SET assignee_user_id = (SELECT id FROM users WHERE username = 'op2'), updated_at = updated_at + 5 WHERE id = ${id}`)
      const other = await signIn('op2')
      await pull(); await syncManager.sync()
      expect(await unsentAtSignOut(other)).toBeNull()
      await signOut(); await signIn('op1'); await syncManager.sync()
      const kept = await db.attachments.get(photo)
      const stored = sql(`SELECT count(*) FROM attachments WHERE id::text = '${photo}'`)
      expect(stored === '1' || kept?.blob != null).toBe(true)
    })
  })

  describe('a form', () => {
    it('filled without a link arrives once, whatever answer is lost', async () => {
      breakLink('offline')
      const form = await newForm('نشتی')
      await finishForm(form.localId, { note: 'نشتی روغن', amount: 3 })
      await syncManager.sync()
      expect(formRow(form.localId)).toBe('0 - -')
      breakLink('lost-answer', /form/, 1)
      await syncManager.sync()
      mendLink(); await syncManager.sync(); await syncManager.sync()
      expect(formRow(form.localId)).toBe('1 SUBMITTED نشتی روغن')
      expect((await getFormSubmission(form.localId))?.syncStatus).toBe('synced')
    })

    it('with a photograph arrives with it once, though both answers are lost', async () => {
      const photo = uuidv4()
      const form = await newForm('با عکس', { pic: buildAttachmentRef([photo]) })
      await saveAttachment({
        id: photo, formSubmissionLocalId: form.localId, fieldKey: 'pic', kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: JPEG.length,
        blob: new Blob([JPEG], { type: 'image/jpeg' }), width: 1, height: 1, syncStatus: 'pending', createdAt: Date.now(), createdByUserId: me
      } as never)
      await finishForm(form.localId, form.formData)
      breakLink('lost-answer', /attachments/, 1); await syncManager.sync()
      breakLink('lost-answer', /forms\/submit/, 1); await syncManager.sync()
      mendLink(); await syncManager.sync(); await syncManager.sync()
      expect(formRow(form.localId)).toBe('1 SUBMITTED با عکس')
      expect(sql(`SELECT count(*) FROM attachments WHERE id::text = '${photo}'`)).toBe('1')
      expect(await unsentAtSignOut(me)).toBeNull()
    })

    it('typed on while its draft is on the way keeps the newer text on both sides', async () => {
      const form = await newForm('یک')
      await saveForm(form.localId, { note: 'یک' })
      breakLink('lost-answer', /form/, 1)
      await syncManager.sync()
      await saveForm(form.localId, { note: 'دو' })
      mendLink(); await syncManager.sync(); await pullOwnFormHistory()
      expect(formRow(form.localId)).toBe('1 DRAFT دو')
      expect((await getFormSubmission(form.localId))?.formData).toEqual({ note: 'دو' })
      expect((await getFormSubmission(form.localId))?.syncConflict).toBeFalsy()
    })

    it('changed on two tablets is a conflict with both versions kept', async () => {
      const form = await newForm('اول'); await saveForm(form.localId, { note: 'اول' })
      await syncManager.sync()
      const first = await putAway()
      await signIn('op1'); await pullOwnFormHistory()
      expect(await unsentAtSignOut(me)).toBeNull()
      await saveForm(form.localId, { note: 'از تبلت دوم' }); await syncManager.sync()
      expect(formRow(form.localId)).toBe('1 DRAFT از تبلت دوم')
      await pickUp(first, 'op1')
      await saveForm(form.localId, { note: 'از تبلت اول' })
      await syncManager.sync(); await pullOwnFormHistory()
      expect(formRow(form.localId)).toBe('1 DRAFT از تبلت دوم')
      const here = (await getFormSubmission(form.localId))!
      expect(here.formData).toEqual({ note: 'از تبلت اول' })
      expect(here.syncConflict).toBeTruthy()
    })

    it('discarded on one tablet leaves the other, and unsent work there is kept', async () => {
      const clean = await newForm('پاک'); await saveForm(clean.localId, { note: 'پاک' })
      const dirty = await newForm('ناتمام'); await saveForm(dirty.localId, { note: 'ناتمام' })
      await syncManager.sync(); await pullOwnFormHistory()
      const first = await putAway()
      await signIn('op1'); await pullOwnFormHistory()
      for (const form of [clean, dirty]) await queueFormDraftDiscard(form.localId)
      breakLink('lost-answer', /form/, 1); await syncManager.sync(); mendLink(); await syncManager.sync()
      expect(formRow(clean.localId)).toBe('0 - -')
      await pickUp(first, 'op1')
      await saveForm(dirty.localId, { note: 'ناتمام، ادامه' })
      await pullOwnFormHistory(); await syncManager.sync(); await pullOwnFormHistory()
      expect(await getFormSubmission(clean.localId)).toBeUndefined()
      const kept = (await getFormSubmission(dirty.localId))!
      expect(kept.formData).toEqual({ note: 'ناتمام، ادامه' })
      expect(formRow(dirty.localId)).toBe('0 - -')
    })

    it('refused by the server can be corrected and is then delivered', async () => {
      const form = await newForm('x')
      await finishForm(form.localId, { note: 'x', amount: 'نه عدد' })
      await syncManager.sync()
      const refused = (await getFormSubmission(form.localId))!
      expect(refused.syncStatus).toBe('failed')
      expect((await unsentAtSignOut(me))?.counts.forms).toBe(1)
      await correctRejectedForm(form.localId)
      await pullOwnFormHistory()
      await finishForm(form.localId, { note: 'x', amount: 7 })
      await syncManager.sync()
      expect(formRow(form.localId)).toBe('1 SUBMITTED x')
      expect(sql(`SELECT form_data->>'amount' FROM form_submissions WHERE local_id = '${form.localId}'`)).toBe('7')
    })

    it('survives a restored database: what only the tablet has is offered again, not deleted', async () => {
      const form = await newForm('پیش از بازیابی')
      await finishForm(form.localId, { note: 'پیش از بازیابی' })
      await syncManager.sync(); await pullOwnFormHistory()
      // A restore: the filing and its history position are gone and the database is another one.
      sql(`BEGIN; ALTER TABLE form_submissions DISABLE TRIGGER USER; DELETE FROM form_submission_action_log WHERE form_submission_id = (SELECT id FROM form_submissions WHERE local_id = '${form.localId}');
           DELETE FROM form_submissions WHERE local_id = '${form.localId}'; ALTER TABLE form_submissions ENABLE TRIGGER USER;
           INSERT INTO app_settings (setting_key, value, updated_at) VALUES ('sync.form_history_generation', md5(random()::text), 1)
             ON CONFLICT (setting_key) DO UPDATE SET value = excluded.value; COMMIT;`)
      await pullOwnFormHistory(); await pullOwnFormHistory()
      const kept = (await getFormSubmission(form.localId))!
      expect(kept.formData).toEqual({ note: 'پیش از بازیابی' })
      expect(kept.serverRemoved).toBeTruthy()
      const { draft } = await continueRemovedForm(form.localId, kept.formData, kept.reporterUnitId, serverNow())
      await finishForm(draft.localId, draft.formData)
      await syncManager.sync()
      expect(formRow(draft.localId)).toBe('1 SUBMITTED پیش از بازیابی')
    })
  })

  describe('a field that waits for another answer', () => {
    /** The note and the photograph of an asset are asked for only while its temperature is above 80. */
    const roundThatWaits = () => {
      const id = newRound('op1')
      sql(`UPDATE log_sheets SET field_definitions_snapshot = (SELECT jsonb_agg(CASE WHEN f->>'key' IN ('note', 'photo')
             THEN f || '{"validation":{"dependsOn":{"v":1,"effect":"SHOW","match":"ALL","when":[{"field":"temp","op":"gt","value":80}]}}}'::jsonb
             ELSE f END) FROM jsonb_array_elements(field_definitions_snapshot) f) WHERE id = ${id}`)
      return id
    }
    const answers = (id: string) => sql(`SELECT coalesce(form_data->>'temp', '-') || ' ' || coalesce(form_data->>'note', '-') || ' '
      || coalesce(jsonb_array_length(form_data->'photo'->'ids')::text, '-') FROM log_sheet_entries WHERE log_sheet_id = ${id} ORDER BY asset_id LIMIT 1`)

    it('keeps the answer and its photograph while it is asked, whichever arrives first', async () => {
      const id = roundThatWaits()
      await pull()
      breakLink('offline')
      await photograph(id, 0, me); await read(id, 0, { temp: 85, note: 'داغ است' })
      // The photograph is stored first; the temperature that opens its field comes with the finish.
      breakLink('offline', /progress|batch/, 2); await syncManager.sync()
      mendLink(); await complete(id, me); await syncManager.sync(); await syncManager.sync()
      expect(answers(id)).toBe('85 داغ است 1')
      expect(await unsentAtSignOut(me)).toBeNull()
    })

    it('drops an answer nobody was asked for, refuses nothing and leaves nothing waiting', async () => {
      const id = roundThatWaits()
      await pull(); await photograph(id, 0, me); await read(id, 0, { temp: 85, note: 'داغ است' }); await syncManager.sync()
      expect(answers(id)).toBe('85 داغ است 1')
      // Corrected without a link; what the page would have dropped is sent all the same.
      breakLink('offline'); await read(id, 0, { temp: 40 }); await complete(id, me); await syncManager.sync()
      breakLink('lost-answer', /batch/, 1); await syncManager.sync()
      mendLink(); await syncManager.sync(); await syncManager.sync()
      expect(onServer(id)).toEqual({ status: 'SUBMITTED', temps: '40,-,-' })
      expect(answers(id)).toBe('40 - -')
      expect(voids(id)).toBe('0')
      expect(await unsentAtSignOut(me)).toBeNull()
    })
  })

  describe('a button to another system', () => {
    // The other system is unreachable on purpose: a press is over when this server holds the request.
    const button = (subject: string, more = '') => sql(`WITH t AS (INSERT INTO outbound_targets (name, url, signing_secret, created_at, updated_at)
        VALUES ('انبار ' || md5(random()::text), 'http://127.0.0.1:9/none', md5(random()::text), 1, 1) RETURNING id)
      INSERT INTO outbound_actions (label, subject, target_id, form_definition_id, one_open, on_tablet, created_at, updated_at${more && ', all_roles'})
        SELECT 'درخواست', '${subject}', t.id, ${subject === 'FORM_SUBMISSION' ? "(SELECT id FROM form_definitions WHERE code = 'F1')" : 'NULL'}, false, true, 1, 1${more} FROM t RETURNING id`)
    const made = (action: string) => sql(`SELECT count(*) FROM outbound_requests WHERE action_id = ${action}`)
    const offered = async (path: string) => (await fetchRecordActions(path)).buttons.map(b => String(b.id))

    it('is one request whatever answer is lost, and none while there is no link', async () => {
      const id = newRound('op1')
      const action = button('LOG_SHEET')
      const path = roundActionsPath(id)
      await pull(); await read(id, 0, { temp: 30 })
      expect(await offered(path)).not.toContain(action)
      await complete(id, me); await syncManager.sync()
      expect(await offered(path)).toContain(action)

      breakLink('offline')
      await expect(pressOnce(path, action, {})).rejects.toThrow()
      mendLink(); await syncManager.sync()
      expect(made(action)).toBe('0')

      breakLink('lost-answer', new RegExp(`actions/${action}$`), 1)
      await expect(pressOnce(path, action, {})).rejects.toThrow()
      expect(made(action)).toBe('1')
      mendLink()
      expect((await pressOnce(path, action, {})).alreadyMade).toBe(true)
      expect(made(action)).toBe('1')
      expect((await pressOnce(path, action, {})).alreadyMade).toBe(false)
      expect(made(action)).toBe('2')
    })

    it('is found again by a tablet that was closed before the answer came', async () => {
      const id = newRound('op1')
      const action = button('LOG_SHEET')
      const path = roundActionsPath(id)
      await pull(); await read(id, 0, { temp: 31 }); await complete(id, me); await syncManager.sync()

      breakLink('lost-answer', new RegExp(`actions/${action}$`), 1)
      await expect(pressOnce(path, action, {})).rejects.toThrow()
      mendLink()
      vi.resetModules()
      const reopened = await import('@/utils/recordActions')
      const settled = await reopened.settlePresses(path, await fetchRecordActions(path))
      expect(settled).toMatchObject({ made: [{ label: expect.anything() }], unsent: [] })
      expect(made(action)).toBe('1')
    })

    it('stands on one asset and on a form, and only for whoever it was made for', async () => {
      const id = newRound('op1')
      const onAsset = button('LOG_SHEET_ASSET')
      const onForm = button('FORM_SUBMISSION')
      const forSupervisors = button('FORM_SUBMISSION', ', false')
      sql(`INSERT INTO outbound_action_roles SELECT ${forSupervisors}, id FROM roles WHERE code = 'SUPERVISOR'`)
      await pull(); await read(id, 0, { temp: 30 }); await complete(id, me)
      const form = await newForm('دکمه‌دار'); await finishForm(form.localId, { note: 'دکمه‌دار' })
      await syncManager.sync()

      const assets = assetsOf(await round(id))
      expect(await offered(roundAssetActionsPath(id, assets[0]))).toContain(onAsset)
      expect(await offered(roundAssetActionsPath(id, assets[1]))).toEqual([])
      const filing = formActionsPath(sql(`SELECT id FROM form_submissions WHERE local_id = '${form.localId}'`))
      const seen = await offered(filing)
      expect(seen).toContain(onForm)
      expect(seen).not.toContain(forSupervisors)
      await expect(pressOnce(filing, forSupervisors, {})).rejects.toThrow()
      expect(made(forSupervisors)).toBe('0')
    })
  })

  describe('a backup restored', () => {
    const shell = (command: string) => execFileSync('docker', ['exec', LIVE_DB!, 'sh', '-c', command], { encoding: 'utf8' })
    const backUp = () => shell(`pg_dump -U ${LIVE_DB_USER} -Fc -f /tmp/live.dump ${LIVE_DB_USER}`)
    /** As docs/backup.md says to, and the step the application takes on its next start. */
    const restore = (): boolean => {
      shell(`psql -qU ${LIVE_DB_USER} -d postgres -v ON_ERROR_STOP=1 -c 'DROP DATABASE ${LIVE_DB_USER} WITH (FORCE)' -c 'CREATE DATABASE ${LIVE_DB_USER}'
        pg_restore -U ${LIVE_DB_USER} -d ${LIVE_DB_USER} --exit-on-error /tmp/live.dump`)
      return sql('SELECT skip_ids_after_restore()') === 't'
    }
    const files = (id: string) => sql(`SELECT count(*) FROM attachments WHERE log_sheet_id = ${id}`)

    it('gets back from the tablet what was delivered after it, once, and gives no id out twice', async () => {
      sql('SELECT skip_ids_after_restore()')
      const [finished, walked, untouched] = [newRound('op1'), newRound('op1'), newRound('op1')]
      await pull()
      await read(finished, 0, { temp: 10 }); await read(untouched, 0, { temp: 5 })
      await syncManager.sync(); await pull()
      backUp()

      await read(finished, 0, { temp: 41 }); await photograph(finished, 1, me); await complete(finished, me)
      await read(walked, 2, { temp: 43 }); await photograph(walked, 0, me)
      const form = await newForm('پس از بک‌آپ'); await finishForm(form.localId, { note: 'پس از بک‌آپ' })
      await syncManager.sync(); await syncManager.sync(); await pull()
      expect(onServer(finished)).toEqual({ status: 'SUBMITTED', temps: '41,-,-' })
      expect(await unsentAtSignOut(me)).toBeNull()
      const lost = newRound('op1')

      expect(restore()).toBe(true)
      expect(onServer(finished)).toEqual({ status: 'IN_PROGRESS', temps: '10,-,-' })
      expect([files(finished), files(walked)]).toEqual(['0', '0'])
      // Written on the restored server before this tablet is seen again: newer than what the tablet has.
      sql(`UPDATE log_sheet_entries SET form_data = '{"temp": 6}', updated_at = ${Date.now() + 1_000} WHERE id =
             (SELECT min(id) FROM log_sheet_entries WHERE log_sheet_id = ${untouched})`)

      breakLink('lost-answer', /batch/, 1)
      await pull(); await syncManager.sync(); mendLink(); await syncManager.sync(); await pull(); await syncManager.sync()
      expect(onServer(finished)).toEqual({ status: 'SUBMITTED', temps: '41,-,-' })
      expect(onServer(walked)).toEqual({ status: 'IN_PROGRESS', temps: '-,-,43' })
      expect(onServer(untouched).temps.split(',')[0]).toBe('6')
      expect([files(finished), files(walked), voids(finished)]).toEqual(['1', '1', '0'])
      expect(await readings(untouched, 0)).toMatchObject({ temp: 6 })

      const kept = (await getFormSubmission(form.localId))!
      expect(formRow(form.localId) === '1 SUBMITTED پس از بک‌آپ' || kept.serverRemoved).toBeTruthy()
      expect(kept.formData).toEqual({ note: 'پس از بک‌آپ' })

      // The same backup a second time: still no id of the first life after it.
      const first = newRound('op1')
      expect(Number(first)).toBeGreaterThan(Number(lost))
      expect(restore()).toBe(true)
      expect(Number(newRound('op1'))).toBeGreaterThan(Number(first))
      await pull(); await syncManager.sync(); await syncManager.sync()
      expect(onServer(finished)).toEqual({ status: 'SUBMITTED', temps: '41,-,-' })
      expect([files(finished), files(walked), voids(finished)]).toEqual(['1', '1', '0'])
    }, 90_000)
  })

  it('reports a broken tag once when the answer is lost', async () => {
    const id = newRound('op1')
    await pull()
    const sheet = await round(id)
    const before = sql('SELECT count(*) FROM nfc_fault_reports')
    await createNfcFaultReport({ logSheetServerId: id, assetId: sheet.entries[0].assetId, reason: 'خراب' })
    breakLink('lost-answer', /fault/, 1)
    await syncManager.sync(); mendLink(); await syncManager.sync(); await syncManager.sync()
    expect(Number(sql('SELECT count(*) FROM nfc_fault_reports')) - Number(before)).toBe(1)
  })
})
