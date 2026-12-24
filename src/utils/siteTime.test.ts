import { afterEach, describe, expect, it } from 'vitest'
import { parseDateTimeEpoch } from './dateTimeValue'
import { fromSiteWallDate, siteEpoch, startOfSiteDay, toSiteWallDate } from './siteTime'

const deviceZone = process.env.TZ
const TEN_IN_TEHRAN = Date.parse('2026-12-24T10:00:00+03:30')

afterEach(() => {
  if (deviceZone === undefined) delete process.env.TZ
  else process.env.TZ = deviceZone
})

describe.each(['Asia/Tokyo', 'Asia/Tehran', 'UTC', 'America/Los_Angeles'])('a tablet set to %s', zone => {
  it('draws the site clock and reads it back as the same instant', () => {
    process.env.TZ = zone
    const drawn = toSiteWallDate(TEN_IN_TEHRAN)
    expect([drawn.getFullYear(), drawn.getMonth(), drawn.getDate(), drawn.getHours(), drawn.getMinutes()])
      .toEqual([2026, 11, 24, 10, 0])
    expect(fromSiteWallDate(drawn)).toBe(TEN_IN_TEHRAN)
  })

  it('stores two hours later when two hours later is picked', () => {
    process.env.TZ = zone
    expect(fromSiteWallDate(new Date(2026, 11, 24, 12, 0))).toBe(TEN_IN_TEHRAN + 2 * 3_600_000)
  })

  it('crosses the site midnight, not its own', () => {
    process.env.TZ = zone
    const drawn = toSiteWallDate(Date.parse('2026-12-24T00:05:00+03:30'))
    expect([drawn.getDate(), drawn.getHours(), drawn.getMinutes()]).toEqual([24, 0, 5])
  })

  it('starts «today» at the site midnight', () => {
    process.env.TZ = zone
    const midnight = Date.parse('2026-12-24T00:00:00+03:30')
    expect(startOfSiteDay(midnight)).toBe(midnight)
    expect(startOfSiteDay(TEN_IN_TEHRAN)).toBe(midnight)
    expect(startOfSiteDay(midnight - 1)).toBe(midnight - 24 * 3_600_000)
  })

  it("reads the panel's wall time as the site clock", () => {
    process.env.TZ = zone
    expect(parseDateTimeEpoch('2026-12-24T10:00')).toBe(TEN_IN_TEHRAN)
    expect(parseDateTimeEpoch('2026-13-24T10:00')).toBeNull()
  })
})

it('uses the summer time Tehran kept until 1401', () => {
  expect(siteEpoch(2021, 6, 1, 12, 0)).toBe(Date.parse('2021-07-01T12:00:00+04:30'))
  expect(siteEpoch(2021, 11, 1, 12, 0)).toBe(Date.parse('2021-12-01T12:00:00+03:30'))
})
