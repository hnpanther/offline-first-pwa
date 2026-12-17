import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'
import {
  closeTopOverlay,
  decideBack,
  escapeKeyEvent,
  hasUnsavedChanges,
  isExitPath,
  onUnsavedChanged,
  parentPath,
  topOverlay
} from '@/services/navigation/backNavigation'
import { BackHistoryGuard } from '@/services/navigation/backHistoryGuard'
import { isNativeApp } from '@/services/device/nativeApp'

/** What `MainActivity` calls on the native back button. Answers `"exit"` or `"handled"`. */
const NATIVE_HOOK = '__mfdcsHandleBack'

/**
 * Carries out `decideBack` (services/navigation/backNavigation.ts): closes the top dialog or menu,
 * asks before leaving unsaved input, goes back a page, or lets the app close on the home page.
 *
 * Two ways in. The packaged app's `MainActivity` calls {@link NATIVE_HOOK} and closes the app
 * only when it answers `exit`. In a browser, back is history, so `BackHistoryGuard` keeps one
 * guard entry while something needs intercepting; a back that reaches a page is the browser's
 * own, and on the home page it leaves the installed PWA as it always did.
 */
export function BackNavigationController() {
  const navigate = useNavigate()
  const location = useLocation()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const pathname = useRef(location.pathname)
  pathname.current = location.pathname
  // `useNavigate` hands out a new function on every route change. Held in a ref, so the handlers
  // below stay one function each and the history guard is not torn down and rebuilt — losing
  // count of its own pending pops — on every navigation.
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  /** While the operator has chosen to leave unsaved input, nothing is guarded. */
  const leaving = useRef(false)
  const guard = useRef<BackHistoryGuard | null>(null)

  const goBack = useCallback(() => {
    const idx = (window.history.state as { idx?: unknown } | null)?.idx
    if (typeof idx === 'number' && idx > 0) navigateRef.current(-1)
    else navigateRef.current(parentPath(pathname.current), { replace: true })
  }, [])

  const handleBack = useCallback((): 'exit' | 'handled' => {
    const action = decideBack({
      overlayOpen: topOverlay(document) !== null,
      unsaved: !leaving.current && hasUnsavedChanges(),
      pathname: pathname.current
    })
    switch (action) {
      case 'close-overlay':
        closeTopOverlay(document, escapeKeyEvent)
        return 'handled'
      case 'confirm-leave':
        setConfirmOpen(true)
        return 'handled'
      case 'navigate-back':
        goBack()
        return 'handled'
      case 'exit':
        return 'exit'
    }
  }, [goBack])

  // The packaged app: the native button asks, and closes the app only on «exit».
  useEffect(() => {
    if (!isNativeApp()) return
    const w = window as unknown as Record<string, unknown>
    w[NATIVE_HOOK] = handleBack
    return () => { delete w[NATIVE_HOOK] }
  }, [handleBack])

  // A browser: one guard entry on top of history while back has something to close or ask.
  useEffect(() => {
    if (isNativeApp()) return
    const instance = new BackHistoryGuard({
      history: window.history,
      needsGuard: () => topOverlay(document) !== null || (!leaving.current && hasUnsavedChanges()),
      onIntercept: () => { handleBack() }
    })
    guard.current = instance
    let timer: ReturnType<typeof setTimeout> | undefined
    // Batched: a dialog opening or closing is a burst of mutations, and the closing one stays in
    // the DOM for its exit transition. Re-checking once the burst settles avoids pushing a guard
    // for a dialog that is already on its way out.
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => instance.sync(), 300)
    }
    const onPop = () => instance.handlePopState()
    window.addEventListener('popstate', onPop)
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-hidden'] })
    const stopUnsaved = onUnsavedChanged(schedule)
    schedule()
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('popstate', onPop)
      observer.disconnect()
      stopUnsaved()
      guard.current = null
    }
  }, [handleBack])

  // A browser opened straight onto an inner page (a reload, a shortcut) has nothing behind it,
  // so the first back would close the PWA. Put the home page underneath, once, so back reaches
  // home first — the same place the packaged app's fallback goes.
  useEffect(() => {
    if (isNativeApp()) return
    const start = window.location.pathname + window.location.search + window.location.hash
    const state = window.history.state as { idx?: unknown } | null
    if (isExitPath(window.location.pathname) || (typeof state?.idx === 'number' && state.idx > 0)) return
    window.history.replaceState({ usr: null, key: 'home', idx: 0 }, '', '/')
    window.history.pushState({ usr: null, key: 'start', idx: 1 }, '', start)
  }, [])

  // A new page starts unguarded: the leave the operator confirmed was for the page they left.
  useEffect(() => {
    leaving.current = false
  }, [location.pathname])

  const stay = () => setConfirmOpen(false)
  const leave = () => {
    setConfirmOpen(false)
    leaving.current = true
    if (guard.current) guard.current.leave(goBack)
    else goBack()
  }

  return (
    <Dialog open={confirmOpen} onClose={stay} dir="rtl" maxWidth="xs" fullWidth>
      <DialogTitle>تغییرات ذخیره‌نشده</DialogTitle>
      <DialogContent>
        <DialogContentText>
          اطلاعاتی که در این صفحه وارد کرده‌اید هنوز ذخیره نشده است. اگر خارج شوید ممکن است از دست برود.
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={leave} color="error">خروج بدون ذخیره</Button>
        <Button onClick={stay} variant="contained" autoFocus>ماندن در صفحه</Button>
      </DialogActions>
    </Dialog>
  )
}
