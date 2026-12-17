/**
 * What the Android back button (and the browser's back) does inside the app.
 *
 * <h2>The rule, in order</h2>
 *
 * | Where the operator is            | Back does                                   |
 * |----------------------------------|---------------------------------------------|
 * | a dialog, menu or picker is open | closes the top one                          |
 * | a page with unsaved input        | asks before leaving («تغییرات ذخیره‌نشده») |
 * | an inner page                    | goes to the previous page                   |
 * | the home page or the login page  | leaves the app                              |
 *
 * Decided here, once, by {@link decideBack}; carried out by `BackNavigationController` — through
 * `MainActivity` in the packaged app and through browser history in a PWA.
 *
 * <h2>Why an overlay is closed with Escape</h2>
 *
 * Every dialog, drawer, menu and select in the app is an MUI `Modal`, and every one already
 * closes on Escape through its own `onClose` — including the ones that refuse while they are
 * saving (`disableEscapeKeyDown`, or `onClose` withheld) and the asset form that asks before it
 * discards typed values. Sending the top modal an Escape reuses exactly that behaviour, so a new
 * dialog needs no back-button wiring and cannot be closed by back in a way its own close forbids.
 */

export type BackAction = 'close-overlay' | 'confirm-leave' | 'navigate-back' | 'exit'

/** Pages where back leaves the app: the root of everything the operator can reach. */
export const EXIT_PATHS: readonly string[] = ['/', '/login']

export interface BackState {
  /** A dialog, drawer, menu or picker is open. */
  overlayOpen: boolean
  /** A page registered unsaved input with {@link registerUnsavedGuard}. */
  unsaved: boolean
  pathname: string
}

export function decideBack(state: BackState): BackAction {
  if (state.overlayOpen) return 'close-overlay'
  if (state.unsaved) return 'confirm-leave'
  if (isExitPath(state.pathname)) return 'exit'
  return 'navigate-back'
}

export function isExitPath(pathname: string): boolean {
  const path = normalise(pathname)
  return EXIT_PATHS.includes(path)
}

/**
 * Where back goes when there is no earlier page to return to — the app was opened straight onto
 * a round, say, after a reload. The page's place in the menu, never a page the operator did not
 * come from: a round goes to its list, a list to the home page.
 */
export function parentPath(pathname: string): string {
  const parts = normalise(pathname).split('/').filter(Boolean)
  if (parts.length === 0) return '/'
  const [section, second] = parts
  if (section === 'logsheets') {
    if (second === undefined || second === 'active' || second === 'history') return '/'
    return '/logsheets/active'
  }
  if (section === 'forms') {
    if (second === undefined || second === 'history') return '/'
    return '/forms'
  }
  return '/'
}

function normalise(pathname: string): string {
  if (!pathname) return '/'
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return trimmed || '/'
}

// ── unsaved input ──────────────────────────────────────────────────────────────────────────

type UnsavedCheck = () => boolean

const unsavedChecks = new Map<number, UnsavedCheck>()
const listeners = new Set<() => void>()
let nextId = 1

/**
 * A page says «I hold input that is not saved yet». Back then asks before leaving the page.
 *
 * @returns the function that removes the guard — call it when the page unmounts
 */
export function registerUnsavedGuard(check: UnsavedCheck): () => void {
  const id = nextId++
  unsavedChecks.set(id, check)
  notify()
  return () => {
    unsavedChecks.delete(id)
    notify()
  }
}

/** Whether any page currently holds unsaved input. A guard that throws counts as unsaved. */
export function hasUnsavedChanges(): boolean {
  for (const check of unsavedChecks.values()) {
    try {
      if (check()) return true
    } catch {
      return true
    }
  }
  return false
}

/** Called by a guard's owner when its answer may have changed. */
export function notifyUnsavedChanged(): void {
  notify()
}

export function onUnsavedChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notify(): void {
  for (const listener of [...listeners]) listener()
}

// ── overlays ───────────────────────────────────────────────────────────────────────────────

/** The smallest piece of the DOM the overlay helpers read, so a test can pass a fake. */
export interface OverlayHost {
  querySelectorAll(selector: string): ArrayLike<OverlayElement>
}

export interface OverlayElement {
  classList: { contains(name: string): boolean }
  getAttribute(name: string): string | null
  dispatchEvent(event: Event): boolean
}

/**
 * The modal on top, or null. MUI marks a closed but kept-mounted modal (the mobile menu)
 * `MuiModal-hidden`, and a modal under another one `aria-hidden="true"`; the last one left in
 * document order is the newest, because each opens into a portal appended to the body.
 */
export function topOverlay(host: OverlayHost): OverlayElement | null {
  const open = Array.from(host.querySelectorAll('.MuiModal-root'))
    .filter(el => !el.classList.contains('MuiModal-hidden') && el.getAttribute('aria-hidden') !== 'true')
  return open.length > 0 ? open[open.length - 1] : null
}

/**
 * Asks the top modal to close, exactly as Escape would. Returns whether one was open — even if
 * it declined to close (it is saving), the back press was its, not the page's.
 */
export function closeTopOverlay(host: OverlayHost, makeEscape: () => Event): boolean {
  const top = topOverlay(host)
  if (!top) return false
  top.dispatchEvent(makeEscape())
  return true
}

export function escapeKeyEvent(): Event {
  return new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })
}
