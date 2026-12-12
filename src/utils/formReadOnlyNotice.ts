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
