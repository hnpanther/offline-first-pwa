import { commitPull, readPullScope, type PullScope } from '@/services/sync/pullScope'
import { isRefusalHeldByServer, nextEditMarker } from '@/services/sync/undelivered'
import { db } from '@/services/storage/db'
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
 * where the author decides.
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
  const queued = new Set<string>()
  for (const sheet of await db.logSheets.toArray()) {
    const again = completionAgain(sheet) ?? draftAgain(sheet)
    if (!again) continue
    queued.add(sheet.localId)
    await db.logSheets.put({ ...again, updatedAt: Date.now() })
  }
  for (const row of await db.logSheetUserArchives.toArray()) {
    const again = completionAgain(row.sheet)
    if (!again) continue
    queued.add(row.sheet.localId)
    await db.logSheetUserArchives.put({ ...row, sheet: again })
  }
  for (const file of await db.attachments.where('syncStatus').equals('synced').toArray()) {
    if (file.logSheetLocalId && queued.has(file.logSheetLocalId) && canBeSentAgain(file)) {
      await db.attachments.put(fileAgain(file))
    }
  }
  await db.nfcFaultReports.where('syncStatus').equals('synced')
    .modify({ syncStatus: 'pending', syncedAt: undefined, syncError: undefined })
  // A list's revision went back with the database; asked from the old position, the server would leave
  // out what is changed until it passes that position again. The items stay until the new ones arrive.
  await db.lookupLists.toCollection().modify({ revision: -1, cursorSince: 0, cursorAfterId: 0 })
}

/** A completion the server took or kept goes again under the same key. Null: nothing of this device's. */
function completionAgain(sheet: LogSheet): LogSheet | null {
  if (sheet.status !== 'submitted' || !sheet.clientActionId) return null
  const delivered = sheet.syncStatus === 'synced' && sheet.deliveredActionId === sheet.clientActionId
  const kept = sheet.syncStatus === 'failed' && isRefusalHeldByServer(sheet)
  if (!delivered && !kept) return null
  return {
    ...sheet, syncStatus: 'pending', redeliveryOf: sheet.clientActionId, syncedAt: undefined, syncError: undefined,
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
  const answers = unmarked(sheet.sheetFormLocallyEditedAt) && hasEntryFormData(sheet.sheetFormData ?? {})
  const lateAgain = sheet.lateProgressSentMarker != null
  if (!answers && !lateAgain && entries.every((entry, i) => entry === sheet.entries[i])) return null
  return {
    ...sheet, entries, restoredMarker, progressSyncStatus: 'pending', progressError: undefined,
    ...(answers ? { sheetFormLocallyEditedAt: restoredMarker } : {}),
    lateProgressSentMarker: undefined, lateProgressKeptMarker: undefined, lateProgressKeptAt: undefined
  }
}

/** Whether a delivered file can go up again: its bytes are still here and nobody removed it. */
export function canBeSentAgain(file: LocalAttachment): boolean {
  return file.syncStatus === 'synced' && file.blob != null && !file.pendingDelete
}

/** The same file under the same id; the server answers one it holds without storing it twice. */
export function fileAgain(file: LocalAttachment): LocalAttachment {
  return {
    ...file, syncStatus: 'pending', syncError: undefined, permanentFailure: undefined, failedStatus: undefined,
    failedUploads: undefined, uploadedAt: undefined
  }
}
