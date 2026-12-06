/**
 * The waiting service worker, and the one way to activate it (issue P-14).
 *
 * The worker is registered in prompt mode: a new build downloads in the background and waits,
 * so a deploy never reloads an open editor. On its own it activates only when every window of
 * the installation is closed, which an installed Android app rarely is — a tablet could run an
 * old build indefinitely. `AppUpdateNotice` offers the update on pages that hold no editor.
 */
type ApplyUpdate = (reloadPage?: boolean) => Promise<void>

let applyUpdate: ApplyUpdate | null = null
let ready = false
const listeners = new Set<(ready: boolean) => void>()

/** Called once by `main.tsx` with the function `registerSW` returned. */
export function registerAppUpdate(apply: ApplyUpdate): void {
  applyUpdate = apply
}

/** Called from `registerSW`'s `onNeedRefresh`: a newer build is installed and waiting. */
export function markAppUpdateReady(): void {
  ready = true
  listeners.forEach(listener => listener(true))
}

export function isAppUpdateReady(): boolean {
  return ready
}

export function subscribeAppUpdate(listener: (ready: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Activates the waiting worker and reloads this window. Saved work is in IndexedDB and
 * unsaved editor input has its own recovery rows, so the reload loses nothing that was saved.
 */
export async function applyAppUpdate(): Promise<void> {
  if (!applyUpdate) return
  await applyUpdate(true)
}

/** Test seam: forget the registration and the ready flag. */
export function resetAppUpdateForTests(): void {
  applyUpdate = null
  ready = false
  listeners.clear()
}
