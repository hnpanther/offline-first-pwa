import { normalizeCaptureQuality } from '@/services/settings/captureQuality'
import { commitPull, readPullScope, sameScope, type PullScope } from './pullScope'
/**
 * Lightweight bootstrap pull — operational units and user context only.
 * Plant hierarchy and assets arrive per log-sheet bundle, never as a full dump.
 */

import { db } from '@/services/storage/db'
import { getSettings, saveSettings } from '@/services/storage'
import { fetchBootstrap } from '@/services/api'
import type { BootstrapResponse } from '@/services/api'
import { useAppStore } from '@/store'
import { toIdString } from '@/utils/ids'
import { normalizeDeviceRetention } from '@/services/sync/deviceRetention'
import { normalizeExcuseReasons } from '@/utils/roundExcuse'
import { normalizeTabletVisibility } from '@/utils/tabletVisibility'
import { removeHiddenTabletData } from '@/services/storage/hiddenTabletData'
import { normalizeOfflineSessionLimit } from '@/services/auth/offlineSession'
import {
  saveBootstrapUnitContext,
  saveRequiredFormLookups
} from '@/services/forms/formLookups'
import type { AppSettings, OperationalUnit } from '@/types'
import { serverNow } from '@/services/clock/serverClock'

export type PullStatus = 'idle' | 'pulling' | 'success' | 'error'

export interface PullResult {
  success: boolean
  error?: string
  serverTime?: number
  operationalUnitCount?: number
}

async function getLastBootstrapAt(): Promise<number | null> {
  const row = await db.syncMeta.get('lastBootstrapAt')
  return typeof row?.value === 'number' ? row.value : null
}

async function setLastBootstrapAt(ts: number): Promise<void> {
  await db.syncMeta.put({ key: 'lastBootstrapAt', value: ts })
}

function normalizeOperationalUnits(
  units: BootstrapResponse['operationalUnits']
): OperationalUnit[] {
  return units.map(u => ({
    id: toIdString(u.id),
    code: u.code,
    name: u.name,
    parentId: u.parentId != null ? toIdString(u.parentId) : undefined,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt
  }))
}

export async function pullBootstrap(signal?: AbortSignal): Promise<PullResult> {
  let settled: (scope: PullScope) => void = () => {}
  const scope = new Promise<PullScope>(resolve => { settled = resolve })
  const job = pullBootstrapBody(signal, settled)
  bootstrapInflight.set(job, scope)
  try {
    return await job
  } finally {
    // A pull that failed before it knew its session must not leave a joiner waiting.
    settled({})
    bootstrapInflight.delete(job)
  }
}

async function pullBootstrapBody(
  signal: AbortSignal | undefined,
  announceScope: (scope: PullScope) => void
): Promise<PullResult> {
  try {
    const scope = await readPullScope()
    announceScope(scope)
    const data = await fetchBootstrap(signal)
    return await commitPull(scope, async () => {
      const units = normalizeOperationalUnits(data.operationalUnits ?? [])

      if (units.length > 0) {
        await db.operationalUnits.bulkPut(units)
      }

      // Carrier 3: lease every lookup FILL-able forms need, and remember unit context for
      // reporter/subject pickers. Older servers omit requiredFormLookups — leave the last lease.
      if (data.requiredFormLookups) {
        await saveRequiredFormLookups(data.requiredFormLookups)
      }
      await saveBootstrapUnitContext({
        primaryUnitId:
          data.primaryUnitId != null ? toIdString(data.primaryUnitId) : null,
        accessibleUnitIds: (data.accessibleUnitIds ?? []).map(toIdString)
      })

      // Ceilings and policies are server-owned. Refreshing them here is what makes a change in
      // the web panel (or in the deployment's own configuration) take effect on every tablet
      // without anyone touching the device. A server that does not send a block leaves whatever
      // the device already had — never a reset to defaults, which would silently widen a limit
      // or weaken the scan rule someone tightened.
      //
      // All three blocks land in one write. Separate read-modify-write passes would race and the
      // last would overwrite the others with its own stale snapshot.
      //
      // `deviceRetention` (backend roadmap §41) is read through `normalizeDeviceRetention` and
      // stored already clamped: `undefined` means the server sent no block, which keeps what the
      // device has — and on a device that never had one, the purge keeps running on the constants
      // it shipped with.
      const deviceRetention = normalizeDeviceRetention(data.deviceRetention)
      // Backend V28, the same rule: absent keeps what the device has (and a device that never had
      // one never locks); present is clamped before it is stored.
      const offlineSessionLimit = normalizeOfflineSessionLimit(data.offlineSession)
      const excuseReasons = normalizeExcuseReasons(data.excuseReasons)
      // Backend V83, for the user this session belongs to: the answer already counts their roles.
      const visibility = normalizeTabletVisibility(data.tabletVisibility, String(data.userId))
      const quality = normalizeCaptureQuality(data.captureQuality)
      if (quality || data.attachmentLimits || data.mobilePolicy || deviceRetention || offlineSessionLimit || excuseReasons || visibility) {
        const settings = await getSettings()
        const merged: AppSettings = {
          ...settings,
          ...(data.attachmentLimits ? { attachmentLimits: data.attachmentLimits } : {}),
          ...(quality ? { captureQuality: quality } : {}),
          ...(deviceRetention ? { deviceRetention } : {}),
          ...(offlineSessionLimit ? { offlineSessionLimit } : {}),
          ...(excuseReasons ? { excuseReasons } : {}),
          ...(visibility ? { tabletVisibility: visibility } : {}),
          ...(data.mobilePolicy
            ? {
                imageAnnotationEnabled: data.mobilePolicy.imageAnnotationEnabled,
                nfcStrictSerialMatch: data.mobilePolicy.nfcStrictSerialMatch,
                // A server too old to send the field leaves `undefined`, which would read as
                // "not allowed" — correct, and the safe direction for a capability.
                nfcManualEntryEnabled: data.mobilePolicy.nfcManualEntryEnabled === true
              }
            : {})
        }
        await saveSettings(merged)
        // Publish to the store as well, and this is not optional bookkeeping.
        //
        // `useSettings` reads the settings row **once** per app lifetime and caches it in the
        // store; nothing re-reads IndexedDB afterwards, and signing out and back in does not
        // reload the page. Writing only to IndexedDB therefore left every store consumer on the
        // value that happened to be there when the tab was opened: the Settings screen reported
        // a policy the device was no longer running under, and — worse — the fill page kept
        // scanning under the *old* `nfcStrictSerialMatch` until someone restarted the app.
        //
        // Worse still, the Settings form re-submits the server-owned fields it was initialised
        // with, so a save from that stale snapshot wrote the outdated policy straight back into
        // IndexedDB. One line here closes all three.
        useAppStore.getState().setSettings(merged)
        if (visibility) await removeHiddenTabletData(visibility)
      }

      await setLastBootstrapAt(data.serverTime)

      return {
        success: true,
        serverTime: data.serverTime,
        operationalUnitCount: units.length
      }
    })
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'خطا در دریافت اطلاعات از سرور'
    }
  }
}

const DEFAULT_MAX_AGE_MS = 60 * 60 * 1000

/**
 * Bootstrap fetches currently in flight.
 *
 * Login starts one (`pullBootstrapIfStale(0)`) and the inbox starts another on its own
 * schedule. The form-lookup union has to read the lease the freshest of those writes, so the
 * inbox waits for whatever is already running. Log-sheet merge does not wait on this.
 */
const bootstrapInflight = new Map<Promise<PullResult>, Promise<PullScope>>()

export async function waitForBootstrapInFlight(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const pending = [...bootstrapInflight.keys()]
    if (pending.length === 0) return
    await Promise.allSettled(pending)
  }
}

/**
 * @param maxAgeMs how old the last pull may be before this one actually fetches. **Zero means
 *        force** — callers rely on that to apply a change right now (a fresh sign-in does).
 *        The comparison is `>=` for exactly that reason: with `>`, a maxAge of 0 would decline
 *        to fetch whenever no measurable time had passed since the previous pull, so the
 *        "force" would silently do nothing on a fast path.
 */
export async function pullBootstrapIfStale(
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  signal?: AbortSignal
): Promise<PullResult> {
  const lastBootstrapAt = await getLastBootstrapAt()
  // `lastBootstrapAt` is the server's time (`data.serverTime`), so it is compared with the
  // server's «now»: on the device clock, a tablet running behind would not refresh for hours.
  const isStale = lastBootstrapAt == null || serverNow() - lastBootstrapAt >= maxAgeMs

  if (!isStale) {
    return { success: true }
  }

  // Sign-in, the inbox and the hourly check all arrive here within a second of each other, and
  // the first of them has not stamped its answer yet — so each used to send its own request. A
  // caller that only needs a fresh-enough copy joins the one this session already has in flight;
  // a forced pull still asks for itself.
  if (maxAgeMs > 0) {
    const scope = await readPullScope()
    for (const [job, jobScope] of bootstrapInflight) {
      if (sameScope(await jobScope, scope)) return job
    }
  }

  return pullBootstrap(signal)
}
