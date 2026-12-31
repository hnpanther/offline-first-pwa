import type { LogSheetEntryData, ReadingRejection } from '@/types'
import { hasEntryFormData } from '@/utils/entryTimestamps'
import { formatJalaliDateTime } from '@/utils/formatDate'

/** The rejection to show for this asset, or null once anything is recorded for it here. */
export function rejectedReading(entry: LogSheetEntryData): ReadingRejection | null {
  return entry.rejection && !hasEntryFormData(entry.formData) ? entry.rejection : null
}

export function rejectionText(rejection: ReadingRejection): string {
  const who = [rejection.byName, rejection.at && formatJalaliDateTime(rejection.at)].filter(Boolean).join('، ')
  const why = rejection.reason ? ` دلیل: ${rejection.reason}` : ''
  return `ثبت قبلی این تجهیز رد شد؛ دوباره ثبت کنید.${why}${who ? ` (${who})` : ''}`
}
