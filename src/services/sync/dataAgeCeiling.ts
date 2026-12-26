/**
 * The hard age ceiling for data on this device (backend V77, backend roadmap §42).
 *
 * <h2>What it is for</h2>
 *
 * The other purges never touch work whose readings only this device holds. A tablet that leaves the
 * organisation would then carry field data for ever. When an administrator switches the ceiling on,
 * every round, archived copy, form, file, NFC fault report and unsaved form input that nobody has
 * touched for `maxDataAgeDays` leaves the device, delivered or not. It runs at app start, offline and
 * without a session, then every hour, and after each sync pass (once delivery has been tried).
 *
 * <h2>How age is counted</h2>
 *
 * Not from the stamps on the rows: a tablet whose clock was wrong when the work was done would see
 * last week's round as years old. A **ledger** in `syncMeta` remembers, per item, a marker of its
 * latest activity and the corrected time ({@link serverNow}) at which this device first saw that
 * marker. New activity changes the marker and starts the count again. Losing the ledger starts every
 * count again too, and so does learning the setting for the first time: every unknown errs towards
 * keeping the data.
 *
 * <h2>Nothing undelivered goes without a warning</h2>
 *
 * Undelivered work is announced {@link WARNING_DAYS} days ahead, and never deleted sooner than
 * {@link MIN_WARNED_MS} after it was first announced on this device. So a tablet opened after two
 * months in a locker first says what it is about to delete, and deletes it a day later.
 *
 * <h2>What it does not remove</h2>
 *
 * Reference copies (equipment, form definitions, templates). Reference lists have their own lease. A
 * tablet that is never opened again deletes nothing: only disk encryption or an MDM answers that.
 *
 * Each undelivered item removed is recorded in the transaction that deletes it and reported to the
 * panel at the next signed-in contact — what it was and whose, never a reading.
 */

import { v4 as uuidv4 } from 'uuid'
import { db } from '@/services/storage/db'
import { getSettings } from '@/services/storage'
import { reportDataPurges, type DataPurgeItem } from '@/services/api'
import { APP_VERSION } from '@/services/pwa/appVersion'
import { clockOffsetMs, lastServerTimeSeen, serverNow } from '@/services/clock/serverClock'
import { EDITOR_RECOVERY_PREFIX, parseEditorRecoveryKey } from '@/services/storage/editorRecovery'
import { localWorkVersion } from '@/services/storage/localWorkVersion'
import { resolveMaxDataAgeDays } from '@/services/sync/deviceRetention'
import { holdsUndeliveredAnswers, holdsUndeliveredReadings, holdsUndeliveredWork, latestEditMarker } from '@/services/sync/undelivered'
import { useAppStore, type DataAgeNotice } from '@/store'
import { isLogSheetCancelled, isLogSheetExpired, isReopenedAfterSync } from '@/utils/logSheetStatus'
import type { LocalAttachment, LocalFormSubmission, LogSheet } from '@/types'

const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS

/** How long before its deletion undelivered work is announced. */
export const WARNING_DAYS = 3
/** The least time between the first announcement of an item and its deletion. */
export const MIN_WARNED_MS = DAY_MS
/** Added when an administrator shortens the period, so the new value cannot delete at once. */
export const SHORTENED_GRACE_MS = WARNING_DAYS * DAY_MS
const RECHECK_MS = HOUR_MS

export const DATA_AGE_LEDGER_KEY = 'dataAgeLedger'
export const DATA_PURGE_REPORTS_KEY = 'dataPurgeReports'
/** Rows kept while the server cannot be told. Past this the oldest are dropped. */
export const MAX_WAITING_REPORTS = 500
const REPORT_BATCH = 100
const REPORT_RETRY_MS = 10 * 60 * 1000

interface LedgerEntry {
  marker: string
  seenAt: number
  /** When the item was first announced as about to be deleted. */
  warnedAt?: number
}

interface Ledger {
  days: number
  graceUntil?: number
  items: Record<string, LedgerEntry>
}

/** One thing that ages and is deleted as a whole. */
interface AgingItem {
  key: string
  marker: string
  /** Deleting it would lose work no server has. */
  atRisk: boolean
  /** Work the server holds and would send again: aged from the last contact, not from activity. */
  openOnServer: boolean
  /** A row of it is being sent right now. */
  sending: boolean
  report: Omit<DataPurgeItem, 'clientId' | 'purgedAt'>
  /** The rows that go when it goes. */
  rows: Rows
}

type AgingStore =
  'logSheets' | 'logSheetUserArchives' | 'formSubmissions' | 'attachments' | 'nfcFaultReports' | 'syncMeta'
type Rows = Partial<Record<AgingStore, string[]>>

export interface CeilingResult extends DataAgeNotice {
  /** Items deleted by this pass, delivered copies included. */
  deleted: number
}

// ------------------------------------------------------------------------------------------------
// What is on the device
// ------------------------------------------------------------------------------------------------

function digest(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `${text.length}.${hash.toString(36)}`
}

function numericId(value: string | undefined): number | undefined {
  const id = Number(value)
  return value && Number.isSafeInteger(id) && id > 0 ? id : undefined
}

function latest(...stamps: Array<number | undefined>): number | undefined {
  const known = stamps.filter((stamp): stamp is number => typeof stamp === 'number' && stamp > 0)
  return known.length ? Math.max(...known) : undefined
}

/**
 * A device stamp as the server would write it. Nothing rather than zero or less: the server refuses
 * such a stamp and with it the whole report, which would then be sent for ever.
 */
function asServerTime(stamp: number | undefined): number | undefined {
  if (stamp == null || !Number.isFinite(stamp) || stamp <= 0) return undefined
  const corrected = Math.round(stamp + clockOffsetMs())
  return corrected > 0 ? corrected : undefined
}

function isUnsentFile(file: LocalAttachment): boolean {
  return file.syncStatus !== 'synced' && !file.pendingDelete
}

/**
 * A deletion the operator made that the server has not been told of, and would still act on: the
 * round or filing is not finished. Forgotten here, the file stays on the server and keeps its place
 * in the field, and the next photo is refused for a full field (issue S-27). Once the work is
 * delivered the server's copy is evidence and stays, so there is nothing left to tell.
 */
function isUnsentDeletion(
  file: LocalAttachment,
  sheet: LogSheet | undefined,
  form: LocalFormSubmission | undefined
): boolean {
  if (!file.pendingDelete) return false
  if (form) return form.status === 'draft' && !form.pendingDiscard && !!file.formSubmissionId
  return sheet?.status === 'draft' && !!file.logSheetServerId
}

function roundTitle(sheet: LogSheet): string {
  return [sheet.templateName, sheet.scopeSummary].filter(Boolean).join(' — ')
}

/** The activity on a round that restarts its count. A sync that changes nothing here does not. */
function roundMarker(sheet: LogSheet): unknown[] {
  return [
    latestEditMarker(sheet), sheet.status, sheet.completedAt, sheet.submittedAt, sheet.serverStatus,
    sheet.dueAt, sheet.localOwnerUserId, sheet.createdAt, sheet.excuseRequest?.clientActionId
  ]
}

function filesMarker(files: LocalAttachment[]): unknown[] {
  // Deleting a file is work on the round too. Added only when there is one, so that rows without
  // any keep the marker, and with it the count, they already have.
  const deletions = files.filter(file => file.pendingDelete).length
  return [files.length, latest(...files.map(file => file.createdAt)), ...(deletions > 0 ? [deletions] : [])]
}

interface EditorRow {
  key: string
  value?: unknown
}

/** Everything a pass reads, in one step: see {@link runPass}. */
async function readStores() {
  const [sheets, archives, forms, files, faults, editors, ledger, reports] = await Promise.all([
    db.logSheets.toArray(),
    db.logSheetUserArchives.toArray(),
    db.formSubmissions.toArray(),
    db.attachments.toArray(),
    db.nfcFaultReports.toArray(),
    db.syncMeta.where('key').startsWith(EDITOR_RECOVERY_PREFIX).toArray() as Promise<EditorRow[]>,
    db.syncMeta.get(DATA_AGE_LEDGER_KEY),
    db.syncMeta.get(DATA_PURGE_REPORTS_KEY)
  ])
  return {
    sheets, archives, forms, files, faults, editors,
    ledger: asLedger(ledger?.value),
    waiting: asReports(reports?.value)
  }
}

type Stores = Awaited<ReturnType<typeof readStores>>

function collectItems(stores: Stores, formTitles: Map<string, string>, now: number): AgingItem[] {
  const { sheets, archives, forms, files, faults, editors } = stores
  const sheetsById = new Map(sheets.map(sheet => [sheet.localId, sheet]))
  const formsById = new Map(forms.map(form => [form.localId, form]))

  // A file belongs to its round or form, except one captured by somebody else before the round
  // was handed over: the new holder's work must not keep it alive, so it ages by itself.
  const filesOf = new Map<string, LocalAttachment[]>()
  const looseFiles: LocalAttachment[] = []
  for (const file of files) {
    const sheet = file.logSheetLocalId ? sheetsById.get(file.logSheetLocalId) : undefined
    const form = file.formSubmissionLocalId ? formsById.get(file.formSubmissionLocalId) : undefined
    const owner = sheet?.localOwnerUserId ?? form?.createdByUserId
    const foreign = !!file.createdByUserId && !!owner && file.createdByUserId !== owner
    const group = sheet ? `round:${sheet.localId}` : form ? `form:${form.localId}` : null
    if (!group || foreign) looseFiles.push(file)
    else filesOf.set(group, [...(filesOf.get(group) ?? []), file])
  }

  // Unsaved input goes with the round or saved filing it belongs to; the rest stands alone.
  const editorsOf = new Map<string, EditorRow[]>()
  const looseEditors: EditorRow[] = []
  for (const row of editors) {
    const parsed = parseEditorRecoveryKey(row.key)
    const group = parsed?.kind === 'round' && sheetsById.has(parsed.sheetLocalId)
      ? `round:${parsed.sheetLocalId}`
      : parsed?.kind === 'form' && parsed.mode === 'edit' && formsById.has(parsed.id)
        ? `form:${parsed.id}`
        : null
    if (group) editorsOf.set(group, [...(editorsOf.get(group) ?? []), row])
    else looseEditors.push(row)
  }

  const childrenOf = (group: string): Rows => ({
    attachments: (filesOf.get(group) ?? []).map(file => file.id),
    syncMeta: (editorsOf.get(group) ?? []).map(row => row.key)
  })

  const items: AgingItem[] = []
  const riskyActions = new Set<string>()

  for (const sheet of sheets) {
    const key = `round:${sheet.localId}`
    const own = filesOf.get(key) ?? []
    const drafts = editorsOf.get(key) ?? []
    const unsent = own.filter(isUnsentFile)
    const readings = holdsUndeliveredWork(sheet)
    if (readings && sheet.clientActionId) riskyActions.add(sheet.clientActionId)
    items.push({
      key,
      marker: digest([roundMarker(sheet), filesMarker(own), drafts.map(row => [row.key, row.value])]),
      atRisk: readings || unsent.length > 0 || drafts.length > 0 ||
        own.some(file => isUnsentDeletion(file, sheet, undefined)),
      openOnServer: isReopenedAfterSync(sheet, now) ||
        (sheet.status === 'draft' && !isLogSheetExpired(sheet, now) && !isLogSheetCancelled(sheet)),
      sending: sheet.syncStatus === 'syncing' || sheet.progressSyncStatus === 'syncing' ||
        own.some(file => file.syncStatus === 'syncing'),
      report: {
        // Its readings arrived and only files are lost: said as files, or the panel would
        // announce a lost round that is in its own list.
        kind: readings || drafts.length > 0 ? 'ROUND' : 'FILE',
        logSheetId: numericId(sheet.serverId),
        title: roundTitle(sheet),
        fileCount: unsent.length,
        ownerUserId: numericId(sheet.localOwnerUserId ?? sheet.assigneeUserId),
        lastActivityAt: asServerTime(latest(latestEditMarker(sheet), sheet.completedAt, sheet.submittedAt,
          ...own.map(file => file.createdAt)) ?? sheet.updatedAt ?? sheet.createdAt)
      },
      rows: { logSheets: [sheet.id], ...childrenOf(key) }
    })
  }

  for (const { id, userId, archivedAt, sheet } of archives) {
    items.push({
      key: `archive:${id}`,
      marker: digest([roundMarker(sheet), archivedAt]),
      // The live round may still hold the same completion; it is then reported once, there.
      atRisk: holdsUndeliveredReadings(sheet) &&
        !(sheet.clientActionId && riskyActions.has(sheet.clientActionId)),
      openOnServer: false,
      sending: sheet.syncStatus === 'syncing',
      report: {
        kind: 'ARCHIVE',
        logSheetId: numericId(sheet.serverId),
        title: roundTitle(sheet),
        fileCount: 0,
        ownerUserId: numericId(userId),
        lastActivityAt: asServerTime(latest(latestEditMarker(sheet), sheet.completedAt, sheet.submittedAt) ??
          archivedAt)
      },
      rows: { logSheetUserArchives: [id] }
    })
  }

  for (const form of forms) {
    const key = `form:${form.localId}`
    const own = filesOf.get(key) ?? []
    const drafts = editorsOf.get(key) ?? []
    const unsent = own.filter(isUnsentFile)
    // A draft its author asked to drop is not lost work.
    const answers = holdsUndeliveredAnswers(form) && !form.pendingDiscard
    items.push({
      key,
      marker: digest([
        form.locallyEditedAt, form.status, form.submittedAt, form.serverStatus, form.createdByUserId,
        form.createdAt, form.pendingDiscard, filesMarker(own), drafts.map(row => [row.key, row.value])
      ]),
      atRisk: answers || (!form.pendingDiscard && (unsent.length > 0 || drafts.length > 0)) ||
        own.some(file => isUnsentDeletion(file, undefined, form)),
      openOnServer: form.status === 'draft',
      sending: isFormSending(form) || own.some(file => file.syncStatus === 'syncing'),
      report: {
        kind: answers || drafts.length > 0 ? 'FORM' : 'FILE',
        formSubmissionId: numericId(form.serverId),
        title: form.formTitle,
        fileCount: unsent.length,
        ownerUserId: numericId(form.createdByUserId),
        lastActivityAt: asServerTime(latest(form.locallyEditedAt, form.submittedAt,
          ...own.map(file => file.createdAt)) ?? form.updatedAt ?? form.createdAt)
      },
      rows: { formSubmissions: [form.id], ...childrenOf(key) }
    })
  }

  for (const file of looseFiles) {
    items.push({
      key: `file:${file.id}`,
      marker: digest([file.createdAt]),
      atRisk: isUnsentFile(file) || isUnsentDeletion(file,
        file.logSheetLocalId ? sheetsById.get(file.logSheetLocalId) : undefined,
        file.formSubmissionLocalId ? formsById.get(file.formSubmissionLocalId) : undefined),
      openOnServer: false,
      sending: file.syncStatus === 'syncing',
      report: {
        kind: 'FILE',
        logSheetId: numericId(file.logSheetServerId),
        formSubmissionId: numericId(file.formSubmissionId),
        fileCount: isUnsentFile(file) ? 1 : 0,
        ownerUserId: numericId(file.createdByUserId),
        lastActivityAt: asServerTime(file.createdAt)
      },
      rows: { attachments: [file.id] }
    })
  }

  for (const fault of faults) {
    items.push({
      key: `nfc:${fault.id}`,
      marker: digest([fault.createdAt]),
      atRisk: fault.syncStatus !== 'synced',
      openOnServer: false,
      sending: fault.syncStatus === 'syncing',
      report: {
        kind: 'NFC_FAULT',
        logSheetId: numericId(fault.logSheetServerId),
        fileCount: 0,
        ownerUserId: numericId(fault.createdByUserId),
        lastActivityAt: asServerTime(fault.createdAt)
      },
      rows: { nfcFaultReports: [fault.id] }
    })
  }

  for (const row of looseEditors) {
    const savedAt = (row.value as { savedAt?: unknown } | null | undefined)?.savedAt
    items.push({
      key: `editor:${row.key}`,
      marker: digest(row.value),
      atRisk: true,
      openOnServer: false,
      sending: false,
      report: {
        kind: 'EDITOR',
        title: formTitles.get(row.key),
        fileCount: 0,
        ownerUserId: editorOwner(row.key),
        lastActivityAt: asServerTime(typeof savedAt === 'number' ? savedAt : undefined)
      },
      rows: { syncMeta: [row.key] }
    })
  }
  return items
}

function isFormSending(form: LocalFormSubmission): boolean {
  return form.syncStatus === 'syncing' || form.draftSyncStatus === 'syncing'
}

/** Recovery key → title of the form it was being filled on, where this device still has it. */
async function unsavedFormTitles(): Promise<Map<string, string>> {
  const keys = (await db.syncMeta.where('key').startsWith(EDITOR_RECOVERY_PREFIX).primaryKeys()) as string[]
  const wanted = keys.flatMap(key => {
    const parsed = parseEditorRecoveryKey(key)
    return parsed?.kind === 'form' && parsed.mode === 'new' ? [{ key, id: parsed.id }] : []
  })
  const titles = new Map<string, string>()
  if (wanted.length === 0) return titles
  const definitions = await db.formDefinitions.bulkGet(wanted.map(row => row.id))
  definitions.forEach((definition, index) => {
    if (definition) titles.set(wanted[index].key, definition.title)
  })
  return titles
}

/** The signed-in user in `form-editor:[site,owner,…]`. */
function editorOwner(key: string): number | undefined {
  try {
    const parts = JSON.parse(key.slice(EDITOR_RECOVERY_PREFIX.length)) as unknown
    return Array.isArray(parts) ? numericId(String(parts[1])) : undefined
  } catch {
    return undefined
  }
}

// ------------------------------------------------------------------------------------------------
// The ledger
// ------------------------------------------------------------------------------------------------

function isLedgerEntry(value: unknown): value is LedgerEntry {
  const entry = value as LedgerEntry | null
  return !!entry && typeof entry.marker === 'string' && Number.isFinite(entry.seenAt) &&
    (entry.warnedAt === undefined || Number.isFinite(entry.warnedAt))
}

function asLedger(value: unknown): Ledger | null {
  const ledger = value as Ledger | null | undefined
  if (!ledger || !Number.isFinite(ledger.days) || !ledger.items || typeof ledger.items !== 'object') return null
  return ledger
}

/**
 * The entry this item has from now on. A stamp in the future is a clock that ran fast and has since
 * been corrected; it is read as «now», so the correction gives time back instead of taking it.
 */
function nextEntry(item: AgingItem, previous: unknown, now: number): LedgerEntry {
  if (!isLedgerEntry(previous) || previous.marker !== item.marker) return { marker: item.marker, seenAt: now }
  return {
    marker: previous.marker,
    seenAt: Math.min(previous.seenAt, now),
    ...(previous.warnedAt != null && previous.warnedAt <= now ? { warnedAt: previous.warnedAt } : {})
  }
}

// ------------------------------------------------------------------------------------------------
// The pass
// ------------------------------------------------------------------------------------------------

/** What the last pass saw; a tick that cannot change anything then costs one settings read. */
let memo: { version: number; days: number; recheckAt: number } | null = null

export interface CeilingOptions {
  /** App start: a row still marked as being sent was left so by a killed app, and ages too. */
  atStart?: boolean
}

/**
 * One pass. Everything — reading, deciding, deleting, recording what was deleted — is one
 * transaction, so an edit cannot fall between the decision and the deletion.
 *
 * Never throws: failing to delete is safe, and it must not stop the app or a sync pass.
 *
 * @returns `null` when the ceiling is off, unreadable, or nothing could have changed.
 */
export async function applyDataAgeCeiling(options: CeilingOptions = {}): Promise<CeilingResult | null> {
  try {
    const now = serverNow()
    const days = resolveMaxDataAgeDays((await getSettings()).deviceRetention)
    if (days == null) {
      memo = null
      // Switched off: the counts go with it, so switching it on again starts them afresh.
      if (await db.syncMeta.get(DATA_AGE_LEDGER_KEY)) await db.syncMeta.delete(DATA_AGE_LEDGER_KEY)
      publish({ expiring: 0, firstDeletionAt: null, removed: (await waitingReports()).length })
      return null
    }
    const version = localWorkVersion()
    if (!options.atStart && memo && memo.version === version && memo.days === days && now < memo.recheckAt) {
      return null
    }

    const formTitles = await unsavedFormTitles()
    const { result, recheckAt } = await db.transaction('rw',
      [db.logSheets, db.logSheetUserArchives, db.formSubmissions, db.attachments, db.nfcFaultReports, db.syncMeta],
      () => runPass(now, days, formTitles, options.atStart === true))
    // An edit made while the pass ran moves the version past this one, and so does a deletion of
    // its own: either way the next tick looks again.
    memo = { version, days, recheckAt }
    publish(result)
    return result
  } catch (err) {
    console.warn('[data-age] the ceiling could not be applied', err)
    return null
  }
}

/**
 * One read, a decision without a single `await`, one write. An `await` between them that asks the
 * database nothing lets the transaction commit early, and Dexie then refuses the whole pass.
 */
async function runPass(now: number, days: number, formTitles: Map<string, string>, atStart: boolean):
  Promise<{ result: CeilingResult; recheckAt: number }> {
  const stores = await readStores()
  const before = stores.ledger
  const graceUntil = before && days < before.days ? now + SHORTENED_GRACE_MS : before?.graceUntil
  const ledger: Ledger = {
    days,
    ...(graceUntil != null && graceUntil > now ? { graceUntil: Math.min(graceUntil, now + SHORTENED_GRACE_MS) } : {}),
    items: {}
  }
  const contact = Math.min(lastServerTimeSeen() ?? 0, now)
  const removed: DataPurgeItem[] = []
  const doomed = new Map<AgingStore, string[]>()
  let deleted = 0
  let expiring = 0
  let firstDeletionAt: number | null = null
  let recheckAt = now + RECHECK_MS

  for (const item of collectItems(stores, formTitles, now)) {
    const entry = nextEntry(item, before?.items[item.key], now)
    const countedFrom = !item.atRisk && item.openOnServer ? Math.max(entry.seenAt, contact) : entry.seenAt
    let deleteAt = Math.max(countedFrom + days * DAY_MS, ledger.graceUntil ?? 0)
    const warnFrom = deleteAt - WARNING_DAYS * DAY_MS
    if (item.atRisk && now >= warnFrom) {
      entry.warnedAt ??= now
      deleteAt = Math.max(deleteAt, entry.warnedAt + MIN_WARNED_MS)
    } else {
      delete entry.warnedAt
    }

    if (now >= deleteAt && (atStart || !item.sending)) {
      deleted++
      for (const [store, keys] of Object.entries(item.rows)) {
        doomed.set(store as AgingStore, [...(doomed.get(store as AgingStore) ?? []), ...keys])
      }
      if (item.atRisk) removed.push({ ...item.report, clientId: uuidv4(), purgedAt: Math.round(now) })
      continue
    }
    ledger.items[item.key] = entry
    if (item.atRisk && now >= warnFrom) {
      expiring++
      if (firstDeletionAt == null || deleteAt < firstDeletionAt) firstDeletionAt = deleteAt
    }
    const next = item.atRisk && now < warnFrom ? warnFrom : deleteAt
    if (next > now) recheckAt = Math.min(recheckAt, next)
  }

  const waiting = [...stores.waiting, ...removed].slice(-MAX_WAITING_REPORTS)
  const writes: Array<PromiseLike<unknown>> = [...doomed]
    .filter(([, keys]) => keys.length > 0)
    .map(([store, keys]) => db.table(store).bulkDelete(keys))
  if (JSON.stringify(before) !== JSON.stringify(ledger)) {
    writes.push(db.syncMeta.put({ key: DATA_AGE_LEDGER_KEY, value: ledger }))
  }
  if (removed.length > 0) {
    writes.push(db.syncMeta.put({ key: DATA_PURGE_REPORTS_KEY, value: waiting }))
  }
  if (writes.length > 0) await Promise.all(writes)
  return { result: { expiring, firstDeletionAt, removed: waiting.length, deleted }, recheckAt }
}

function publish({ expiring, firstDeletionAt, removed }: DataAgeNotice): void {
  useAppStore.getState().setDataAgeNotice(
    expiring > 0 || removed > 0 ? { expiring, firstDeletionAt, removed } : null
  )
}

// ------------------------------------------------------------------------------------------------
// Telling the panel
// ------------------------------------------------------------------------------------------------

function asReports(value: unknown): DataPurgeItem[] {
  return Array.isArray(value) ? (value as DataPurgeItem[]) : []
}

async function waitingReports(): Promise<DataPurgeItem[]> {
  return asReports((await db.syncMeta.get(DATA_PURGE_REPORTS_KEY))?.value)
}

let reportRetryAt = 0

/**
 * Sends what was removed and forgets a row only once the server has answered for it. Called at the
 * end of a sync pass, so there is a session. A failure (offline, or a server without the endpoint)
 * keeps the rows and waits {@link REPORT_RETRY_MS}, or a refusal would be repeated on every tick.
 *
 * @returns the rows sent.
 */
export async function sendDataPurgeReports(signal?: AbortSignal, deviceNow = Date.now()): Promise<number> {
  if (deviceNow < reportRetryAt && reportRetryAt - deviceNow <= REPORT_RETRY_MS) return 0
  let sent = 0
  try {
    for (;;) {
      const batch = (await waitingReports()).slice(0, REPORT_BATCH)
      if (batch.length === 0) break
      await reportDataPurges({ items: batch, appVersion: APP_VERSION }, signal)
      const told = new Set(batch.map(item => item.clientId))
      const left = await db.transaction('rw', db.syncMeta, async () => {
        const rest = (await waitingReports()).filter(item => !told.has(item.clientId))
        if (rest.length > 0) await db.syncMeta.put({ key: DATA_PURGE_REPORTS_KEY, value: rest })
        else await db.syncMeta.delete(DATA_PURGE_REPORTS_KEY)
        return rest.length
      })
      sent += batch.length
      const notice = useAppStore.getState().dataAgeNotice
      publish({ expiring: notice?.expiring ?? 0, firstDeletionAt: notice?.firstDeletionAt ?? null, removed: left })
    }
  } catch (err) {
    reportRetryAt = deviceNow + REPORT_RETRY_MS
    console.warn('[data-age] the removed work could not be reported', err)
  }
  return sent
}

/** Keeps the ceiling running for as long as the app is open, signed in or not. */
export function startDataAgeCeiling(): () => void {
  const timer = setInterval(() => void applyDataAgeCeiling(), RECHECK_MS)
  return () => clearInterval(timer)
}

/** Test seam: forget what the last pass and the last report saw. */
export function resetDataAgeCeilingMemo(): void {
  memo = null
  reportRetryAt = 0
}
