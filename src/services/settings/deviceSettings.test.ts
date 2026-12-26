import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@/services/storage/db'
import { withDeviceSettings } from '@/services/settings/deviceSettings'
import type { AppSettings } from '@/types'

/** Issue S-29: a Settings page left open must not write back what the server has since changed. */
it('changes the device’s own choices and nothing the server owns', () => {
  const stored: AppSettings = {
    ...DEFAULT_SETTINGS,
    serverUrl: 'https://old', syncIntervalMs: 30_000,
    nfcStrictSerialMatch: true, nfcManualEntryEnabled: false, imageAnnotationEnabled: false,
    offlineSessionLimit: { enabled: true, hours: 8 } as unknown as AppSettings['offlineSessionLimit'],
    excuseReasons: [{ code: 'WEATHER', label: 'شرایط جوی', needsComment: false }]
  }
  // What a page opened before the refresh still holds, handed over whole.
  const staleForm = {
    ...DEFAULT_SETTINGS, serverUrl: 'https://new', syncIntervalMs: 60_000, screenOrientation: 'landscape',
    nfcStrictSerialMatch: false, nfcManualEntryEnabled: true, offlineSessionLimit: undefined, excuseReasons: undefined
  } as AppSettings

  const saved = withDeviceSettings({ ...stored, addedLater: 1 } as AppSettings, staleForm)

  expect(saved).toEqual({
    ...stored, addedLater: 1, serverUrl: 'https://new', syncIntervalMs: 60_000, screenOrientation: 'landscape'
  })
})
