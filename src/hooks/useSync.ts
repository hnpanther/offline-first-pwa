import { useEffect, useCallback } from 'react'
import { syncManager, type SyncEvent } from '@/services/sync'
import { cleanupLocalLogSheets } from '@/services/sync/cleanupLogSheets'
import { cleanupLocalFormSubmissions } from '@/services/sync/cleanupFormSubmissions'
import { purgeOrphanEditorRecovery } from '@/services/storage/editorRecovery'
import { expireLookups } from '@/services/lookups/lookupStore'
import { pullAndMergeInbox } from '@/hooks/useInboxSync'
import { useAppStore } from '@/store'
import { getSettings } from '@/services/storage'

export function useSyncManager(): void {
  const setSyncing = useAppStore(s => s.setSyncing)
  const setLastSyncAt = useAppStore(s => s.setLastSyncAt)
  const setPendingCount = useAppStore(s => s.setPendingCount)
  const setFailedCount = useAppStore(s => s.setFailedCount)
  const setRefusedCount = useAppStore(s => s.setRefusedCount)
  const setBlockedCount = useAppStore(s => s.setBlockedCount)
  const setSyncError = useAppStore(s => s.setSyncError)
  const isOnline = useAppStore(s => s.isOnline)
  const authSession = useAppStore(s => s.authSession)

  // Reference lists whose lease ended go now, online or not: the lease exists precisely for the
  // tablet that stays offline (backend roadmap §31). A field reading the store also deletes an
  // expired copy the moment it looks; this covers the device nobody opens a lookup field on.
  useEffect(() => {
    void expireLookups().catch(() => {})
  }, [authSession])

  useEffect(() => {
    if (!isOnline || !authSession) return
    void cleanupLocalLogSheets()
      .then(() => cleanupLocalFormSubmissions())
      .then(() => purgeOrphanEditorRecovery())
      .then(() => {
        setLastSyncAt(Date.now())
      })
  }, [isOnline, authSession, setLastSyncAt])

  useEffect(() => {
    const refreshCount = () => {
      void syncManager.getOwnWorkCounts().then(counts => {
        setPendingCount(counts.waiting)
        setRefusedCount(counts.refused)
        setBlockedCount(counts.blocked)
      })
    }
    const handleEvent = (event: SyncEvent) => {
      switch (event.type) {
        case 'start':
          setSyncing(true)
          if (!event.transient) setSyncError(null)
          if (event.pendingCount != null) setPendingCount(event.pendingCount)
          break
        case 'complete':
          setSyncing(false)
          setLastSyncAt(Date.now())
          setFailedCount(event.failedCount ?? 0)
          refreshCount()
          if ((event.syncedCount ?? 0) > 0 && navigator.onLine) {
            void pullAndMergeInbox(useAppStore.getState().setInbox).catch(() => {})
          }
          break
        case 'error':
          setSyncing(false)
          if (event.transient) {
            setSyncError(null)
          } else {
            setSyncError(event.error ?? 'خطا در همگام‌سازی')
          }
          setFailedCount(event.failedCount ?? 0)
          refreshCount()
          break
        case 'progress':
          if (event.pendingCount != null) setPendingCount(event.pendingCount)
          break
      }
    }

    const unsubscribe = syncManager.subscribe(handleEvent)

    // Signed out before the settings were read: nothing may start again behind the login page.
    let ended = false
    getSettings().then(settings => {
      if (!ended) syncManager.start(settings.syncIntervalMs)
    })

    refreshCount()
    const countInterval = setInterval(refreshCount, 15_000)

    return () => {
      ended = true
      unsubscribe()
      clearInterval(countInterval)
      syncManager.stop()
    }
  }, [setSyncing, setLastSyncAt, setPendingCount, setFailedCount, setRefusedCount, setBlockedCount, setSyncError])
}

export function useManualSync(): () => Promise<void> {
  return useCallback(() => syncManager.sync(), [])
}
