import { readPullScope, sameScope, type PullScope } from './pullScope'
import { fetchFormHistoryPage, fetchHeldForms, type FormHistoryPage, type FormSubmissionDto } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { serverNow } from '@/services/clock/serverClock'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { mergeServerForm, type FormTitles } from '@/services/forms/mergeServerForm'
import { getAllFormDefinitions } from '@/services/storage/formDefinitions'
import { applyFormRemovals, isSameFiling, keepFormsTheServerLost, REMOVAL_STORES } from '@/services/storage/removedForms'
import { queueFormFilesAgain } from './restoredServer'
import { getSettings } from '@/services/storage'
import { resolveRetentionWindows } from './deviceRetention'
import { stopsThePass } from './failureClassifier'
import { db } from '@/services/storage/db'
import { formEditorBaseDigest } from '@/utils/formEditorRecovery'
import { formHistoryMustKeepLocal } from '@/utils/formHistory'
import { toIdString } from '@/utils/ids'
import { coerceFormSubmissionServerStatus, type LocalFormSubmission } from '@/types'

/**
 * This author's filings as the server holds them, read by position.
 *
 * A position belongs to one database. When a backup is restored the server answers `HISTORY_RESYNC`
 * (backend issue R-66), and the feed is read again from the start over the retention window: a
 * **rescan**. Its first page to its last may span several passes, and at the end the server is asked
 * about every copy the feed did not name.
 */
interface Checkpoint {
  after: number
  through?: number
  since: number
  /** Which database `after` is a position in. Absent: saved by a build, or from a server, without it. */
  generation?: string
  /** A rescan is running since this device time. */
  rescan?: number
}

const HISTORY_RESYNC = 'HISTORY_RESYNC'
const HELD_IDS_PER_REQUEST = 100
const checkpointKey = (userId: string) => `form-history:${userId}`
const problemKey = (userId: string) => `form-history-problem:${userId}`

export async function pullOwnFormHistory(signal?: AbortSignal): Promise<void> {
  const userId = await getSessionUserId().catch(() => null)
  if (!userId) return
  try {
    await pullPages(userId, signal)
    if (!signal?.aborted) await db.syncMeta.delete(problemKey(userId))
  } catch (err) {
    console.warn('Form history pull failed', err)
    // No link says nothing. Anything else keeps the list from moving on, and used to be silent.
    if (stopsThePass(err) || signal?.aborted) return
    await db.syncMeta.put({ key: problemKey(userId), value: Date.now() }).catch(() => {})
  }
}

/** Whether the last pull failed for a reason other than the link. The rest of the inbox is unaffected. */
export async function formHistoryIsStale(userId: string | null): Promise<boolean> {
  return !!userId && (await db.syncMeta.get(problemKey(userId))) != null
}

async function pullPages(userId: string, signal?: AbortSignal): Promise<void> {
  const scope = await readPullScope()
  const key = checkpointKey(userId)
  const defs = await getAllFormDefinitions()
  const titles = new Map(defs.map(d => [d.id, { title: d.title, code: d.code }]))
  const { syncedMs } = resolveRetentionWindows((await getSettings()).deviceRetention)
  const cutoff = Math.max(0, serverNow() - syncedMs)
  let saved = (await db.syncMeta.get(key))?.value as Checkpoint | undefined
  // A pre-upgrade device may still have a draft the server finalized long ago.
  // Reconcile those once. Fresh devices only need open drafts and recent history.
  const hasOldDraft = !saved && await db.formSubmissions.where('status').equals('draft')
    .filter(r => !!r.serverId && (!r.createdByUserId || r.createdByUserId === userId)).first()
  let resynced = false

  while (!signal?.aborted) {
    const cursor: Checkpoint = saved ?? { after: 0, since: hasOldDraft ? 0 : cutoff }
    let page: FormHistoryPage
    try {
      page = await fetchFormHistoryPage(cursor, signal)
    } catch (err) {
      if (resynced || !(err instanceof ApiError) || err.status !== 409 || err.code !== HISTORY_RESYNC) throw err
      resynced = true
      const restart: Checkpoint = { after: 0, since: cutoff, rescan: Date.now() }
      if (!await moveCheckpoint(scope, userId, saved, restart)) return
      saved = restart
      continue
    }
    assertPage(page, cursor, userId)
    const next: Checkpoint = {
      after: page.next,
      since: page.hasMore ? cursor.since : 0,
      ...(page.hasMore ? { through: page.through } : {}),
      ...(page.generation ? { generation: page.generation } : {}),
      ...(cursor.rescan ? { rescan: cursor.rescan } : {})
    }
    const applied = await moveCheckpoint(scope, userId, saved, next, async () => {
      await mergeOwnFormHistory(page.items, titles, userId, cutoff, cursor.rescan ? page.generation : undefined)
      await applyFormRemovals(page.removed ?? [], userId)
    })
    if (!applied) return
    saved = next
    if (!page.hasMore) break
  }
  if (saved?.rescan && saved.through == null && !signal?.aborted) await finishRescan(scope, userId, saved, signal)
}

function assertPage(page: FormHistoryPage, cursor: Checkpoint, userId: string): void {
  if (String(page.ownerId) !== userId || !Array.isArray(page.items) || typeof page.hasMore !== 'boolean' ||
      !Number.isSafeInteger(page.next) || !Number.isSafeInteger(page.through) ||
      (page.removed != null && !Array.isArray(page.removed)) ||
      page.next < cursor.after || page.next > page.through ||
      (cursor.through != null && page.through !== cursor.through) ||
      (page.hasMore ? page.next <= cursor.after : page.next !== page.through)) {
    throw new Error('Invalid form history page')
  }
}

/** Writes the rows and the position together, unless the session, the site or the position moved meanwhile. */
async function moveCheckpoint(
  scope: PullScope, userId: string, from: Checkpoint | undefined, to: Checkpoint, apply?: () => Promise<void>
): Promise<boolean> {
  const key = checkpointKey(userId)
  return db.transaction('rw', [...REMOVAL_STORES(), db.settings], async () => {
    const current = (await db.syncMeta.get(key))?.value as Checkpoint | undefined
    if (!sameScope(scope, await readPullScope()) || await getSessionUserId() !== userId ||
        JSON.stringify(current) !== JSON.stringify(from)) return false
    await apply?.()
    await db.syncMeta.put({ key, value: to })
    return true
  })
}

/**
 * Asks about every copy the rescan did not name: one filed after the backup, one older than the window,
 * or a row whose id now belongs to another filing. The question is asked once; a lost link repeats it.
 */
async function finishRescan(
  scope: PullScope, userId: string, checkpoint: Checkpoint, signal?: AbortSignal
): Promise<void> {
  const unnamed = (row: LocalFormSubmission) => row.createdByUserId === userId && !!row.serverId &&
    row.namedInGeneration !== checkpoint.generation && row.createdAt < checkpoint.rescan!
  const asked = await db.formSubmissions.filter(unnamed).toArray()
  const lost: string[] = []
  for (let i = 0; i < asked.length; i += HELD_IDS_PER_REQUEST) {
    const part = asked.slice(i, i + HELD_IDS_PER_REQUEST)
    const held = await fetchHeldForms(part.map(row => row.serverId!), signal)
    lost.push(...part.filter(row => !held.some(ref => isSameFiling(row, ref))).map(row => row.id))
  }
  const { rescan: _, ...done } = checkpoint
  await moveCheckpoint(scope, userId, checkpoint, done, async () => {
    // Read again: a row delivered to the restored server meanwhile has a new server id.
    const now = (await db.formSubmissions.bulkGet(lost)).filter(row => row != null)
    await keepFormsTheServerLost(now.filter(row =>
      unnamed(row) && row.serverId === asked.find(a => a.id === row.id)?.serverId))
    await queueFormFilesAgain(asked.filter(row => !lost.includes(row.id)).map(row => row.localId))
  })
}

/** @param rescanGeneration set during a rescan: the server's older version is then the current one */
export async function mergeOwnFormHistory(
  dtos: FormSubmissionDto[], titles: FormTitles, userId: string | null, cutoff = 0, rescanGeneration?: string
): Promise<void> {
  if (!userId || dtos.length === 0) return
  await db.transaction('rw', db.formSubmissions, db.attachments, async () => {
    const keys = dtos.map(dto => dto.localId?.trim() || `server-form:${dto.id}`)
    const ids = dtos.map(dto => toIdString(dto.id))
    const namedRows = await db.formSubmissions.where('localId').anyOf(keys).toArray()
    const serverRows = await db.formSubmissions.where('serverId').anyOf(ids).toArray()
    const byLocal = new Map(namedRows.map(r => [r.localId, r]))
    const byServer = new Map(serverRows.map(r => [r.serverId, r]))
    const writes: LocalFormSubmission[] = []
    const stillThere: string[] = []
    const write = (row: LocalFormSubmission) =>
      writes.push(rescanGeneration ? { ...row, namedInGeneration: rescanGeneration } : row)
    for (const [i, dto] of dtos.entries()) {
      if (dto.reportedByUserId != null && toIdString(dto.reportedByUserId) !== userId) continue
      const sameId = byServer.get(ids[i])
      const existing = byLocal.get(keys[i]) ??
        (sameId && (!rescanGeneration || isSameFiling(sameId, dto)) ? sameId : undefined)
      if (existing?.createdByUserId && existing.createdByUserId !== userId) continue
      // Its author decides; the server's copy, if one is back, does not replace theirs.
      if (existing?.serverRemoved) continue
      // The filing came back with the backup; the files this tablet delivered since may not have.
      if (rescanGeneration && existing && dto.status !== 'VOIDED') stillThere.push(existing.localId)
      const older = existing?.serverUpdatedAt != null && dto.updatedAt != null && dto.updatedAt < existing.serverUpdatedAt
      if (older && !rescanGeneration) continue
      if (existing && formHistoryMustKeepLocal(existing)) {
        const kept = keptWithServerNews(existing, dto, ids[i], userId)
        if (kept !== existing || rescanGeneration) write(kept)
        continue
      }
      const serverStatus = coerceFormSubmissionServerStatus(dto.status)
      if (!serverStatus) continue
      if (existing && older && serverLostWorkOf(existing, dto)) {
        write({ ...existing, serverId: ids[i], syncConflict: true, updatedAt: Date.now() })
        continue
      }
      const anchor = dto.syncedAt ?? dto.submittedAt ?? dto.updatedAt
      if (!existing && serverStatus !== 'DRAFT' && anchor != null && anchor < cutoff) continue
      const merged = mergeServerForm(dto, existing, titles, userId)
      if (merged) write(merged)
    }
    if (writes.length) await db.formSubmissions.bulkPut(writes)
    await queueFormFilesAgain(stillThere)
  })
}

/**
 * The restored server is behind this device: other answers, or a draft where this device had already
 * delivered the final. The device's copy stays and its author compares the two.
 */
function serverLostWorkOf(row: LocalFormSubmission, dto: FormSubmissionDto): boolean {
  if (row.status === 'submitted' && dto.status === 'DRAFT') return true
  return formEditorBaseDigest(row) !==
    formEditorBaseDigest({ formData: dto.formData, reporterUnitId: toIdString(dto.reporterUnitId) })
}

/**
 * Unsent local work stays as it is, and what the feed said about it is not thrown away: the feed's
 * position moves on in the same transaction (issue S-47).
 *
 * - the server's id, when this tablet never got it;
 * - the author, when an older build did not record one: the server is a reliable source for it (S-45);
 * - the whole server version, while this device's own final submit is unanswered. A dirty draft does
 *   not need it: its next save is refused as a conflict, which fetches the server's copy.
 */
function keptWithServerNews(
  row: LocalFormSubmission, dto: FormSubmissionDto, serverId: string, userId: string
): LocalFormSubmission {
  const next = { ...row }
  if (!row.serverId) next.serverId = serverId
  if (!row.createdByUserId && toIdString(dto.reportedByUserId) === userId) next.createdByUserId = userId
  if (row.status === 'submitted' && !row.syncConflict) next.deferredServerVersion = dto
  const changed = next.serverId !== row.serverId || next.createdByUserId !== row.createdByUserId ||
    next.deferredServerVersion !== row.deferredServerVersion
  return changed ? next : row
}
