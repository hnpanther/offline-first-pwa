/** Jalali date + time in fa-IR locale (Asia/Tehran via device/browser). */
export function formatJalaliDateTime(ts?: number | null): string {
  if (ts == null) return '—'
  return new Date(ts).toLocaleString('fa-IR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Tehran'
  })
}

/** Jalali date alone, for a compact column header. */
export function formatJalaliDate(ts?: number | null): string {
  if (ts == null) return '—'
  return new Date(ts).toLocaleDateString('fa-IR', { dateStyle: 'short', timeZone: 'Asia/Tehran' })
}

/** Time of day alone (Asia/Tehran), the second line of a compact column header. */
export function formatTimeOfDay(ts?: number | null): string {
  if (ts == null) return '—'
  return new Date(ts).toLocaleTimeString('fa-IR', { timeStyle: 'short', timeZone: 'Asia/Tehran' })
}
