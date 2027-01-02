import { v4 as uuidv4 } from 'uuid'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { db } from './db'
import { getSettings } from './index'

/**
 * Presses of a button to another system whose answer has not come (issue S-56).
 *
 * The id of a press is written here **before** it is sent and stays until the server's answer is known.
 * A tablet closed in between still has it, so the press is found again, or repeated under the same id,
 * and never becomes a second work order. Nothing is queued: only a person sends it again.
 *
 * One row per site, person, record and button, in `syncMeta`. It holds no answer, only the id, and it
 * outlives a sign-out: the person it belongs to may come back after somebody else used the tablet.
 */
const PREFIX = 'pending-press:'
/** Long after any request could still be on its way; the record itself has usually left the tablet. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

interface PendingPress {
  requestId: string
  at: number
}

async function prefixFor(path: string): Promise<string> {
  const [owner, settings] = await Promise.all([getSessionUserId(), getSettings()])
  return PREFIX + JSON.stringify([settings.serverUrl, owner, path]) + ':'
}

/** The press still waiting for its answer, or a new one, written down before this returns. */
export async function claimPress(path: string, actionId: number | string, now = Date.now()):
  Promise<{ requestId: string; earlier: boolean }> {
  const key = await prefixFor(path) + actionId
  return db.transaction('rw', db.syncMeta, async () => {
    const waiting = (await db.syncMeta.get(key))?.value as PendingPress | undefined
    if (waiting) return { requestId: waiting.requestId, earlier: true }
    const old = await db.syncMeta.where('key').startsWith(PREFIX)
      .filter(row => now - (row.value as PendingPress).at > MAX_AGE_MS).primaryKeys()
    await db.syncMeta.bulkDelete(old)
    const requestId = uuidv4()
    await db.syncMeta.put({ key, value: { requestId, at: now } satisfies PendingPress })
    return { requestId, earlier: false }
  })
}

/** The answer is known. Only this id is forgotten: another tab may have pressed again since. */
export async function forgetPress(path: string, actionId: number | string, requestId: string): Promise<void> {
  const key = await prefixFor(path) + actionId
  await db.transaction('rw', db.syncMeta, async () => {
    if (((await db.syncMeta.get(key))?.value as PendingPress | undefined)?.requestId === requestId) await db.syncMeta.delete(key)
  })
}

/** Button id → request id of this person's unanswered presses on one record. */
export async function pendingPresses(path: string): Promise<Map<string, string>> {
  const prefix = await prefixFor(path)
  const rows = await db.syncMeta.where('key').startsWith(prefix).toArray()
  return new Map(rows.map(row => [row.key.slice(prefix.length), (row.value as PendingPress).requestId]))
}
