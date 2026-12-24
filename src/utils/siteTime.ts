import { serverNow } from '@/services/clock/serverClock'

/**
 * The site's zone. A deadline and a recorded hour mean the site's clock, never the tablet's: a
 * tablet left on another zone must not store another instant than the one the operator reads.
 */
export const SITE_ZONE = 'Asia/Tehran'

const SITE_FIELDS = new Intl.DateTimeFormat('en-US', {
  timeZone: SITE_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit'
})

/** The site's clock at an instant, written as if it were UTC. */
function siteFieldsAsUtc(epochMs: number): number {
  const part: Record<string, number> = {}
  for (const { type, value } of SITE_FIELDS.formatToParts(new Date(epochMs))) part[type] = Number(value)
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second)
}

/** The instant at which the site's clock shows these fields (`month` counts from 0). */
export function siteEpoch(year: number, month: number, day: number, hour: number, minute: number, second = 0): number {
  const wall = Date.UTC(year, month, day, hour, minute, second)
  // The offset is looked up twice, so an hour beside a clock change takes the offset of its own side.
  const guess = wall - (siteFieldsAsUtc(wall) - wall)
  return wall - (siteFieldsAsUtc(guess) - guess)
}

/** A Date whose device-local fields read as the site's clock — what a calendar widget draws. */
export function toSiteWallDate(epochMs: number): Date {
  const wall = new Date(siteFieldsAsUtc(epochMs))
  return new Date(
    wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(),
    wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds()
  )
}

/** The instant a calendar widget's Date stands for, its fields being the site's clock. */
export function fromSiteWallDate(wall: Date): number {
  return siteEpoch(
    wall.getFullYear(), wall.getMonth(), wall.getDate(),
    wall.getHours(), wall.getMinutes(), wall.getSeconds()
  )
}

/** Midnight that opened the site's day containing this instant. */
export function startOfSiteDay(epochMs: number): number {
  const day = new Date(siteFieldsAsUtc(epochMs))
  return siteEpoch(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, 0)
}

/** «Now» as a calendar widget should draw it. */
export function siteNowWallDate(): Date {
  return toSiteWallDate(serverNow())
}
