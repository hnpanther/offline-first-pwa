import { peekAuthSession } from '@/services/auth'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { db } from '@/services/storage/db'
import {
  holdsUndeliveredAnswers, holdsUndeliveredFile, holdsUndeliveredReadings, holdsUndeliveredWork, isArchiveAlreadyDelivered
} from '@/services/sync/undelivered'
import type { LogSheet } from '@/types'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'

/**
 * Work this device holds that the server has not received, and whose it is (backend roadmap §81).
 *
 * A warning is about the person reading it: work is sent only under its owner's session, so nobody
 * else can do anything about it. What the device as a whole holds is said as a fact about the device,
 * and stays what the panel, the age ceiling and the purge count (`wipeInventory`, this map's sum).
 */
export interface UnsentCounts {
  rounds: number
  archives: number
  forms: number
  files: number
  nfc: number
}

/** The key of rows written before owners were recorded. */
export const NO_OWNER = ''

const none = (): UnsentCounts => ({ rounds: 0, archives: 0, forms: 0, files: 0, nfc: 0 })

export function addUnsent(counts: Iterable<UnsentCounts>): UnsentCounts {
  const sum = none()
  for (const one of counts) for (const kind of Object.keys(sum) as Array<keyof UnsentCounts>) sum[kind] += one[kind]
  return sum
}

export function totalUnsent(counts: UnsentCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0)
}

/**
 * Every row of five stores, because what makes work unsent is no index: an edit newer than its receipt,
 * a deletion still to be told. Each store is read in one call (issue S-60): walked row by row, 500 photos
 * took a slow tablet half a second, most of it stepping the cursor. A photo's bytes stay on the disk.
 */
export async function unsentByOwner(): Promise<Map<string, UnsentCounts>> {
  return db.transaction('r', [db.logSheets, db.logSheetUserArchives, db.formSubmissions, db.attachments, db.nfcFaultReports], async () => {
    const owners = new Map<string, UnsentCounts>()
    const count = (owner: string | null | undefined, kind: keyof UnsentCounts) => {
      const key = owner || NO_OWNER
      const counts = owners.get(key) ?? none()
      counts[kind]++
      owners.set(key, counts)
    }
    // A completion and its archived copy are one piece of one person's work.
    const live = new Set<string>()
    const rounds = new Map<string, LogSheet>()
    const action = (owner: string | null | undefined, id: string) => `${owner || NO_OWNER}:${id}`
    const [sheets, archives, forms, files, faults] = await Promise.all([
      db.logSheets.toArray(), db.logSheetUserArchives.toArray(), db.formSubmissions.toArray(), db.attachments.toArray(),
      db.nfcFaultReports.where('syncStatus').notEqual('synced').toArray()
    ])
    sheets.forEach(sheet => {
      if (sheet.serverId) rounds.set(sheet.serverId, sheet)
      if (!holdsUndeliveredWork(sheet)) return
      const owner = resolveLocalWorkOwner(sheet)
      count(owner, 'rounds')
      if (sheet.clientActionId) live.add(action(owner, sheet.clientActionId))
    })
    archives.forEach(({ sheet, serverId, userId }) => {
      if (holdsUndeliveredReadings(sheet) && !isArchiveAlreadyDelivered(sheet, rounds.get(serverId)) && !(sheet.clientActionId && live.has(action(userId, sheet.clientActionId)))) {
        count(userId, 'archives')
      }
    })
    forms.forEach(row => {
      if (row.pendingDiscard || holdsUndeliveredAnswers(row)) count(row.createdByUserId, 'forms')
    })
    files.forEach(file => {
      if (holdsUndeliveredFile(file)) count(file.createdByUserId, 'files')
    })
    faults.forEach(row => count(row.createdByUserId, 'nfc'))
    return owners
  })
}

export interface UnsentAtSignOut {
  counts: UnsentCounts
  /** False when nobody knows whose session this is; `counts` are then the whole device's. */
  own: boolean
  othersWaiting: boolean
}

/** What to say to the person signing out; null when nothing of theirs waits. */
export async function unsentAtSignOut(userId: string | null): Promise<UnsentAtSignOut | null> {
  const owners = await unsentByOwner()
  if (!userId) {
    const counts = addUnsent(owners.values())
    return totalUnsent(counts) > 0 ? { counts, own: false, othersWaiting: false } : null
  }
  // Without an owner it is taken for theirs: a warning too many is better than work forgotten.
  const counts = addUnsent([owners.get(userId), owners.get(NO_OWNER)].filter(c => c != null))
  if (totalUnsent(counts) === 0) return null
  return { counts, own: true, othersWaiting: [...owners.keys()].some(owner => owner !== userId && owner !== NO_OWNER) }
}

/** How many people have work waiting here. Work with no recorded owner is somebody's too. */
export async function peopleWithUnsentWork(): Promise<number> {
  const owners = await unsentByOwner()
  const named = owners.size - (owners.has(NO_OWNER) ? 1 : 0)
  return owners.size === 0 ? 0 : Math.max(1, named)
}

/** Names this device happens to know, by user id: the session's own, assignees and who filled an asset. */
export async function knownUserNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  ;(await db.logSheets.toArray()).forEach(sheet => {
    if (sheet.assigneeUserId && sheet.operatorName) names.set(sheet.assigneeUserId, sheet.operatorName)
  })
  const [userId, session] = await Promise.all([getSessionUserId(), peekAuthSession()])
  if (userId && session) names.set(userId, session.fullName || session.username)
  return names
}
