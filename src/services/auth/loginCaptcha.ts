import { ApiError } from '@/services/api/client'
import { fetchLoginCaptcha } from '@/services/api'
import type { LoginCaptcha } from '@/types/auth'

/**
 * The picture before the password (backend V86), where the site asks tablets for one.
 *
 * Only a sign-in with the server knows of it. A session already on the tablet, offline work and its
 * delivery never ask for a picture, and nothing of it is stored.
 */

/** The picture to answer, or null where none is asked: the setting is off, or the server is older. */
export async function loadLoginCaptcha(ask: () => Promise<LoginCaptcha> = fetchLoginCaptcha): Promise<LoginCaptcha | null> {
  try {
    const answer = await ask()
    return answer.required && answer.captchaId && answer.image ? answer : null
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) return null
    throw error
  }
}

/** Asked for again a little before the server forgets it, on `performance.now()`: the tablet's clock may be wrong. */
export function isCaptchaStale(captcha: LoginCaptcha, shownAt: number, now: number): boolean {
  return now - shownAt > ((captcha.validSeconds ?? 300) - 15) * 1000
}
