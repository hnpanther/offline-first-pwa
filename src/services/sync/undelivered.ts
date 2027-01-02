/**
 * Which rounds on this tablet hold readings the server has received in **no form at all** —
 * neither applied to the round nor kept for a supervisor to review (backend V25).
 *
 * One definition, used by four readers that must agree: the dashboard's «ارسال‌نشده» card, the
 * device-check page, the report this tablet sends to the panel («نشست‌های اپ موبایل») — and the
 * local purge (`isEligibleForLocalPurge`, issue P-05), which never deletes a round this says is
 * undelivered, whatever the server's retention settings are.
 *
 * Not counted, deliberately:
 * - a submitted round still waiting to sync — that is the pending queue («در انتظار ارسال»), which
 *   drains by itself;
 * - an active draft that is still open — its readings travel as ordinary progress;
 * - a round the server refused but **kept**: `serverKeptAt` (V25), or a `SUPERSEDED`/`CANCELLED`
 *   outcome, which the server has kept as a void submission since V14 — unless it said
 *   `kept: false` (`serverKeepRefusedAt`, V26), the one case where it declined;
 * - a draft whose late readings the server kept (`lateProgressKeptMarker`) and which has not been
 *   edited since.
 */

import type { LocalAttachment, LocalFormSubmission, LogSheet } from '@/types'
import {
  isArchivedSessionSnapshot,
  isInvalidLocalLogSheet,
  isLogSheetCancelled,
  isLogSheetExpired,
  isRevokedAssignment
} from '@/utils/logSheetStatus'
import { serverNow } from '@/services/clock/serverClock'
import { hasPendingExcuse, hasRefusedExcuse } from '@/utils/roundExcuse'

/** Outcomes the server has always answered after keeping the payload as a void submission. */
const KEPT_BY_SERVER_OUTCOMES = new Set(['SUPERSEDED', 'CANCELLED'])

/** The newest local edit marker on this round — an asset's or the round's own answers. */
export function latestEditMarker(
  sheet: Pick<LogSheet, 'entries' | 'sheetFormLocallyEditedAt'>
): number | undefined {
  let latest: number | undefined = sheet.sheetFormLocallyEditedAt ?? undefined
  for (const entry of sheet.entries ?? []) {
    const marker = entry.locallyEditedAt
    if (marker != null && (latest == null || marker > latest)) latest = marker
  }
  return latest
}

/**
 * The marker for an edit being made now: above every marker this round has had or sent (issue S-59).
 *
 * What was delivered is remembered as one number for the whole round, so an edit marked by the clock
 * alone went unnoticed when the clock had been set back since the last late receipt. Only the marker is
 * raised; when the reading was taken stays what the clock said.
 */
export function nextEditMarker(
  sheet: Pick<LogSheet, 'entries' | 'sheetFormLocallyEditedAt' | 'lateProgressSentMarker' | 'lateProgressKeptMarker'>,
  now: number = Date.now()
): number {
  const highest = Math.max(
    latestEditMarker(sheet) ?? 0, sheet.lateProgressSentMarker ?? 0, sheet.lateProgressKeptMarker ?? 0)
  return Math.max(now, highest + 1)
}

/**
 * Whether an expired draft still owes the server a late-progress push (P-01): it has local edits,
 * and none of them has been answered yet. "Answered" is either way — kept, or refused by a server
 * older than V25 — so each state of the markers is sent exactly once, and a newer edit sends again.
 */
export function isLateProgressDue(
  sheet: Pick<LogSheet, 'entries' | 'sheetFormLocallyEditedAt' | 'lateProgressSentMarker'>
): boolean {
  const marker = latestEditMarker(sheet)
  if (marker == null) return false
  return sheet.lateProgressSentMarker == null || marker > sheet.lateProgressSentMarker
}

/**
 * Whether the server holds the readings of a completion it refused: it said `kept: true`, or the
 * outcome is one it has always kept — unless it said `kept: false`, which overrides the outcome.
 */
export function isRefusalHeldByServer(
  sheet: Pick<LogSheet, 'serverKeptAt' | 'serverKeepRefusedAt' | 'lastSubmitOutcome'>
): boolean {
  if (sheet.serverKeptAt != null) return true
  if (sheet.serverKeepRefusedAt != null) return false
  return sheet.lastSubmitOutcome != null && KEPT_BY_SERVER_OUTCOMES.has(sheet.lastSubmitOutcome)
}

/**
 * Whether deleting this round would lose readings: its completion is not delivered and not kept, or
 * it has local edits no accepted push has carried. Wider than {@link isUndeliveredRound}, which
 * leaves out work still on its way. Read by the pre-wipe inventory and the data-age ceiling.
 */
export function holdsUndeliveredReadings(sheet: LogSheet): boolean {
  if (sheet.status === 'submitted') return sheet.syncStatus !== 'synced' && !isRefusalHeldByServer(sheet)
  const marker = latestEditMarker(sheet)
  return marker != null && marker > (sheet.lateProgressKeptMarker ?? -1)
}

/**
 * Whether the round's own row shows that the server already has what this archived copy still marks as
 * unsent: the same answers, and no mark on them there. For copies left by builds before S-54.
 */
export function isArchiveAlreadyDelivered(archived: LogSheet, live: LogSheet | undefined): boolean {
  if (!live || archived.status !== 'draft') return false
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {})
  const rows = new Map(live.entries.map(entry => [String(entry.assetId), entry]))
  return archived.entries.every(entry => {
    if (entry.locallyEditedAt == null) return true
    const row = rows.get(String(entry.assetId))
    return row != null && row.locallyEditedAt == null && same(row.formData, entry.formData)
  }) && (archived.sheetFormLocallyEditedAt == null ||
    (live.sheetFormLocallyEditedAt == null && same(live.sheetFormData, archived.sheetFormData)))
}

/** The same, counting a reason the operator gave («نتوانستم انجام دهم») that no supervisor holds. */
export function holdsUndeliveredWork(sheet: LogSheet): boolean {
  return holdsUndeliveredReadings(sheet) || hasPendingExcuse(sheet) || hasRefusedExcuse(sheet)
}

/** The same question for a file: its bytes, or its deletion, have not reached the server. */
export function holdsUndeliveredFile(file: Pick<LocalAttachment, 'syncStatus' | 'pendingDelete'>): boolean {
  return file.syncStatus !== 'synced' || !!file.pendingDelete
}

/** Whether a draft holds a save the server has not answered. The draft lane, sign-out and the inventory all ask this. */
export function hasUnsentDraftEdit(row: Pick<LocalFormSubmission, 'locallyEditedAt' | 'draftSyncedAt'>): boolean {
  return row.locallyEditedAt != null && (row.draftSyncedAt == null || row.locallyEditedAt > row.draftSyncedAt)
}

/** The same question for a form filing. */
export function holdsUndeliveredAnswers(row: LocalFormSubmission): boolean {
  if (row.syncConflict) return true
  if (row.status !== 'draft') return row.syncStatus !== 'synced'
  // Saved again while an earlier save was on its way: that one's answer says nothing about this one (S-57).
  if (hasUnsentDraftEdit(row)) return true
  // A draft that came from the server and was not touched here: rows of builds before S-53 say nothing
  // about their draft. A refused filing being corrected is `pending`, so it never reads as one.
  const serversOwnCopy = row.draftSyncStatus == null && row.syncStatus === 'synced' && row.locallyEditedAt == null
  return !row.serverId || (row.draftSyncStatus !== 'synced' && !serversOwnCopy)
}

/**
 * A form that will not reach the server by itself: refused, or saved over by somebody else. The
 * operator has to open it. A refused *draft* is not one: its answers still travel with the final.
 */
export function isRefusedForm(row: Pick<LocalFormSubmission, 'status' | 'syncStatus' | 'syncConflict'>): boolean {
  return !!row.syncConflict || (row.status === 'submitted' && row.syncStatus === 'failed')
}

/**
 * A refused filing its author has reopened and not saved yet (issue S-44). Nothing sends it, so it is
 * counted with the refused ones; it sits among the drafts, not in the history.
 */
export function isFormUnderCorrection(row: Pick<LocalFormSubmission, 'status' | 'underCorrection'>): boolean {
  return row.status === 'draft' && row.underCorrection != null
}

export function isUndeliveredRound(sheet: LogSheet, now = serverNow()): boolean {
  if (isArchivedSessionSnapshot(sheet)) return false

  if (sheet.status === 'submitted') {
    // Synced is delivered; pending/syncing is the queue, still on its way.
    if (sheet.syncStatus !== 'failed') return false
    return !isRefusalHeldByServer(sheet)
  }

  // A draft: undelivered only if it has edits of its own that can no longer travel as ordinary
  // progress — and that the server has not kept as late progress.
  const marker = latestEditMarker(sheet)
  if (marker == null) return false
  if (sheet.lateProgressKeptMarker != null && sheet.lateProgressKeptMarker >= marker) return false
  return (
    isLogSheetExpired(sheet, now) ||
    isLogSheetCancelled(sheet) ||
    isRevokedAssignment(sheet) ||
    isInvalidLocalLogSheet(sheet)
  )
}

/** When the round was last worked on, for "the oldest undelivered round". */
function undeliveredSince(sheet: LogSheet): number {
  if (sheet.status === 'submitted') {
    return sheet.completedAt ?? sheet.submittedAt ?? sheet.updatedAt ?? sheet.createdAt
  }
  return latestEditMarker(sheet) ?? sheet.updatedAt ?? sheet.createdAt
}

export interface UndeliveredBacklog {
  count: number
  /** Device time; null when there are none. */
  oldestAt: number | null
}

export function computeUndeliveredBacklog(sheets: LogSheet[], now = serverNow()): UndeliveredBacklog {
  let count = 0
  let oldestAt: number | null = null
  for (const sheet of sheets) {
    if (!isUndeliveredRound(sheet, now)) continue
    count++
    const since = undeliveredSince(sheet)
    if (oldestAt == null || since < oldestAt) oldestAt = since
  }
  return { count, oldestAt }
}
