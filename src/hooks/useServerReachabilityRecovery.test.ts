import { describe, expect, it, vi } from 'vitest'
import { attemptReachabilityRecovery } from './useServerReachabilityRecovery'
import { recoveryProbeDelayMs } from '@/services/api/serverProbe'

// Backend roadmap §62, invariant 6: a server believed down must be asked again, or every
// server-only action stays disabled — and new rounds stay unpulled — after it returns.
describe('recoveryProbeDelayMs', () => {
  it('asks soon, then backs off to once a minute', () => {
    expect(recoveryProbeDelayMs(0)).toBe(15_000)
    expect(recoveryProbeDelayMs(1)).toBe(30_000)
    expect(recoveryProbeDelayMs(2)).toBe(60_000)
    expect(recoveryProbeDelayMs(50)).toBe(60_000)
    expect(recoveryProbeDelayMs(-1)).toBe(15_000)
  })
})

describe('attemptReachabilityRecovery', () => {
  it('turns the flag back on when the server answers healthy', async () => {
    const setReachable = vi.fn()
    const recovered = await attemptReachabilityRecovery({
      probe: async () => true, reachable: () => false, setReachable
    })
    expect(recovered).toBe(true)
    expect(setReachable).toHaveBeenCalledWith(true)
  })

  it('never writes false — only a real request may say the server is down', async () => {
    const setReachable = vi.fn()
    expect(await attemptReachabilityRecovery({ probe: async () => false, reachable: () => false, setReachable })).toBe(false)
    expect(await attemptReachabilityRecovery({ probe: () => Promise.reject(new Error('net')), reachable: () => false, setReachable })).toBe(false)
    expect(setReachable).not.toHaveBeenCalled()
  })

  it('leaves the flag alone when a request already changed it while the probe was out', async () => {
    const setReachable = vi.fn()
    // A request succeeded meanwhile (true), or connectivity was reset by an online/offline event (null).
    expect(await attemptReachabilityRecovery({ probe: async () => true, reachable: () => true, setReachable })).toBe(false)
    expect(await attemptReachabilityRecovery({ probe: async () => true, reachable: () => null, setReachable })).toBe(false)
    expect(setReachable).not.toHaveBeenCalled()
  })
})
