import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, db } from '@/services/storage/db'
import { getSettings, saveSettings } from '@/services/storage'
import { captureQuality, normalizeCaptureQuality, STANDARD_QUALITY } from './captureQuality'
import { withDeviceSettings } from './deviceSettings'

describe('the capture quality a site chooses', () => {
  beforeEach(async () => { if (!db.isOpen()) await db.open() })
  afterEach(async () => { vi.restoreAllMocks(); await db.settings.clear() })

  it('is today’s quality until a server says otherwise', async () => {
    expect(await captureQuality()).toEqual(STANDARD_QUALITY)
    expect(normalizeCaptureQuality(undefined)).toBeUndefined()
  })

  it('takes each kind by itself, and a level it does not know as the usual one', () => {
    expect(normalizeCaptureQuality({ photo: 'HIGH', video: 'LOW', audio: 'ULTRA' }))
      .toEqual({ photo: 'HIGH', video: 'LOW', audio: 'STANDARD' })
    expect(normalizeCaptureQuality({ photo: 'HIGH' })).toEqual({ photo: 'HIGH', video: 'STANDARD', audio: 'STANDARD' })
  })

  it('is the last one received, and survives a save on the settings page', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, captureQuality: { photo: 'HIGH', video: 'STANDARD', audio: 'LOW' } })
    await saveSettings(withDeviceSettings(await getSettings(), DEFAULT_SETTINGS))
    expect(await captureQuality()).toEqual({ photo: 'HIGH', video: 'STANDARD', audio: 'LOW' })
  })

  it('never stops a capture because the settings could not be read', async () => {
    vi.spyOn(db.settings, 'get').mockRejectedValue(new Error('closed'))
    expect(await captureQuality()).toEqual(STANDARD_QUALITY)
  })
})
