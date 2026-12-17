import { useEffect, useRef } from 'react'
import { notifyUnsavedChanged, registerUnsavedGuard } from '@/services/navigation/backNavigation'

/**
 * While {@code dirty}, the back button asks before leaving this page
 * (services/navigation/backNavigation.ts). Pass false for a read-only view.
 */
export function useUnsavedChangesGuard(dirty: boolean): void {
  const current = useRef(dirty)
  current.current = dirty
  useEffect(() => registerUnsavedGuard(() => current.current), [])
  useEffect(() => { notifyUnsavedChanged() }, [dirty])
}
