/**
 * The operator-facing message for an error from a local save — with one case named.
 *
 * <p>When IndexedDB refuses a write because the device is full, the browser's own message is
 * English and says nothing an operator can act on («QuotaExceededError», «The quota has been
 * exceeded»), and Dexie wraps it again. Backend roadmap §62 found it in the fault matrix: the form
 * stays open and nothing is lost, but the operator is not told why the save failed or what to do.
 * The one wrong thing they might do is clear the app's data to make room — which would delete the
 * very work that could not be saved next to it — so the message says not to.
 */
export const STORAGE_FULL_MESSAGE =
  'حافظهٔ دستگاه پر است و این تغییر ذخیره نشد؛ آنچه پیش‌تر ذخیره شده سالم است. ' +
  'فضای دستگاه را آزاد کنید (مثلاً عکس‌ها، ویدیوها یا برنامه‌های دیگر را پاک کنید) و دوباره تلاش کنید. ' +
  'داده‌های این برنامه را پاک نکنید.'

/** Whether the error, or one it wraps, is the browser refusing a write for lack of space. */
export function isStorageFullError(err: unknown, depth = 0): boolean {
  if (err == null || typeof err !== 'object' || depth > 4) return false
  const e = err as { name?: unknown; code?: unknown; inner?: unknown; cause?: unknown }
  // DOMException: name `QuotaExceededError` (code 22); Firefox's legacy `NS_ERROR_DOM_QUOTA_REACHED`
  // (code 1014). Dexie keeps the original as `inner`.
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true
  if (e.code === 22 || e.code === 1014) return true
  return isStorageFullError(e.inner, depth + 1) || isStorageFullError(e.cause, depth + 1)
}

/** `err.message`, or the fallback — except a full device, which gets `STORAGE_FULL_MESSAGE`. */
export function errorMessageFa(err: unknown, fallback: string): string {
  if (isStorageFullError(err)) return STORAGE_FULL_MESSAGE
  return err instanceof Error && err.message ? err.message : fallback
}
