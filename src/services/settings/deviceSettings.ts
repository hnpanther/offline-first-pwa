import type { AppSettings } from '@/types'

/** What this device decides for itself. Everything else in the settings row is the server's. */
export type DeviceOwnedSettings = Pick<AppSettings, 'serverUrl' | 'syncIntervalMs' | 'screenOrientation'>

/**
 * The settings row after a save on the Settings page: the stored row, with only the device's own
 * choices changed (issue S-29).
 *
 * It used to be the page's form with the server's values put back one by one, so each new server
 * setting had to be remembered in that list. Two were not: the offline-session limit and the excuse
 * reasons. A page left open across a refresh could then write an older limit over the one an
 * administrator had just set. Built from the stored row, a setting added later is safe without
 * anybody remembering it.
 */
export function withDeviceSettings(stored: AppSettings, device: DeviceOwnedSettings): AppSettings {
  return {
    ...stored,
    serverUrl: device.serverUrl,
    syncIntervalMs: device.syncIntervalMs,
    screenOrientation: device.screenOrientation
  }
}
