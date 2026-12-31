import { getSettings } from '@/services/storage'
import type { CaptureQuality, CaptureQualityLevel } from '@/types'

/**
 * How finely a photo, a video and a voice recording are captured (backend roadmap §87). The levels are
 * the site's, last received on bootstrap and used offline; what each means in pixels and bits is this
 * app's (`mediaCapture.ts`). They are read when a capture starts, so nothing already saved changes.
 */
export const STANDARD_QUALITY: CaptureQuality = { photo: 'STANDARD', video: 'STANDARD', audio: 'STANDARD' }

const isLevel = (value: unknown): value is CaptureQualityLevel => value === 'LOW' || value === 'STANDARD' || value === 'HIGH'

/** What the server sent, or undefined when it sent nothing: the device then keeps what it has. */
export function normalizeCaptureQuality(raw: unknown): CaptureQuality | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const sent = raw as Record<string, unknown>
  // A level newer than this app is captured as always, never refused.
  const level = (value: unknown): CaptureQualityLevel => (isLevel(value) ? value : 'STANDARD')
  return { photo: level(sent.photo), video: level(sent.video), audio: level(sent.audio) }
}

/** The levels in force now. Never fails: evidence is captured whatever the settings row says. */
export async function captureQuality(): Promise<CaptureQuality> {
  try {
    return normalizeCaptureQuality((await getSettings()).captureQuality) ?? STANDARD_QUALITY
  } catch {
    return STANDARD_QUALITY
  }
}
