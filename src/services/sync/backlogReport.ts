/**
 * Sends the panel this tablet's count of undelivered rounds (backend V25, `POST /api/sync/backlog`).
 *
 * Only when it has changed, or an hour after the last report — a sync pass runs every 30 seconds,
 * and the panel needs to know when a tablet starts holding work nobody has seen, not to be told
 * the same number 120 times an hour. The last report is kept in `syncMeta`, so an app restart
 * does not resend an unchanged number.
 *
 * A failure (offline, an older server without the endpoint) changes nothing and is retried on a
 * later pass; the caller swallows it.
 */

import { db } from '@/services/storage/db'
import { getAllLogSheets } from '@/services/storage'
import { getAuthSession } from '@/services/auth'
import { reportSyncBacklog } from '@/services/api'
import { computeUndeliveredBacklog, latestEditMarker, isRefusalHeldByServer, type UndeliveredBacklog } from '@/services/sync/undelivered'
import type { LogSheet } from '@/types'
import { serverNow } from '@/services/clock/serverClock'

const META_KEY = 'lastBacklogReport'
const RESEND_AFTER_MS = 60 * 60 * 1000

interface StoredReport {
  inventory?: string
  count: number
  oldestAt: number | null
  at: number
  /**
   * Which session the report went to. The server writes it onto the **session's** row, so a
   * tablet signed into by another operator — or the same one again — is a new row that has
   * heard nothing yet. Found live: operator 2 signed in on a tablet whose count was still 0
   * from operator 1, nothing was sent, and the panel showed «گزارش نشده» for their session.
   */
  session?: string
}

/** Identifies the signed-in session without storing any part of its token. */
async function currentSessionKey(): Promise<string | null> {
  const session = await getAuthSession()
  return session ? `${session.username}:${session.expiresAt}` : null
}

async function lastReport(): Promise<StoredReport | null> {
  const row = await db.syncMeta.get(META_KEY)
  const value = row?.value as StoredReport | undefined
  return value && typeof value.count === 'number' && typeof value.at === 'number' ? value : null
}

export async function wipeInventory() {
  return db.transaction('r', [db.logSheets, db.logSheetUserArchives, db.formSubmissions, db.attachments, db.nfcFaultReports, db.syncMeta], async () => {
    const liveActions = new Set<string>()
    const atRisk = (sheet: LogSheet) => {
      if (sheet.status === 'submitted') return sheet.syncStatus !== 'synced' && !isRefusalHeldByServer(sheet)
      const marker = latestEditMarker(sheet)
      return marker != null && marker > (sheet.lateProgressKeptMarker ?? -1)
    }
    let rounds = 0
    let archives = 0
    await db.logSheets.each(sheet => {
      if (atRisk(sheet)) {
        rounds++
        if (sheet.clientActionId) liveActions.add(sheet.clientActionId)
      }
    })
    await db.logSheetUserArchives.each(({ sheet }) => {
      if (atRisk(sheet) && !(sheet.clientActionId && liveActions.has(sheet.clientActionId))) archives++
    })
    const forms = await db.formSubmissions.filter(row => !!row.pendingDiscard || !!row.syncConflict ||
      (row.status === 'draft' ? !row.serverId || row.draftSyncStatus !== 'synced' : row.syncStatus !== 'synced')).count()
    const files = await db.attachments.filter(row => !!row.pendingDelete || row.syncStatus !== 'synced').count()
    const nfc = await db.nfcFaultReports.where('syncStatus').notEqual('synced').count()
    const editors = await db.syncMeta.where('key').startsWith('form-editor:').count()
    return { rounds, archives, forms, files, nfc, editors }
  })
}

export async function currentUndeliveredBacklog(now = Date.now()): Promise<UndeliveredBacklog> {
  return computeUndeliveredBacklog(await getAllLogSheets(), serverNow(now))
}

/**
 * @param sheets every local round, when the caller has just read them — the sync pass reads the
 *        table once and hands the purge's survivors on (issue P-08). Read here when absent.
 * @returns whether a report was sent.
 */
export async function reportUndeliveredBacklogIfChanged(
  signal?: AbortSignal,
  now = Date.now(),
  sheets?: LogSheet[]
): Promise<boolean> {
  const sessionKey = await currentSessionKey()
  if (!sessionKey) return false
  const backlog = sheets
    ? computeUndeliveredBacklog(sheets, serverNow(now))
    : await currentUndeliveredBacklog(now)
  const inventory = await wipeInventory()
  const digest = JSON.stringify(inventory)
  const previous = await lastReport()
  const unchanged =
    previous != null &&
    previous.session === sessionKey &&
    previous.inventory === digest &&
    previous.count === backlog.count &&
    previous.oldestAt === backlog.oldestAt &&
    now - previous.at < RESEND_AFTER_MS
  if (unchanged) return false

  await reportSyncBacklog(
    { undeliveredCount: backlog.count, oldestUndeliveredAt: backlog.oldestAt, inventory },
    signal
  )
  await db.syncMeta.put({
    key: META_KEY,
    value: {
      inventory: digest,
      count: backlog.count,
      oldestAt: backlog.oldestAt,
      at: now,
      session: sessionKey
    } satisfies StoredReport
  })
  return true
}
