import { db, DEFAULT_SETTINGS } from './db'
import { deviceServerUrl } from '@/services/settings/deliveryServerUrl'
import type {
  AssetClass,
  AssetEntry,
  AppSettings,
  Location,
  PlantSystem,
  MainFunction,
  LogSheetTemplate,
  LogSheet
} from '@/types'
import { clearLocalEditMarkers } from '@/utils/logSheetLocalData'
import { latestEditMarker } from '@/services/sync/undelivered'

// ---------------------------------------------------------------------------
// Asset Classes (was Asset Types)
// ---------------------------------------------------------------------------

export async function getAssetClass(id: string): Promise<AssetClass | undefined> {
  return db.assetClasses.get(id)
}

// ---------------------------------------------------------------------------
// Asset Entries (NFC tag → asset class mapping)
// ---------------------------------------------------------------------------

export async function getAllAssetEntries(): Promise<AssetEntry[]> {
  const entries = await db.assetEntries.toArray()
  return entries.sort((a, b) => a.createdAt - b.createdAt)
}

/**
 * The assets named, read by key (issue R-21). A round names a few dozen assets; the store holds
 * every asset any bundle ever brought, so reading it whole to look up a round's was the cost.
 * Ids with no stored asset are simply absent from the result.
 */
export async function getAssetEntriesByIds(ids: Iterable<string>): Promise<AssetEntry[]> {
  const unique = [...new Set([...ids].filter(id => id != null && id !== ''))]
  if (unique.length === 0) return []
  const found = await db.assetEntries.bulkGet(unique)
  return found.filter((asset): asset is AssetEntry => asset != null)
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * The device's settings: the stored row over the defaults — except the server address, which is
 * decided here on every read.
 *
 * A browser's production bundle always talks to the origin it was loaded from, whatever the row
 * or the build says; the packaged app uses the stored address, seeded from `VITE_SERVER_URL`.
 * Deciding it at read time, not once at module scope, is what makes that hold for every request:
 * the API client calls this before each one, so sync, uploads and downloads all follow it. The
 * reasoning is in services/settings/deliveryServerUrl.ts.
 */
export async function getSettings(): Promise<AppSettings> {
  const row = await db.settings.get('app')
  if (!row) return { ...DEFAULT_SETTINGS, serverUrl: deviceServerUrl() }
  const { key: _key, ...settings } = row
  const merged = { ...DEFAULT_SETTINGS, ...settings } as AppSettings
  return { ...merged, serverUrl: deviceServerUrl(settings.serverUrl) }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await db.settings.put({ key: 'app', ...settings })
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export async function getLocation(id: string): Promise<Location | undefined> {
  return db.locations.get(id)
}

// ---------------------------------------------------------------------------
// Plant Systems
// ---------------------------------------------------------------------------

export async function getPlantSystem(id: string): Promise<PlantSystem | undefined> {
  return db.plantSystems.get(id)
}

// ---------------------------------------------------------------------------
// Main Functions
// ---------------------------------------------------------------------------

export async function getMainFunction(id: string): Promise<MainFunction | undefined> {
  return db.mainFunctions.get(id)
}

// ---------------------------------------------------------------------------
// Sub Functions
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Assets in Scope (for LogSheet)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Log Sheet Templates
// ---------------------------------------------------------------------------

export async function getLogSheetTemplate(id: string): Promise<LogSheetTemplate | undefined> {
  return db.logSheetTemplates.get(id)
}

// ---------------------------------------------------------------------------
// Log Sheets
// ---------------------------------------------------------------------------

export async function saveLogSheet(
  data: Omit<LogSheet, 'id' | 'syncStatus' | 'createdAt' | 'updatedAt'> &
    Partial<Pick<LogSheet, 'createdAt' | 'updatedAt' | 'syncStatus'>>
): Promise<LogSheet> {
  const now = Date.now()
  const logSheet: LogSheet = {
    ...data,
    id: data.localId,
    entries: data.entries ?? [],
    syncStatus: data.syncStatus ?? 'pending',
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now
  }
  await db.logSheets.put(logSheet)
  return logSheet
}

export async function updateLogSheet(
  localId: string,
  updates: Partial<LogSheet>
): Promise<void> {
  const existing = await db.logSheets.where('localId').equals(localId).first()
  if (!existing?.id) throw new Error(`LogSheet not found: ${localId}`)

  // Clearing `syncError` needs a whole-row `put`, because Dexie's `update` cannot remove a
  // property — assigning `undefined` leaves the key in place with an undefined value, which the
  // status helpers then read as "there is still an error".
  //
  // A `put` rebuilt from a row read earlier is a read-modify-write, and this row is written from
  // two directions: the fill page saving an entry, and a sync tick clearing a stale error on the
  // same sheet. Outside a transaction, a save landing between the read and the put is silently
  // discarded — a reading the operator watched being saved, gone, with nothing to show for it.
  //
  // So the read and the write happen in one `rw` transaction: the row is re-read inside it and
  // the put is built from that, which is the only version guaranteed not to have moved. The
  // ordinary path below needs none of this — `update` is a field-level patch that IndexedDB
  // applies atomically, so two writers touching different fields both survive.
  if ('syncError' in updates && updates.syncError === undefined) {
    await db.transaction('rw', db.logSheets, async () => {
      const current = await db.logSheets.get(existing.id!)
      if (!current) throw new Error(`LogSheet not found: ${localId}`)
      const next: LogSheet = { ...current, ...updates, updatedAt: Date.now() }
      delete next.syncError
      await db.logSheets.put(next)
    })
    return
  }

  await db.logSheets.update(existing.id, { ...updates, updatedAt: Date.now() })
}

/**
 * Patches a sheet with changes computed from the row **as it is inside the write's transaction**.
 *
 * For a writer that decides what to write from what the row holds — the bundle merge deciding
 * whose answers stand — while another writer can change the row in between: the fill page
 * saving an asset or the round's questions. Reading the row earlier and patching later is the
 * lost update `updateLogSheet`'s `put` branch documents; here the read, the decision and the
 * patch are one `rw` transaction, so a save is either seen by the decision or untouched by it.
 *
 * `build` must be synchronous: an IndexedDB transaction commits as soon as nothing is pending
 * on it, so awaiting anything else inside would end it early.
 */
export async function updateLogSheetFrom(
  localId: string,
  build: (current: LogSheet) => Partial<LogSheet>
): Promise<void> {
  await db.transaction('rw', db.logSheets, async () => {
    const current = await db.logSheets.where('localId').equals(localId).first()
    if (!current?.id) throw new Error(`LogSheet not found: ${localId}`)
    await db.logSheets.update(current.id, { ...build(current), updatedAt: Date.now() })
  })
}

/** Move a locally submitted sheet back to draft (clears outbound queue metadata). */
export async function revertLogSheetToDraft(localId: string): Promise<void> {
  await resetLogSheetToOpenDraft(localId)
}

/** Reset stale local completion when server still shows the sheet as open. */
export async function resetLogSheetToOpenDraft(
  localId: string,
  options?: { clearEntryFormData?: boolean }
): Promise<void> {
  await db.transaction('rw', db.logSheets, async () => {
    const existing = await db.logSheets.where('localId').equals(localId).first()
    if (!existing?.id) throw new Error(`LogSheet not found: ${localId}`)
    await db.logSheets.put(asOpenDraft(existing, options?.clearEntryFormData === true))
  })
}

function asOpenDraft(existing: LogSheet, clearEntryFormData: boolean): LogSheet {
  // A completion the server never applied is still this tablet's own work (issue S-36).
  const undelivered = !clearEntryFormData && existing.syncStatus !== 'synced'
  const next: LogSheet = {
    ...existing,
    status: 'draft',
    syncStatus: 'pending',
    updatedAt: Date.now(),
    // The markers of a DELIVERED completion go: left standing, they would win every entry against
    // the server for the rest of the sheet's life and hide what a supervisor changed while it was
    // reopened. The work they described has reached the server, and the next save re-stamps.
    //
    // The markers of an undelivered one stay (issue S-36): the server has the round empty or older,
    // and without them its next bundle replaced every reading of the round.
    entries: clearEntryFormData
      ? existing.entries.map(e => ({
          ...e,
          formData: {},
          createdAt: undefined,
          updatedAt: undefined,
          filledVia: undefined,
          locallyEditedAt: undefined
        }))
      : undelivered ? existing.entries : clearLocalEditMarkers(existing.entries)
  }
  delete next.submittedAt
  delete next.evidenceOnly
  delete next.completedAt
  // Dropping the idempotency key is what makes a corrected resubmission a NEW action rather
  // than a replay. The earlier attempt's id may already be recorded server-side as used, and
  // resending it would let the server's replay guard answer "already processed" — reporting
  // success while never storing the corrected values. The submit path mints a fresh one.
  delete next.clientActionId
  // The rejection is history the moment the sheet is editable again; leaving either of these
  // would keep a failure banner up while the operator fixes the very thing it names.
  delete next.syncError
  delete next.lastSubmitOutcome
  // What the server kept was the attempt before the correction, never the corrected round.
  delete next.serverKeptAt
  delete next.serverKeepRefusedAt
  // Whatever was said about the round belonged to the state it just left; the next bundle brings
  // back what the server still holds.
  delete next.unfinishedReason
  delete next.excuseRequest
  delete next.excuse
  delete next.syncedAt
  // The progress queue starts over. With nothing marked there is nothing to report, and a stale
  // «آخرین ارسال پیشرفت» would claim the server had seen work it has not; with undelivered
  // readings on the row they are due, so that the server holds them before the round is finished
  // again.
  delete next.progressSyncStatus
  delete next.progressSyncedAt
  delete next.progressError
  if (undelivered && latestEditMarker(next) != null) next.progressSyncStatus = 'pending'
  return next
}

export async function getAllLogSheets(): Promise<LogSheet[]> {
  const items = await db.logSheets.toArray()
  return items.sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * Rounds in one local state, read through the `status` index rather than the whole table.
 *
 * For the readers that run on every sync tick (issue P-08): the submit queue wants only
 * `submitted` rows and the progress lane only `draft` ones, and on a tablet that has been
 * collecting for a week deserialising every round — each with up to 300 entries — five times
 * every thirty seconds is what makes the form feel slow.
 */
export async function getLogSheetsByStatus(status: LogSheet['status']): Promise<LogSheet[]> {
  const items = await db.logSheets.where('status').equals(status).toArray()
  return items.sort((a, b) => b.createdAt - a.createdAt)
}

export async function getLogSheet(localId: string): Promise<LogSheet | undefined> {
  return db.logSheets.where('localId').equals(localId).first()
}

export async function getLogSheetByServerId(serverId: string): Promise<LogSheet | undefined> {
  return db.logSheets.where('serverId').equals(serverId).first()
}

