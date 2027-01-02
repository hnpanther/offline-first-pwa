import {
  pushLogSheetProgressBatch,
  type LogSheetProgressItem,
  type LogSheetProgressResult
} from '@/services/api'
import { payloadBytes, submitInChunks } from '@/services/sync/submitChunks'
import { getLogSheetsByStatus, updateLogSheetFrom } from '@/services/storage'
import { noteReadingsDelivered } from '@/services/sync/deliveryOrder'
import { settleArchivedEdits } from '@/services/storage/logSheetArchive'
import { getSessionUserId } from '@/services/auth/sessionContext'
import {
  isInvalidLocalLogSheet,
  isLogSheetCancelled,
  isLogSheetExpired,
  isRevokedAssignment
} from '@/utils/logSheetStatus'
import { isLateProgressDue } from '@/services/sync/undelivered'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'
import { ENTRY_SOURCE_BY_FILLED_VIA } from '@/services/sync/logSheetSync'
import { roundNumber, toIdString } from '@/utils/ids'
import type { LogSheet, LogSheetEntryData } from '@/types'

/**
 * Reporting how far a round has got, while it is still being walked.
 *
 * **Why this exists.** The device pushed completions and nothing else, so a round was invisible
 * to the server for its whole duration: an operator could fill twenty assets in the first hour,
 * be online throughout, and a supervisor looking at the sheet saw no data at all. If the sheet
 * then changed hands the next operator started from an empty form and re-walked ground already
 * covered.
 *
 * **It is a separate queue from the submit batch, and that is the design.**
 *
 * - *Different meaning.* A submit delivers work the operator has finished and must never be lost.
 *   A progress push is a live report about work in progress; if it fails, nothing is lost —
 *   the readings are still on the device and still deliverable.
 * - *Different failure handling.* Nothing here may write `status`, `syncStatus` or `syncError`.
 *   Those belong to the submit path, and a refused progress push writing them is how real,
 *   undelivered work would end up marked failed.
 * - *Different payload.* A submit resends every asset, so the delivered round is self-contained.
 *   A progress push sends **only what changed**, so its cost is proportional to work actually
 *   done rather than to the size of the sheet times the tick rate.
 * - *Not in the pending badge.* The badge means "work not yet on the server". A round being
 *   walked always has some, so counting it would show a number that reads as broken sync for the
 *   entire shift.
 */

export interface ProgressSyncResult {
  /** Sheets the server accepted a report for. */
  pushed: number
  /** Sheets the server refused — none of which costs the operator anything. */
  refused: number
}

/**
 * Whether this operator may report progress for this row.
 *
 * Mirrors `isLogSheetOutboundOwnedByUser`, with `status` inverted: that queue wants delivered
 * work, this one wants work still open. Everything else is the same, and for the same reason —
 * **a tablet is shared and its rows outlive a sign-out.** Pushing a colleague's draft under the
 * signed-in operator's token earns the same 403 that once cost a round's photographs, and it
 * would publish one person's readings under another person's name.
 *
 * Unprovable ownership is a refusal: no owner means no push.
 */
export function isLogSheetProgressOwnedByUser(
  sheet: Pick<
    LogSheet,
    'status' | 'syncStatus' | 'serverStatus' | 'syncError' | 'serverId' | 'assigneeUserId' | 'localOwnerUserId'
  > &
    Partial<Pick<LogSheet, 'entries' | 'sheetFormLocallyEditedAt' | 'lateProgressSentMarker'>>,
  userId: string | null
): boolean {
  if (!userId) return false
  // A submitted row is the submit queue's business, right through to its outcome.
  if (sheet.status !== 'draft') return false
  if (!sheet.serverId) return false

  const owner = resolveLocalWorkOwner(sheet)
  if (!owner || owner !== userId) return false
  if (sheet.assigneeUserId && sheet.assigneeUserId !== userId) return false

  // Rows the server would refuse on every pass forever. `isRevokedAssignment` covers a sheet
  // that left this operator's inbox; the two status checks cover the ones the server has already
  // closed. Pushing any of them is a request that can only ever fail.
  if (isInvalidLocalLogSheet(sheet)) return false
  if (isRevokedAssignment(sheet)) return false
  if (isLogSheetCancelled(sheet)) return false
  // A passed deadline no longer ends the reporting (issue P-01). It used to — "a progress report
  // is about a round still being walked" — and an operator who walked thirty of forty assets with
  // no signal and reconnected after the deadline then had no route left: no progress, no
  // completion (the round is unfinished), and the readings existed only here. The server now
  // KEEPS such a push for the supervisor without applying it (backend V25, B-02).
  //
  // Sent once per state of the edits, expired or not: once the server has answered a late push
  // (`lateProgressSentMarker`), the row waits for a newer edit — or for the round to be reopened,
  // which clears the stamp (`mergeInboxIntoLocalSheets`) so the same readings then arrive as
  // ordinary progress and are applied. Without this a tablet whose clock runs behind the
  // server's would re-send the same kept readings every 30 seconds.
  if (sheet.lateProgressSentMarker != null && !isLateProgressDue({
    entries: sheet.entries ?? [],
    sheetFormLocallyEditedAt: sheet.sheetFormLocallyEditedAt,
    lateProgressSentMarker: sheet.lateProgressSentMarker
  })) return false

  return true
}

/**
 * The entries this device has an opinion about and the server has not been told of.
 *
 * `locallyEditedAt` is the only marker that means "somebody edited this **on this device**" —
 * no question about `formData` can answer it, because after any sync the device is holding the
 * server's own values (see `mapServerEntryToLocal`). Since an accepted push clears the marker,
 * "has a marker" is exactly "changed since the last accepted push".
 *
 * A cleared answer is dirty too: emptying a field stamps the marker, so a deliberate clear is
 * reported like any other edit and the server's `wouldBlankUnseenAnswer` decides whether to
 * honour it.
 */
export function dirtyEntriesForProgress(sheet: Pick<LogSheet, 'entries'>): LogSheetEntryData[] {
  return (sheet.entries ?? []).filter(e => e.locallyEditedAt != null)
}

/**
 * Whether this device also owes the server the round's own answers.
 *
 * Read beside `dirtyEntriesForProgress`, never instead of it: a round can be walked and
 * reported with **no asset touched at all** — the operator answers «آیا همه لوله‌ها بازدید
 * شد؟» first — and a predicate that only counted entries would have left that answer on the
 * device with nothing to say it was never delivered.
 */
export function hasDirtySheetForm(
  sheet: Pick<LogSheet, 'sheetFormLocallyEditedAt'>
): boolean {
  return sheet.sheetFormLocallyEditedAt != null
}

/** Sheets with something to report, for this operator, right now. */
export async function getLogSheetsPendingProgress(userId?: string | null): Promise<LogSheet[]> {
  const resolved = userId === undefined ? await getSessionUserId() : userId
  if (!resolved) return []
  // Only drafts can report progress (`isLogSheetProgressOwnedByUser`), so only drafts are read
  // — through the status index, on every tick (issue P-08).
  const drafts = await getLogSheetsByStatus('draft')
  return drafts.filter(
    sheet =>
      isLogSheetProgressOwnedByUser(sheet, resolved) &&
      (dirtyEntriesForProgress(sheet).length > 0 || hasDirtySheetForm(sheet))
  )
}

function toProgressItem(sheet: LogSheet, entries: LogSheetEntryData[]): LogSheetProgressItem {
  return {
    serverId: roundNumber(sheet.serverId),
    ...(sheet.roundKey ? { roundKey: sheet.roundKey } : {}),
    localId: sheet.localId,
    operatorName: sheet.operatorName,
    entries: entries.map(e => ({
      assetId: Number(e.assetId),
      assetName: e.assetName,
      subFunctionCode: e.subFunctionCode,
      subFunctionTag: e.subFunctionTag,
      nfcTagId: e.nfcTagId,
      nfcSerial: e.nfcSerial,
      classId: Number(e.classId),
      formData: e.formData,
      ...(e.createdAt != null ? { createdAt: e.createdAt } : {}),
      ...(e.updatedAt != null ? { updatedAt: e.updatedAt } : {}),
      // Same pair as the submit payload, and for the same reason — see
      // `ENTRY_SOURCE_BY_FILLED_VIA`. A progress push records readings too, so a round reported
      // live and one submitted at the end must describe their channel identically.
      ...(e.filledVia != null
        ? {
            manualEntry: e.filledVia === 'manual',
            entrySource: ENTRY_SOURCE_BY_FILLED_VIA[e.filledVia]
          }
        : {})
    })),
    // Whole, not a delta: one small map per sheet. Sent only when this device has an opinion
    // about it, so a push that carries nothing of its own cannot overwrite what the panel
    // stored while the operator was offline.
    ...(sheet.sheetFormLocallyEditedAt != null && sheet.sheetFormData != null
      ? { sheetFormData: sheet.sheetFormData }
      : {})
  }
}

/**
 * Forgets this device's opinion about the entries the server has just accepted — and only those.
 *
 * **The conditional part is load-bearing, and getting it wrong fails in both directions.**
 * Clearing every marker would lose an edit the operator made between building the payload and
 * the response arriving: the row would then take the server's older value on the next merge.
 * Clearing none would make the device win those entries on every future merge, so a supervisor's
 * correction in the browser could never reach the tablet — log sheet 85's failure by a third
 * route.
 *
 * So the marker is compared against the snapshot taken when the payload was built. Unchanged
 * means the push covered it; changed means the operator has touched it since and it stays dirty
 * for the next pass.
 */
function clearMarkersForAcceptedEntries(
  entries: LogSheetEntryData[],
  pushedMarkers: Map<string, number | undefined>
): LogSheetEntryData[] {
  return entries.map(entry => {
    const assetId = toIdString(entry.assetId)
    if (!pushedMarkers.has(assetId)) return entry
    if (entry.locallyEditedAt !== pushedMarkers.get(assetId)) return entry
    if (entry.locallyEditedAt == null) return entry
    return { ...entry, locallyEditedAt: undefined }
  })
}

/**
 * Applies one sheet's outcome.
 *
 * Note what is **not** written on any branch: `status`, `syncStatus` and `syncError`. A refused
 * progress push is not a refused submission — the operator's work is untouched and still
 * deliverable — and the ordinary inbox merge is what learns that the round was reassigned or
 * cancelled, from the inbox itself.
 */
async function applyProgressOutcome(
  sheet: LogSheet,
  result: LogSheetProgressResult,
  pushedMarkers: Map<string, number | undefined>,
  pushedSheetFormMarker?: number
): Promise<'pushed' | 'refused'> {
  // Nothing was judged, so nothing is recorded: stamped as answered, the readings of an expired
  // round would never be sent again (issue S-38).
  if (result.outcome === 'RETRY_LATER') return 'refused'

  const accepted = result.outcome === 'SAVED' || result.outcome === 'NO_CHANGE'

  // The deadline had passed (issue P-01). Not applied either way; `kept` says whether the server
  // now holds these readings for the supervisor (backend V25) or refused them outright (an older
  // server). Recorded against the newest marker this push covered, so the row is not sent again
  // until something newer is edited — and the markers themselves are LEFT IN PLACE: kept is not
  // applied, and only the markers make this device's values win the merge if the supervisor
  // extends the deadline and the server's (older) values come back in the bundle.
  if (result.outcome === 'EXPIRED') {
    let covered: number | undefined = pushedSheetFormMarker
    for (const marker of pushedMarkers.values()) {
      if (marker != null && (covered == null || marker > covered)) covered = marker
    }
    const kept = result.kept === true
    await updateLogSheetFrom(sheet.localId, current => {
      if (current.status !== 'draft' || resolveLocalWorkOwner(current) !== resolveLocalWorkOwner(sheet)) return {}
      const newer = current.entries.some(e => e.locallyEditedAt != null && e.locallyEditedAt !== pushedMarkers.get(toIdString(e.assetId)))
        || (current.sheetFormLocallyEditedAt != null && current.sheetFormLocallyEditedAt !== pushedSheetFormMarker)
      return {
      ...(covered != null ? { lateProgressSentMarker: covered } : {}),
      ...(kept && covered != null
        ? { lateProgressKeptMarker: covered, lateProgressKeptAt: result.savedAt ?? Date.now() }
        : {}),
      progressSyncStatus: newer ? 'pending' : kept ? 'synced' : 'failed',
      progressError: newer ? undefined : result.error ?? undefined
      }
    })
    return kept ? 'pushed' : 'refused'
  }

  if (!accepted) {
    // An expired draft is pushed once per state of its markers (P-01) — and that has to hold
    // whatever the refusal was, not only EXPIRED. A round handed to somebody else, cancelled or
    // completed by another operator before this device's first late push is answered SUPERSEDED
    // or CANCELLED; without this stamp the row would be re-sent every 30 seconds for ever. An open
    // round keeps the long-standing behaviour: refused pushes retry until the inbox says why.
    let covered: number | undefined
    if (isLogSheetExpired(sheet)) {
      covered = pushedSheetFormMarker
      for (const marker of pushedMarkers.values()) {
        if (marker != null && (covered == null || marker > covered)) covered = marker
      }
    }
    await updateLogSheetFrom(sheet.localId, current => {
      if (current.status !== 'draft' || resolveLocalWorkOwner(current) !== resolveLocalWorkOwner(sheet)) return {}
      const newer = current.entries.some(e => e.locallyEditedAt != null && e.locallyEditedAt !== pushedMarkers.get(toIdString(e.assetId)))
        || (current.sheetFormLocallyEditedAt != null && current.sheetFormLocallyEditedAt !== pushedSheetFormMarker)
      return {
      ...(covered != null ? { lateProgressSentMarker: covered } : {}),
      progressSyncStatus: newer ? 'pending' : 'failed',
      progressError: newer ? undefined : result.error ?? undefined
      }
    })
    return 'refused'
  }

  noteReadingsDelivered(sheet.serverId!, pushedMarkers.keys())
  await updateLogSheetFrom(sheet.localId, current => {
    if (current.status !== 'draft' || resolveLocalWorkOwner(current) !== resolveLocalWorkOwner(sheet)) return {}
    const entries = clearMarkersForAcceptedEntries(current.entries, pushedMarkers)
    const sheetMarker = current.sheetFormLocallyEditedAt === pushedSheetFormMarker
      ? undefined : current.sheetFormLocallyEditedAt
    return {
      entries, sheetFormLocallyEditedAt: sheetMarker,
      ...(pushedSheetFormMarker != null && result.savedAt != null
        ? { sheetFormDeliveredAt: Math.max(current.sheetFormDeliveredAt ?? 0, result.savedAt) } : {}),
      progressSyncStatus: sheetMarker != null || entries.some(entry => entry.locallyEditedAt != null) ? 'pending' : 'synced',
      progressSyncedAt: result.savedAt ?? Date.now(),
      progressError: undefined
    }
  })
  await settleArchivedEdits(sheet.serverId!, resolveLocalWorkOwner(sheet), {
    entryMarkers: pushedMarkers, sheetFormMarker: pushedSheetFormMarker, sheetFormData: sheet.sheetFormData
  })
  return 'pushed'
}

/**
 * One pass of the progress queue.
 *
 * Isolated from the submit batch by its caller: a progress report that will not go through must
 * never fail the delivery of finished work, and vice versa.
 */
export async function pushPendingLogSheetProgress(
  signal?: AbortSignal
): Promise<ProgressSyncResult> {
  const userId = await getSessionUserId()
  const sheets = await getLogSheetsPendingProgress(userId)
  if (sheets.length === 0) return { pushed: 0, refused: 0 }

  const items: Array<{ localId: string; payload: LogSheetProgressItem }> = []
  const bySheet = new Map<
    string,
    { sheet: LogSheet; markers: Map<string, number | undefined>; sheetFormMarker?: number }
  >()

  for (const sheet of sheets) {
    const dirty = dirtyEntriesForProgress(sheet)
    // Not `dirty.length === 0`: a round answered only at sheet level has nothing in `dirty` and
    // is still work the supervisor should see.
    if (dirty.length === 0 && !hasDirtySheetForm(sheet)) continue
    const markers = new Map<string, number | undefined>(
      dirty.map(e => [toIdString(e.assetId), e.locallyEditedAt])
    )
    bySheet.set(sheet.localId, {
      sheet,
      markers,
      // Captured before the request, like the entry markers beside it: the operator may answer
      // again while it is in flight, and that answer must survive the acceptance.
      sheetFormMarker: sheet.sheetFormLocallyEditedAt
    })
    items.push({ localId: sheet.localId, payload: toProgressItem(sheet, dirty) })
  }
  if (items.length === 0) return { pushed: 0, refused: 0 }

  let pushed = 0
  let refused = 0
  // In pieces, like the submit queue (issue S-48): one request holding every open round was refused
  // whole once it passed the server's item or body limit, and no round's progress went out again.
  const { transientError, refusedError } = await submitInChunks(items, {
    send: chunk => pushLogSheetProgressBatch(chunk.map(item => item.payload), signal),
    sizeOf: item => payloadBytes(item.payload),
    onResults: async results => {
      for (const result of results) {
        const tracked = bySheet.get(result.localId)
        if (!tracked) continue
        const outcome = await applyProgressOutcome(
          tracked.sheet, result, tracked.markers, tracked.sheetFormMarker)
        if (outcome === 'pushed') pushed++
        else refused++
      }
    },
    // The readings stay marked as unsent; the final submit says so to the operator if it is refused too.
    onOversized: async item => {
      refused++
      console.warn('Progress of one round is too large for a request', item.localId)
    }
  })
  if (transientError ?? refusedError) console.warn('Log sheet progress pass incomplete', transientError ?? refusedError)
  return { pushed, refused }
}
