import { commitPull, readPullScope, type PullScope } from '@/services/sync/pullScope'
import { isRefusalHeldByServer, nextEditMarker } from '@/services/sync/undelivered'
import { db } from '@/services/storage/db'
import { v4 as uuidv4 } from 'uuid'
import type { LocalAttachment, LogSheet } from '@/types'
import { hasEntryFormData } from '@/utils/entryTimestamps'
import { isInvalidLocalLogSheet, isLogSheetCancelled, isRevokedAssignment } from '@/utils/logSheetStatus'

/**
 * The server came back from a backup (issue S-61).
 *
 * «Delivered» is a fact about one life of the database. After a restore the server may hold none of what
 * this device delivered since the backup, and the next inbox would replace the readings here, the last
 * copy, with its older ones. So when the life changes, everything this device delivered and still has is
 * queued again before anything is merged. The server answers what it never lost with `DUPLICATE`.
 *
 * Form filings are not here: their history feed has its own answer to a restore (`formHistorySync.ts`),
 * where the author decides, and where the files of a filing the server still has go again.
 */
const lifeKey = (site: string | undefined) => `server-life:${site ?? ''}`

/** @returns whether delivered work was queued again. `life` is absent from a server before V91. */
export async function noteServerLife(life: string | null | undefined, expected?: PullScope): Promise<boolean> {
  if (!life) return false
  const scope = expected ?? await readPullScope()
  const key = lifeKey(scope.site)
  if ((await db.syncMeta.get(key))?.value === life) return false
  return commitPull(scope, async () => {
    const seen = (await db.syncMeta.get(key))?.value
    if (seen === life) return false
    await db.syncMeta.put({ key, value: life })
    if (seen == null) return false
    await queueDeliveredWorkAgain()
    return true
  })
}

async function queueDeliveredWorkAgain(): Promise<void> {
  // A file is asked about by its round, not by whether the round itself goes again: a completion still
  // waiting, or a round whose every reading is being edited, changes nothing here and yet its photographs
  // may be gone from the server (issue S-63).
  const mine = new Set<string>()
  for (const sheet of await db.logSheets.toArray()) {
    if (isOwnWork(sheet)) mine.add(sheet.localId)
    const again = completionAgain(sheet) ?? draftAgain(sheet) ?? clearedAgain(sheet)
    if (again) await db.logSheets.put({ ...again, updatedAt: Date.now() })
  }
  for (const row of await db.logSheetUserArchives.toArray()) {
    if (isOwnWork(row.sheet)) mine.add(row.sheet.localId)
    const again = completionAgain(row.sheet) ?? clearedAgain(row.sheet)
    if (again) await db.logSheetUserArchives.put({ ...row, sheet: again })
  }
  await db.attachments.where('syncStatus').equals('synced')
    .filter(file => file.logSheetLocalId != null && mine.has(file.logSheetLocalId) && canBeSentAgain(file))
    .modify((file, ref) => { ref.value = fileAgain(file) })
  await db.nfcFaultReports.where('syncStatus').equals('synced')
    .modify({ syncStatus: 'pending', syncedAt: undefined, syncError: undefined })
  // A list's revision went back with the database; asked from the old position, the server would leave
  // out what is changed until it passes that position again. The items stay until the new ones arrive, and
  // what the new ones do not name goes with the last page (issue S-65).
  await db.lookupLists.toCollection().modify({ revision: -1, cursorSince: 0, cursorAfterId: 0, fullPass: uuidv4() })
}

/** A round whose files this device answers for: an open one it holds, or one it completed itself. */
function isOwnWork(sheet: LogSheet): boolean {
  if (isRevokedAssignment(sheet) || isLogSheetCancelled(sheet) || isInvalidLocalLogSheet(sheet)) return false
  if (sheet.status === 'draft') return sheet.serverId != null
  return sheet.status === 'submitted' && sheet.clientActionId != null &&
    (sheet.syncStatus !== 'synced' || sheet.deliveredActionId === sheet.clientActionId)
}

/**
 * The round's own answers, with a delivered clear said out loud. The server keeps «no answers» as nothing at
 * all, so the next inbox leaves no map here; sent like that it means «not carried», and an older answer the
 * restored server has again would stand (issue S-64).
 */
function answersToSend(sheet: LogSheet): Record<string, unknown> | undefined {
  if (hasEntryFormData(sheet.sheetFormData ?? {})) return sheet.sheetFormData
  return sheet.sheetFormDeliveredAt != null ? {} : sheet.sheetFormData
}

/** A completion that still waits goes as it is, except for a clear it would otherwise not mention. */
function clearedAgain(sheet: LogSheet): LogSheet | null {
  if (sheet.status !== 'submitted' || sheet.syncStatus === 'synced' || sheet.sheetFormData != null) return null
  const answers = answersToSend(sheet)
  return answers == null ? null : { ...sheet, sheetFormData: answers }
}

/** A completion the server took or kept goes again under the same key. Null: nothing of this device's. */
function completionAgain(sheet: LogSheet): LogSheet | null {
  if (sheet.status !== 'submitted' || !sheet.clientActionId) return null
  const delivered = sheet.syncStatus === 'synced' && sheet.deliveredActionId === sheet.clientActionId
  const kept = sheet.syncStatus === 'failed' && isRefusalHeldByServer(sheet)
  if (!delivered && !kept) return null
  return {
    ...sheet, sheetFormData: answersToSend(sheet), syncStatus: 'pending', redeliveryOf: sheet.clientActionId, syncedAt: undefined, syncError: undefined,
    lastSubmitOutcome: undefined, serverKeptAt: undefined, serverKeepRefusedAt: undefined, deliveryRetry: undefined
  }
}

/**
 * The readings of an open round, marked as this device's again. `restoredMarker` tells these marks from an
 * edit: the merge gives way where the server turns out to hold the same reading or a newer one.
 */
function draftAgain(sheet: LogSheet): LogSheet | null {
  if (sheet.status !== 'draft' || !sheet.serverId || isRevokedAssignment(sheet) || isLogSheetCancelled(sheet) ||
      isInvalidLocalLogSheet(sheet)) return null
  const unmarked = (marker: number | undefined) => marker == null || marker === sheet.restoredMarker
  const restoredMarker = nextEditMarker(sheet)
  const entries = sheet.entries.map(entry =>
    unmarked(entry.locallyEditedAt) && (entry.updatedAt != null || hasEntryFormData(entry.formData))
      ? { ...entry, locallyEditedAt: restoredMarker } : entry)
  const sheetFormData = answersToSend(sheet)
  const answers = unmarked(sheet.sheetFormLocallyEditedAt) && sheetFormData != null &&
    (hasEntryFormData(sheetFormData) || sheet.sheetFormDeliveredAt != null)
  const lateAgain = sheet.lateProgressSentMarker != null
  if (!answers && !lateAgain && entries.every((entry, i) => entry === sheet.entries[i])) return null
  return {
    ...sheet, entries, restoredMarker, progressSyncStatus: 'pending', progressError: undefined,
    ...(answers ? { sheetFormData, sheetFormLocallyEditedAt: restoredMarker } : {}),
    lateProgressSentMarker: undefined, lateProgressKeptMarker: undefined, lateProgressKeptAt: undefined
  }
}

/** Whether a delivered file can go up again: its bytes are still here and nobody removed it. */
export function canBeSentAgain(file: LocalAttachment): boolean {
  return file.syncStatus === 'synced' && file.blob != null && !file.pendingDelete
}

/** The delivered files of filings a restored server still has (issue S-63). Runs in the caller's transaction. */
export async function queueFormFilesAgain(localIds: string[]): Promise<void> {
  if (localIds.length === 0) return
  await db.attachments.where('formSubmissionLocalId').anyOf(localIds).filter(canBeSentAgain)
    .modify((file, ref) => { ref.value = fileAgain(file) })
}

/** The same file under the same id; the server answers one it holds without storing it twice. */
export function fileAgain(file: LocalAttachment): LocalAttachment {
  return {
    ...file, syncStatus: 'pending', syncError: undefined, permanentFailure: undefined, failedStatus: undefined,
    failedUploads: undefined, uploadedAt: undefined
  }
}
