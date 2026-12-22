import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncManager } from '@/services/sync'

/** A saved interval used to wait for the next app start, and nothing on the screen said so. */
describe('changing the sync interval', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.stubGlobal('navigator', { onLine: true })
  })
  afterEach(() => {
    syncManager.stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('moves the running timer to the new interval at once', () => {
    const pass = vi.spyOn(syncManager, 'sync').mockResolvedValue()
    syncManager.start(60_000)
    pass.mockClear()

    syncManager.changeInterval(10_000)
    vi.advanceTimersByTime(30_000)

    expect(pass).toHaveBeenCalledTimes(3)
  })

  it('does not start a loop that is stopped', () => {
    const pass = vi.spyOn(syncManager, 'sync').mockResolvedValue()
    syncManager.changeInterval(10_000)
    vi.advanceTimersByTime(60_000)
    expect(pass).not.toHaveBeenCalled()
  })
})
