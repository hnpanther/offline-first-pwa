import { v4 as uuidv4 } from 'uuid'
import { db } from '@/services/storage/db'
import type { LogSheet, LogSheetUserArchive } from '@/types'
import { toIdString } from '@/utils/ids'
import { resolveLocalWorkOwner, sheetHasLocalWork } from '@/utils/logSheetLocalData'
import {
  SYNC_OUTCOME_MESSAGES,
  isSupersededSyncError
} from '@/utils/logSheetStatus'
import { serverNow } from '@/services/clock/serverClock'
import { isRefusalHeldByServer } from '@/services/sync/undelivered'
import { hasEntryFormData } from '@/utils/entryTimestamps'

function archiveId(serverId: string, userId: string): string {
  return `${serverId}:${userId}`
}

/** Route-safe localId for viewing an archived snapshot (not stored in logSheets). */
export function archivedLogSheetViewId(serverId: string, userId: string): string {
  return `archive:${serverId}:${userId}`
}

export function parseArchivedLogSheetViewId(
  localId: string
): { serverId: string; userId: string } | null {
  const match = /^archive:(.+):(.+)$/.exec(localId)
  if (!match) return null
  return { serverId: match[1], userId: match[2] }
}

export async function getArchivedLogSheetByViewId(
  viewId: string
): Promise<LogSheet | null> {
  const parsed = parseArchivedLogSheetViewId(viewId)
  if (!parsed) return null
  const row = await db.logSheetUserArchives.get(
    archiveId(parsed.serverId, parsed.userId)
  )
  return row?.sheet ?? null
}

/** This user's archived copy of one round, if the device holds one. */
export async function getArchivedLogSheet(
  serverId: string,
  userId: string
): Promise<LogSheet | undefined> {
  const row = await db.logSheetUserArchives.get(archiveId(toIdString(serverId), userId))
  return row?.sheet
}

export async function archiveLogSheetForUser(
  sheet: LogSheet,
  userId: string,
  options?: { markRevoked?: boolean }
): Promise<void> {
  if (!sheet.serverId) return
  // Answered round questions count as work. They used not to, and a round answered only at
  // round level was then cleared on reassignment with no archive at all.
  const hasWork = sheet.status === 'submitted' || sheetHasLocalWork(sheet)
  if (!hasWork) return
  const serverId = toIdString(sheet.serverId)
  const snapshot: LogSheet = {
    ...sheet,
    localOwnerUserId: userId,
    ...(options?.markRevoked
      ? { syncStatus: 'failed' as const, syncError: SYNC_OUTCOME_MESSAGES.REASSIGNED }
      : {})
  }
  const id = archiveId(serverId, userId)
  await db.transaction('rw', db.logSheetUserArchives, async () => {
    const earlier = (await db.logSheetUserArchives.get(id))?.sheet
    const row: LogSheetUserArchive = {
      id,
      serverId,
      userId,
      sheet: earlier ? withEarlierWork(earlier, snapshot) : snapshot,
      archivedAt: Date.now()
    }
    await db.logSheetUserArchives.put(row)
  })
}

/**
 * One archive per round and operator, so a second one must carry what only the first holds: the
 * round came back to the operator, who read some more without restoring, and was taken again
 * (issue S-37). Work the server already has stays out.
 */
function withEarlierWork(earlier: LogSheet, latest: LogSheet): LogSheet {
  if (earlier.syncStatus === 'synced' || isRefusalHeldByServer(earlier)) return latest

  const entries = new Map(latest.entries.map(entry => [toIdString(entry.assetId), entry]))
  for (const kept of earlier.entries) {
    if (!hasEntryFormData(kept.formData)) continue
    const now = entries.get(toIdString(kept.assetId))
    // Without this device's mark the later value came from the server: somebody else's reading.
    const readAgain = now != null && (now.locallyEditedAt != null
      || (kept.locallyEditedAt == null && hasEntryFormData(now.formData)))
    if (!readAgain) entries.set(toIdString(kept.assetId), kept)
  }
  const merged = {
    entries: [...entries.values()],
    sheetFormData: { ...earlier.sheetFormData, ...withoutBlanks(latest.sheetFormData) },
    sheetFormLocallyEditedAt: latest.sheetFormLocallyEditedAt ?? earlier.sheetFormLocallyEditedAt
  }
  // A finished round the server has not answered goes on being sent; a later draft would end that.
  // A new action, because the server may hold the first one under the old id without the additions.
  return isArchivedSubmissionPendingServerOutcome(earlier) && latest.status !== 'submitted'
    ? { ...earlier, ...merged, clientActionId: uuidv4() }
    : { ...latest, ...merged }
}

/**
 * The server has just taken this operator's edits of a round, so the copies of those edits in their
 * archive wait for nothing any more (issue S-54). The archive is made when somebody else signs in, from
 * a row that is itself delivered later; it went on counting as unsent work for good.
 *
 * An archived reading is settled by a delivered one of the same asset that is as new or newer: the rule
 * {@link withEarlierWork} uses. The round's own answers are settled when every one of them was delivered.
 */
export async function settleArchivedEdits(serverId: string, userId: string | null, delivered: {
  entryMarkers: ReadonlyMap<string, number | undefined>
  sheetFormMarker?: number
  sheetFormData?: Record<string, unknown>
}): Promise<void> {
  if (!userId) return
  await db.transaction('rw', db.logSheetUserArchives, async () => {
    const row = await db.logSheetUserArchives.get(archiveId(toIdString(serverId), userId))
    if (row?.sheet.status !== 'draft') return
    const { sheet } = row
    const covered = (archived: number | undefined, sent: number | undefined) =>
      archived != null && sent != null && archived <= sent
    const entries = sheet.entries.map(entry =>
      covered(entry.locallyEditedAt, delivered.entryMarkers.get(toIdString(entry.assetId)))
        ? { ...entry, locallyEditedAt: undefined } : entry)
    const sent = withoutBlanks(delivered.sheetFormData)
    const answersSettled = covered(sheet.sheetFormLocallyEditedAt, delivered.sheetFormMarker) &&
      Object.keys(withoutBlanks(sheet.sheetFormData)).every(key => key in sent)
    await db.logSheetUserArchives.put({ ...row, sheet: {
      ...sheet, entries, sheetFormLocallyEditedAt: answersSettled ? undefined : sheet.sheetFormLocallyEditedAt
    } })
  })
}

function withoutBlanks(answers: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(answers ?? {}).filter(([key, value]) => hasEntryFormData({ [key]: value })))
}

/** Archive before clearing another user's local work (shared-tablet safety net). */
export async function archiveLocalWorkBeforeClear(sheet: LogSheet): Promise<void> {
  const owner = resolveLocalWorkOwner(sheet)
  if (!owner) return
  const markRevoked = sheet.status === 'submitted'
  await archiveLogSheetForUser(sheet, owner, { markRevoked })
}

export async function getArchivedLogSheetsForUser(
  userId: string
): Promise<LogSheet[]> {
  const rows = await db.logSheetUserArchives.where('userId').equals(userId).toArray()
  return rows
    .sort((a, b) => b.archivedAt - a.archivedAt)
    .map(r => r.sheet)
}

export async function removeArchivedLogSheet(
  serverId: string,
  userId: string
): Promise<void> {
  await db.logSheetUserArchives.delete(archiveId(toIdString(serverId), userId))
}

/**
 * Whether an archived snapshot still holds a completion the server has never seen,
 * so it must still be pushed (normally to be recorded as a void submission).
 *
 * Archiving happens when another user takes the device/sheet over, which detaches the
 * original operator's completed-but-unsynced work from the live `logSheets` row — the
 * only thing the outbound queue used to look at. Without this, that work silently dies
 * on the device: the server never learns it happened, so it never records a void.
 *
 * `syncedAt` is the resolution marker: it is set as soon as the server responds with any
 * definitive outcome, so a rejected push is not retried forever.
 */
export function isArchivedSubmissionPendingServerOutcome(
  sheet: Pick<
    LogSheet,
    'serverId' | 'status' | 'syncStatus' | 'serverStatus' | 'syncError' | 'syncedAt'
    | 'dueAt' | 'completedAt' | 'submittedAt'
  >,
  _now = serverNow()
): boolean {
  if (!sheet.serverId) return false
  if (sheet.status !== 'submitted') return false
  if (sheet.syncStatus === 'synced') return false
  if (sheet.syncedAt != null) return false
  if (isSupersededSyncError(sheet)) return false
  return true
}

/**
 * This user's archived completions still awaiting a server outcome, shaped for the
 * outbound batch. `localId` is remapped to the archive view id so sync results can be
 * routed back to the archive row instead of the live `logSheets` row — after a takeover
 * both share the same original `localId`, and the live one now belongs to someone else.
 */
export async function getArchivedSubmissionsPendingServerOutcome(
  userId: string,
  now = serverNow()
): Promise<LogSheet[]> {
  return db.transaction('rw', db.logSheetUserArchives, async () => {
    const rows = await db.logSheetUserArchives.where('userId').equals(userId).toArray()
    const pending: LogSheet[] = []
    for (const row of rows) {
      if (!isArchivedSubmissionPendingServerOutcome(row.sheet, now)) continue
      if (!row.sheet.clientActionId) {
        row.sheet.clientActionId = uuidv4()
        await db.logSheetUserArchives.put(row)
      }
      pending.push({ ...row.sheet, localId: archivedLogSheetViewId(toIdString(row.serverId), userId) })
    }
    return pending
  })
}

export async function updateArchivedLogSheetSnapshot(
  serverId: string,
  userId: string,
  updates: Partial<LogSheet>,
  expectedActionId: string | undefined
): Promise<void> {
  const id = archiveId(toIdString(serverId), userId)
  await db.transaction('rw', db.logSheetUserArchives, async () => {
    const row = await db.logSheetUserArchives.get(id)
    if (row?.sheet.status !== 'submitted' || row.sheet.clientActionId !== expectedActionId || row.sheet.syncedAt != null) return
    await db.logSheetUserArchives.put({ ...row, sheet: { ...row.sheet, ...updates } })
  })
}
