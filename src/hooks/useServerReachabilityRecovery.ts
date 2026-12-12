import { useEffect } from 'react'
import { useAppStore } from '@/store'
import { resolveBaseUrl } from '@/services/api/client'
import { probeServer, recoveryProbeDelayMs } from '@/services/api/serverProbe'
import { getSettings } from '@/services/storage'

/**
 * Turns `serverReachable` back to true when the site server answers again (backend roadmap §62,
 * invariant 6: every server-only action recovers when the server returns).
 *
 * Runs only while the device has a network and the flag is `false`. It asks `/api/health` — the
 * same address a request would use, no credentials, no state — on `recoveryProbeDelayMs`, and on a
 * healthy answer sets the flag to `true`. That is all it does: the inbox refresh, the device watch
 * and every disabled button already react to the flag. It never sets the flag to `false`; only a
 * real request does that, so a slow probe cannot paint a working server as down.
 *
 * Setting the flag to `true` has one consequence beyond buttons: an access token past its expiry is
 * then enforced (`isSessionValid`). That is the same thing the first successful request after the
 * outage would do, and the same rule a server reachable all along applies.
 *
 * Not while the page is hidden: a tablet asleep in a pocket should not keep the radio busy. The
 * moment it becomes visible again it asks.
 */
/**
 * One recovery probe. Returns true when it turned the flag back to `true`.
 *
 * Only the false → true edge is ever written: a request that failed meanwhile has already said
 * otherwise, and a request that succeeded meanwhile has already done this.
 */
export async function attemptReachabilityRecovery(deps: {
  probe: () => Promise<boolean>
  reachable: () => boolean | null
  setReachable: (value: boolean) => void
}): Promise<boolean> {
  let ok = false
  try {
    ok = await deps.probe()
  } catch {
    ok = false
  }
  if (!ok || deps.reachable() !== false) return false
  deps.setReachable(true)
  return true
}

export function useServerReachabilityRecovery(): void {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)

  useEffect(() => {
    if (!isOnline || serverReachable !== false) return
    let disposed = false
    let attempt = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()

    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void probe(), recoveryProbeDelayMs(attempt))
    }

    const probe = async () => {
      if (disposed) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const recovered = await attemptReachabilityRecovery({
        probe: async () => {
          const { serverUrl } = await getSettings()
          return probeServer(resolveBaseUrl(serverUrl), { signal: controller.signal })
        },
        reachable: () => (disposed ? null : useAppStore.getState().serverReachable),
        setReachable: value => useAppStore.getState().setServerReachable(value)
      })
      if (disposed || recovered || useAppStore.getState().serverReachable !== false) return
      attempt++
      schedule()
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        void probe()
      }
    }

    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isOnline, serverReachable])
}
