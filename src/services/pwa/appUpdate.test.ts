import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyAppUpdate,
  isAppUpdateReady,
  markAppUpdateReady,
  registerAppUpdate,
  resetAppUpdateForTests,
  subscribeAppUpdate
} from '@/services/pwa/appUpdate'
import { isFillRoute } from '@/hooks/useOfflineSessionGuard'

/** Issue P-14: a downloaded build is offered, and applied only on request. */
describe('waiting app update', () => {
  beforeEach(() => resetAppUpdateForTests())

  it('announces a waiting worker to every subscriber', () => {
    const seen: boolean[] = []
    const stop = subscribeAppUpdate(ready => seen.push(ready))
    expect(isAppUpdateReady()).toBe(false)

    markAppUpdateReady()

    expect(isAppUpdateReady()).toBe(true)
    expect(seen).toEqual([true])
    stop()
    markAppUpdateReady()
    expect(seen).toEqual([true])
  })

  it('activates the waiting worker and reloads only when asked', async () => {
    const update = vi.fn(async () => undefined)
    registerAppUpdate(update)
    markAppUpdateReady()
    expect(update).not.toHaveBeenCalled()

    await applyAppUpdate()

    expect(update).toHaveBeenCalledWith(true)
  })

  it('does nothing before the worker is registered', async () => {
    await expect(applyAppUpdate()).resolves.toBeUndefined()
  })

  it('is not offered on a page that holds an editor', () => {
    // AppUpdateNotice hides itself on these routes.
    expect(isFillRoute('/logsheets/local-1')).toBe(true)
    expect(isFillRoute('/forms/new/12')).toBe(true)
    expect(isFillRoute('/forms/local-9')).toBe(true)
    expect(isFillRoute('/logsheets/active')).toBe(false)
    expect(isFillRoute('/forms')).toBe(false)
    expect(isFillRoute('/forms/history')).toBe(false)
  })
})
