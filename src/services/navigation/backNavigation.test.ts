import { describe, expect, it } from 'vitest'
import {
  closeTopOverlay,
  decideBack,
  hasUnsavedChanges,
  isExitPath,
  onUnsavedChanged,
  parentPath,
  registerUnsavedGuard,
  topOverlay,
  type OverlayElement
} from './backNavigation'
import { BackHistoryGuard, GUARD_KEY, isGuardState, type HistoryLike } from './backHistoryGuard'

describe('decideBack — the five cases, in their order', () => {
  it('an open dialog or menu is closed first, even over unsaved input on the home page', () => {
    expect(decideBack({ overlayOpen: true, unsaved: true, pathname: '/' })).toBe('close-overlay')
  })
  it('unsaved input asks before leaving', () => {
    expect(decideBack({ overlayOpen: false, unsaved: true, pathname: '/forms/abc' })).toBe('confirm-leave')
  })
  it('an inner page goes back', () => {
    expect(decideBack({ overlayOpen: false, unsaved: false, pathname: '/logsheets/active' })).toBe('navigate-back')
    expect(decideBack({ overlayOpen: false, unsaved: false, pathname: '/settings' })).toBe('navigate-back')
  })
  it('home and login leave the app', () => {
    expect(decideBack({ overlayOpen: false, unsaved: false, pathname: '/' })).toBe('exit')
    expect(decideBack({ overlayOpen: false, unsaved: false, pathname: '/login' })).toBe('exit')
    expect(isExitPath('/login/')).toBe(true)
    expect(isExitPath('')).toBe(true)
  })
})

describe('parentPath — where back goes with no earlier page', () => {
  it('a round goes to its list, a list to home', () => {
    expect(parentPath('/logsheets/7f3c')).toBe('/logsheets/active')
    expect(parentPath('/logsheets/active')).toBe('/')
    expect(parentPath('/logsheets/history')).toBe('/')
    expect(parentPath('/forms/new/12')).toBe('/forms')
    expect(parentPath('/forms/abc')).toBe('/forms')
    expect(parentPath('/forms/history')).toBe('/')
    expect(parentPath('/forms')).toBe('/')
    expect(parentPath('/settings')).toBe('/')
    expect(parentPath('/')).toBe('/')
  })
})

describe('unsaved guards', () => {
  it('report while any guard says so, and stop when removed', () => {
    let dirty = false
    let notified = 0
    const stopListening = onUnsavedChanged(() => notified++)
    const remove = registerUnsavedGuard(() => dirty)
    expect(hasUnsavedChanges()).toBe(false)
    dirty = true
    expect(hasUnsavedChanges()).toBe(true)
    remove()
    expect(hasUnsavedChanges()).toBe(false)
    expect(notified).toBe(2)
    stopListening()
  })
  it('a guard that throws counts as unsaved — asking is the safe mistake', () => {
    const remove = registerUnsavedGuard(() => { throw new Error('boom') })
    expect(hasUnsavedChanges()).toBe(true)
    remove()
  })
})

function modal(classes: string[], ariaHidden: string | null = null) {
  const events: Event[] = []
  const el: OverlayElement & { events: Event[] } = {
    events,
    classList: { contains: (name: string) => classes.includes(name) },
    getAttribute: (name: string) => (name === 'aria-hidden' ? ariaHidden : null),
    dispatchEvent: (e: Event) => { events.push(e); return true }
  }
  return el
}

describe('overlays', () => {
  it('the top modal is the last open one; a hidden menu and a covered dialog are skipped', () => {
    const menuClosed = modal(['MuiModal-root', 'MuiModal-hidden'])
    const covered = modal(['MuiModal-root'], 'true')
    const top = modal(['MuiModal-root'])
    const host = { querySelectorAll: () => [menuClosed, covered, top] }
    expect(topOverlay(host)).toBe(top)
    const escape = new Event('keydown')
    expect(closeTopOverlay(host, () => escape)).toBe(true)
    expect(top.events).toEqual([escape])
    expect(covered.events).toEqual([])
  })
  it('nothing open: back is not the overlay\'s', () => {
    const host = { querySelectorAll: () => [modal(['MuiModal-root', 'MuiModal-hidden'])] }
    expect(topOverlay(host)).toBeNull()
    expect(closeTopOverlay(host, () => new Event('keydown'))).toBe(false)
  })
})

/** Browser history, with `back()` delivering its popstate when the test says so. */
class FakeHistory implements HistoryLike {
  entries: unknown[] = [{ idx: 0 }, { idx: 1 }]
  index = 1
  pending = 0
  onPop: () => void = () => {}
  get state() { return this.entries[this.index] }
  pushState(data: unknown) {
    this.entries = this.entries.slice(0, this.index + 1)
    this.entries.push(data)
    this.index++
  }
  back() { this.pending++ }
  /** The hardware back button: the browser pops, then tells the page. */
  press() { this.pending++; this.flush() }
  flush() {
    while (this.pending > 0) {
      this.pending--
      if (this.index > 0) this.index--
      this.onPop()
    }
  }
}

function setup(need: { value: boolean }) {
  const history = new FakeHistory()
  const intercepted: number[] = []
  const guard = new BackHistoryGuard({
    history,
    needsGuard: () => need.value,
    onIntercept: () => intercepted.push(history.index)
  })
  history.onPop = () => guard.handlePopState()
  return { history, guard, intercepted }
}

describe('BackHistoryGuard', () => {
  it('a dialog opens: one guard entry at the same state; back is intercepted and the page stays', () => {
    const need = { value: false }
    const { history, guard, intercepted } = setup(need)
    need.value = true
    guard.sync()
    expect(history.entries).toHaveLength(3)
    expect(isGuardState(history.state)).toBe(true)
    expect(history.state).toMatchObject({ idx: 1, [GUARD_KEY]: true })

    need.value = false // the dialog closes in response to the press
    history.press()
    expect(intercepted).toEqual([1])
    expect(history.index).toBe(1)
    expect(isGuardState(history.state)).toBe(false)
  })

  it('two dialogs: the first press closes one and the guard is put back for the second', () => {
    const need = { value: true }
    const { history, guard, intercepted } = setup(need)
    guard.sync()
    history.press() // still needed after the top one closes
    expect(intercepted).toHaveLength(1)
    expect(isGuardState(history.state)).toBe(true)
    need.value = false
    history.press()
    expect(intercepted).toHaveLength(2)
    expect(history.index).toBe(1)
  })

  it('a dialog closed by its own button takes the guard off silently — the next back is a page back', () => {
    const need = { value: true }
    const { history, guard, intercepted } = setup(need)
    guard.sync()
    need.value = false
    guard.sync()
    history.flush()
    expect(history.index).toBe(1)
    expect(intercepted).toEqual([])
    history.press()
    expect(history.index).toBe(0)
    expect(intercepted).toEqual([])
  })

  it('guarding twice pushes one entry', () => {
    const need = { value: true }
    const { history, guard } = setup(need)
    guard.sync()
    guard.sync()
    expect(history.entries).toHaveLength(3)
  })

  it('a confirmed leave pops the guard first, then navigates — once', () => {
    const need = { value: true }
    const { history, guard } = setup(need)
    guard.sync()
    let navigated = 0
    need.value = false // the operator chose «خروج بدون ذخیره»
    guard.leave(() => { navigated++ })
    expect(navigated).toBe(0)
    history.flush()
    expect(navigated).toBe(1)
    expect(history.index).toBe(1)
  })

  it('a stale guard reached by back from a later page is stepped over', () => {
    const need = { value: true }
    const { history, guard, intercepted } = setup(need)
    guard.sync() // guard at index 2
    history.pushState({ idx: 2 }) // the router opened another page over the dialog
    need.value = false
    history.press() // back from that page lands on the stale guard…
    expect(history.index).toBe(1) // …and goes straight through to the page below it
    expect(intercepted).toEqual([])
  })
})
