import { ApiError } from '@/services/api/client'
import { normalizeEnrollmentCode } from '@/services/device/deviceIdentity'

/**
 * The one-time code after the password (backend V82), for the people it is switched on for.
 *
 * Only a sign-in with the server ever asks for it. A session already on the tablet, offline work and
 * its delivery know nothing of it.
 */

const LENGTH = 6

/** The code as typed with a Persian, Arabic or Latin keyboard, or null while it is not one. */
export function readSignInCode(typed: string): string | null {
  const digits = normalizeEnrollmentCode(typed)
  return new RegExp(`^\\d{${LENGTH}}$`).test(digits) ? digits : null
}

/** The server no longer waits for this sign-in's code: the password has to be typed again. */
export function signInCodeEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'OTP_ENDED'
}

/** Whole seconds until `deadline`, both on `performance.now()`: the tablet's own clock may be wrong or be set meanwhile. */
export function secondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

/** «۱:۰۵» */
export function countdown(seconds: number): string {
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return text.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])
}
