/**
 * The browser half of the back button: how a PWA gets to decide what back does at all.
 *
 * In Chrome (an installed PWA included) back is history: it pops an entry and the page only
 * hears about it afterwards, as `popstate`. So while there is something back should close or ask
 * about — an open dialog or menu, a page with unsaved input — one extra entry, the **guard**, sits
 * on top of history at the same URL. Back pops the guard instead of the page, this class hears
 * the `popstate` and hands it to {@link BackHistoryGuardOptions.onIntercept}; the page itself has
 * not moved. When nothing needs guarding any more the guard is taken off again, silently, so the
 * next back is an ordinary one.
 *
 * The packaged app does not use this: `MainActivity` hands the native back button to
 * `BackNavigationController` directly, and history is left alone.
 *
 * React Router hears every one of these pops too. The guard copies the router's own state, so a
 * pop between a guard and the entry below it is a move to the same location at the same index:
 * the router re-renders the page it already shows and changes nothing.
 */

export const GUARD_KEY = '__mfdcsBackGuard'

export interface HistoryLike {
  readonly state: unknown
  pushState(data: unknown, unused: string, url?: string | null): void
  back(): void
}

export interface BackHistoryGuardOptions {
  history: HistoryLike
  /** Whether back should be intercepted right now. */
  needsGuard: () => boolean
  /** Back was pressed while guarded. The page has not moved. */
  onIntercept: () => void
}

export function isGuardState(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as Record<string, unknown>)[GUARD_KEY] === true
}

export class BackHistoryGuard {
  private readonly history: HistoryLike
  private readonly needsGuard: () => boolean
  private readonly onIntercept: () => void
  /** Pops this class caused itself, still to arrive. */
  private ownPops = 0
  /** What to do once the guard is off, for a confirmed «leave». */
  private afterOwnPop: (() => void) | null = null
  private onGuard: boolean

  constructor(options: BackHistoryGuardOptions) {
    this.history = options.history
    this.needsGuard = options.needsGuard
    this.onIntercept = options.onIntercept
    this.onGuard = isGuardState(this.history.state)
  }

  /** Puts the guard on or takes it off, to match {@link BackHistoryGuardOptions.needsGuard}. */
  sync(): void {
    if (this.ownPops > 0) return
    this.onGuard = isGuardState(this.history.state)
    const need = this.needsGuard()
    if (need && !this.onGuard) {
      const base = typeof this.history.state === 'object' && this.history.state !== null
        ? this.history.state as Record<string, unknown> : {}
      this.history.pushState({ ...base, [GUARD_KEY]: true }, '')
      this.onGuard = true
    } else if (!need && this.onGuard) {
      this.popOwn()
    }
  }

  /** To be called on every `popstate`. */
  handlePopState(): void {
    const wasOnGuard = this.onGuard
    this.onGuard = isGuardState(this.history.state)
    if (this.ownPops > 0) {
      this.ownPops--
      const after = this.afterOwnPop
      this.afterOwnPop = null
      if (after) after()
      else this.sync()
      return
    }
    if (this.onGuard) {
      // Back from a later page landed on a guard left behind when that page was opened over a
      // dialog. It guards nothing now: step over it, so this press reaches the page below.
      if (!this.needsGuard()) this.popOwn()
      return
    }
    if (wasOnGuard) {
      this.onIntercept()
      this.sync()
    }
  }

  /**
   * Leaves the page past the guard: the operator confirmed leaving unsaved input. The guard is
   * popped first, silently, and {@code navigate} runs once that pop has landed.
   */
  leave(navigate: () => void): void {
    if (isGuardState(this.history.state)) {
      this.afterOwnPop = navigate
      this.popOwn()
    } else {
      navigate()
    }
  }

  private popOwn(): void {
    this.ownPops++
    this.history.back()
  }
}
