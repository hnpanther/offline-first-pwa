/**
 * The completed rounds this operator still has to deliver: what the submit lane sends and what the
 * badge counts. Live rounds first, then completions that were archived when somebody
 * else took the round over on this device.
 */

import { v4 as uuidv4 } from 'uuid'
import { db } from '@/services/storage/db'
import { getLogSheetsByStatus, updateLogSheet } from '@/services/storage'
import { getArchivedSubmissionsPendingServerOutcome } from '@/services/storage/logSheetArchive'
import { isLogSheetOutboundOwnedByUser } from '@/services/auth/sessionContext'
import { isUndeliveredRound } from '@/services/sync/undelivered'
import { serverNow } from '@/services/clock/serverClock'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'
import { toIdString } from '@/utils/ids'
import type { LogSheet } from '@/types'

export async function getOwnPendingRounds(userId: string | null): Promise<LogSheet[]> {
  const live = await pendingLiveRounds(userId)
  const archived = await pendingArchivedRounds(userId, live)
  return [...live, ...archived]
}

const isQueuedRound = (sheet: LogSheet, userId: string | null) =>
  isLogSheetOutboundOwnedByUser(sheet, userId) && !!sheet.serverId

/**
 * The header's two numbers for finished rounds, from one read (issue S-52). Read-only: a missing
 * idempotency key is given by {@link getOwnPendingRounds}, on the way out.
 */
export async function countOwnRounds(userId: string): Promise<{ waiting: number; refused: number }> {
  const now = serverNow()
  const submitted = await getLogSheetsByStatus('submitted')
  const live = submitted.filter(sheet => isQueuedRound(sheet, userId))
  return {
    waiting: live.length + (await pendingArchivedRounds(userId, live)).length,
    refused: submitted.filter(sheet => resolveLocalWorkOwner(sheet) === userId && isUndeliveredRound(sheet, now)).length
  }
}

async function pendingLiveRounds(userId: string | null): Promise<LogSheet[]> {
  return db.transaction('rw', db.logSheets, async () => {
    // Only `submitted` rows can be queued (`isLogSheetOutboundOwnedByUser`), so only those are
    // read, through the status index, on every tick (issue P-08).
    const submitted = await getLogSheetsByStatus('submitted')
    // No deadline filter any more (issue P-02). A completion finished after its deadline goes out
    // once like any other; the server answers EXPIRED and — from backend V25 — keeps it, and the
    // row then leaves this queue as `failed` (`isLogSheetOutboundOwnedByUser` never takes a failed
    // row back). An on-time completion the scheduler expired meanwhile is accepted by the server
    // on its `completedAt`, as it always was.
    const pending = submitted.filter(ls => isQueuedRound(ls, userId))
    // Issue P-07: a queued completion must carry ONE idempotency key for every attempt. The fill
    // page stamps it at completion, but a row without one used to get a fresh key per pass from
    // `toBatchPayload`'s fallback — so the server's replay check could never match, and a retry
    // after a lost response to a refused round was kept as a second void row. Persisted here,
    // before the first send, so every retry carries the same key.
    for (const ls of pending) {
      if (ls.clientActionId) continue
      const clientActionId = uuidv4()
      await updateLogSheet(ls.localId, { clientActionId })
      ls.clientActionId = clientActionId
    }
    return pending
  })
}

/**
 * Completions this user made that were archived when someone else took the sheet over
 * on this device. They are no longer reachable from `logSheets`, but the server still
 * has to see them — otherwise the work vanishes with no void record. A live row for the
 * same sheet always wins, so nothing is ever submitted twice.
 */
async function pendingArchivedRounds(userId: string | null, live: LogSheet[]): Promise<LogSheet[]> {
  if (!userId) return []
  const archived = await getArchivedSubmissionsPendingServerOutcome(userId)
  if (archived.length === 0) return []
  const liveServerIds = new Set(live.map(ls => toIdString(ls.serverId!)))
  return archived.filter(a => !liveServerIds.has(toIdString(a.serverId!)))
}
