import { readPullScope, commitPull, sameScope, type PullScope } from '@/services/sync/pullScope'
import { useCallback, useEffect } from 'react'
import { requiredFromBundles, syncRequiredLookups } from '@/services/lookups/lookupSync'
import { pullInbox } from '@/services/sync/pullInbox'
import { ensureSessionUserId } from '@/services/auth/sessionContext'
import { mergeInboxIntoLocalSheets } from '@/services/sync/logSheetSync'
import { markBeforeServerRead } from '@/services/sync/deliveryOrder'
import { syncManager } from '@/services/sync'
import { pullBootstrapIfStale, waitForBootstrapInFlight } from '@/services/sync/pullBootstrap'
import { pullFillableForms } from '@/services/sync/formCatalogSync'
import { pullAssetDirectories } from '@/services/forms/formAssetDirectory'
import { pullOwnFormHistory } from '@/services/sync/formHistorySync'
import { loadRequiredFormLookups, loginLookupLease } from '@/services/forms/formLookups'
import { saveInboxSnapshot, loadInboxSnapshot } from '@/services/storage/inboxCache'
import { useAppStore } from '@/store'
import { isTransientNetworkError } from '@/utils/networkError'
import { canReachServer } from '@/utils/connectivity'
import { t } from '@/i18n'

const BOOTSTRAP_STALE_MS = 60 * 60 * 1000

type SetInbox = ReturnType<typeof useAppStore.getState>['setInbox']

async function applyInboxSnapshot(setInbox: SetInbox): Promise<boolean> {
  const scope = await readPullScope()
  const snap = await loadInboxSnapshot()
  if (!snap || !scope.token || !sameScope(scope, await readPullScope())) return false
  setInbox(snap.assigned, snap.available, snap.teamOpen ?? [], snap.lastSyncAt)
  return true
}

/**
 * Pull inbox from server, merge into local sheets, and update store snapshot.
 *
 * The merge is skipped entirely when the session has no resolved user id.
 * `shouldPreserveLocalFormData` returns false for a null id, so merging in that state would
 * treat every local sheet as somebody else's and overwrite the operator's typed values with
 * the server's empty ones. Displaying the lists is still safe — they are read-only — so the
 * app stays usable while the binding heals.
 */
export async function pullAndMergeInbox(setInbox: SetInbox): Promise<void> {
  const scope = await readPullScope()
  if (!scope.token) return
  if (!scope.user) {
    await ensureSessionUserId()
    const bound = await readPullScope()
    if (!bound.user || bound.token !== scope.token) return
    scope.user = bound.user
  }
  if (flight && sameScope(flight.scope, scope)) return flight.job
  const started = Date.now()
  const job = Promise.resolve(typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('mobile-inbox-refresh', async () => {
        if (!sameScope(scope, await readPullScope())) return
        const snapshot = await loadInboxSnapshot()
        if (snapshot && snapshot.lastSyncAt >= started) {
          await applyInboxSnapshot(setInbox)
          return
        }
        await refreshBoundInbox(scope, setInbox)
      })
    : refreshBoundInbox(scope, setInbox))
  flight = { scope, job }
  try { await job } finally { if (flight?.job === job) flight = undefined }
}

let flight: { scope: PullScope; job: Promise<void> } | undefined

async function refreshBoundInbox(scope: PullScope, setInbox: SetInbox): Promise<void> {
  // Taken before the request: a round this page delivers while the request is out is not
  // relabelled by the older answer (`deliveryOrder.ts`).
  const readMark = markBeforeServerRead()
  const { assigned, assignedSheets, available, teamOpen, serverTime } = await pullInbox()
  // One session-checked transaction per round rather than one for the whole inbox (issue
  // P-11): an operator's save waits for one bundle, not all of them, and a round the server
  // described incompletely is skipped instead of stopping the pull.
  await mergeInboxIntoLocalSheets(assigned, { commit: work => commitPull(scope, work), readMark })
  await pullBootstrapIfStale(BOOTSTRAP_STALE_MS)
  await pullFillableForms(undefined, scope)
  await pullOwnFormHistory()
  await waitForBootstrapInFlight()
  const formLookups = await loadRequiredFormLookups()
  await syncRequiredLookups(loginLookupLease(requiredFromBundles(assigned), formLookups), Date.now(), undefined, scope)
  const syncAt = Date.now()
  await commitPull(scope, () => saveInboxSnapshot({
    ownerId: scope.user,
    site: scope.site,
    expiresAt: scope.expiresAt,
    generation: scope.generation,
    assigned: assignedSheets,
    available,
    teamOpen,
    lastSyncAt: syncAt,
    serverTime
  }))
  if (!sameScope(scope, await readPullScope())) return
  setInbox(assignedSheets, available, teamOpen, syncAt)
  // After the inbox, not before it (2026-12-13): a form's offline asset directory is the unit's
  // whole hierarchy — 7,316 assets, 74 sequential pages, for one operator of the test plant — and
  // the sign-out clears it, so every sign-in waited for all of it before showing a single round.
  // Nothing a round needs is in it, a directory is stored only once complete, and a form's asset
  // field already says when its directory has not arrived yet.
  void pullDirectoriesInBackground(scope)
}

let directoryFlight: { scope: PullScope; job: Promise<void> } | undefined

/**
 * One directory download per session at a time; a refresh while one runs joins it. A download
 * for an older session is left to fail its own scope check rather than block the new one.
 * Never rejects: {@link pullAssetDirectories} keeps every failure to itself.
 */
export function pullDirectoriesInBackground(scope: PullScope): Promise<void> {
  if (directoryFlight && sameScope(directoryFlight.scope, scope)) return directoryFlight.job
  const job: Promise<void> = pullAssetDirectories(undefined, scope).finally(() => {
    if (directoryFlight?.job === job) directoryFlight = undefined
  })
  directoryFlight = { scope, job }
  return job
}

export function useInboxSync(automatic = false): {
  refreshInbox: (showLoading?: boolean, skipPostSync?: boolean) => Promise<void>
} {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const isAuthenticated = useAppStore(s => s.authSession != null)
  const setInbox = useAppStore(s => s.setInbox)
  const setInboxLoading = useAppStore(s => s.setInboxLoading)
  const setInboxError = useAppStore(s => s.setInboxError)
  const setInboxWarning = useAppStore(s => s.setInboxWarning)

  const refreshInbox = useCallback(
    async (showLoading = false, skipPostSync = false) => {
      if (!navigator.onLine || !isAuthenticated) return

      const started = await readPullScope()
      const isFirstLoad = useAppStore.getState().inboxLastSyncAt == null
      if (showLoading || isFirstLoad) setInboxLoading(true)
      setInboxError(null)
      setInboxWarning(null)

      if (isFirstLoad) {
        await applyInboxSnapshot(setInbox)
      }

      try {
        await pullAndMergeInbox(setInbox)
        if (!skipPostSync) {
          await syncManager.sync()
        }
      } catch (err) {
        if (!sameScope(started, await readPullScope())) return
        const fromCache = await applyInboxSnapshot(setInbox)
        if (isTransientNetworkError(err)) {
          useAppStore.getState().setServerReachable(false)
          setInboxError(null)
          setInboxWarning(
            fromCache ? t.inbox.serverUnavailableCached : t.inbox.serverUnavailableNoCache
          )
        } else {
          setInboxWarning(null)
          setInboxError(err instanceof Error ? err.message : t.inbox.fetchFailed)
        }
      } finally {
        if (showLoading || isFirstLoad) setInboxLoading(false)
      }
    },
    // `isOnline` and `serverReachable` are listed on purpose even though the body reads them
    // through the store rather than the closure. They are what should make this callback new
    // when connectivity changes, and the effects downstream key off its identity. Trimming them
    // is the kind of "unnecessary dependency" cleanup that silently stops an inbox refreshing
    // on reconnect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isAuthenticated,
      isOnline,
      serverReachable,
      setInbox,
      setInboxLoading,
      setInboxError,
      setInboxWarning
    ]
  )

  useEffect(() => {
    if (!automatic || !isAuthenticated) return
    if (canReachServer(isOnline, serverReachable)) return
    const state = useAppStore.getState()
    if (!state.inboxAssigned.length && !state.inboxAvailable.length) void applyInboxSnapshot(setInbox)
  }, [automatic, isAuthenticated, isOnline, serverReachable, setInbox])

  useEffect(() => {
    if (automatic && isAuthenticated && canReachServer(isOnline, serverReachable)) {
      void refreshInbox(false)
    }
  }, [automatic, isAuthenticated, isOnline, serverReachable, refreshInbox])

  return { refreshInbox }
}
