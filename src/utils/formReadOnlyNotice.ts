import type { SyncStatus } from '@/types'

/**
 * The sentence above a filing the operator can no longer edit (issue S-05, backend roadmap §62).
 *
 * A final submit taken offline used to read «این فرم ارسال شده و دیگر قابل ویرایش نیست» ("this
 * form has been sent and can no longer be edited") while the filing was still only on the device —
 * only its photo said «در انتظار ارسال». An operator who believes it was sent may hand the tablet
 * back or sign out. A round in the same state already says «تکمیل شده — در انتظار ارسال».
 *
 * `null` when there is nothing to say here: an editable draft, or a refused submit, which has its
 * own alert with the «اصلاح پاسخ‌ها» action.
 */
export function formReadOnlyNotice(submission: {
  status: string
  syncStatus: SyncStatus
  lastSubmitOutcome?: string
} | null | undefined): string | null {
  if (!submission || submission.status !== 'submitted') return null
  switch (submission.syncStatus) {
    case 'synced':
      return 'این فرم ارسال شده و دیگر قابل ویرایش نیست.'
    case 'pending':
    case 'syncing':
      return 'این فرم ثبت شده و روی همین دستگاه در انتظار ارسال است؛ با اتصال به سرور خودکار ارسال می‌شود. دیگر قابل ویرایش نیست.'
    case 'failed':
      return submission.lastSubmitOutcome === 'VALIDATION_ERROR'
        ? null
        : 'این فرم ثبت شده اما هنوز به سرور نرسیده است؛ پاسخ‌ها روی همین دستگاه نگه داشته می‌شوند و ارسال دوباره انجام می‌شود.'
  }
}

type DeliveryFields = {
  localId: string
  status: string
  syncStatus: SyncStatus
  syncError?: string
  lastSubmitOutcome?: string
  serverId?: string
  serverStatus?: string
  syncConflict?: boolean
  serverRemoved?: boolean
  pendingDiscard?: boolean
}

/**
 * The page's copy of a filing, brought up to date with the stored row's **delivery** state —
 * nothing else (2026-12-13).
 *
 * The form page read the filing once, at the final submit, while it was still `pending`. The sync
 * that delivered it a second later changed the stored row and not the page, so the warning «ثبت
 * شده و روی همین دستگاه در انتظار ارسال است» stayed until the operator left the page and came back.
 *
 * Only a final (`submitted`) filing takes the stored status: the page is read-only then, so nothing
 * on it can be overwritten. A draft takes only `syncConflict` and `pendingDiscard` (a cancel in
 * another window closes this editor too, issue S-43) — its answers, base and recovery state belong
 * to the editor. Returns `current` itself when nothing changed, so a React
 * state setter does not re-render for every unrelated write to the row.
 */
export function withDeliveryState<T extends DeliveryFields>(current: T | null, row: DeliveryFields | undefined): T | null {
  if (!current || !row || current.localId !== row.localId) return current
  if (row.status !== 'submitted') {
    const conflicted = !!row.syncConflict && !current.syncConflict
    const discardMoved = !!row.pendingDiscard !== !!current.pendingDiscard
    const removed = !!row.serverRemoved && !current.serverRemoved
    if (!conflicted && !discardMoved && !removed) return current
    return {
      ...current,
      pendingDiscard: row.pendingDiscard,
      ...(conflicted ? { syncConflict: true, serverId: row.serverId ?? current.serverId } : {}),
      ...(removed ? { syncConflict: true, serverRemoved: true, serverId: undefined } : {})
    }
  }
  const keys = ['status', 'syncStatus', 'syncError', 'lastSubmitOutcome', 'serverId', 'serverStatus', 'syncConflict', 'serverRemoved'] as const
  if (keys.every(key => current[key] === row[key])) return current
  const next = { ...current }
  for (const key of keys) (next as DeliveryFields)[key] = row[key] as never
  return next
}
