import { commitPull, readPullScope } from './pullScope'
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
  const job = pullBootstrapBody(signal)
  bootstrapInflight.add(job)
  try {
    return await job
  } finally {
    bootstrapInflight.delete(job)
  }
}

async function pullBootstrapBody(signal?: AbortSignal): Promise<PullResult> {
  try {
    const scope = await readPullScope()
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
      if (data.attachmentLimits || data.mobilePolicy || deviceRetention || offlineSessionLimit) {
        const settings = await getSettings()
        const merged: AppSettings = {
          ...settings,
          ...(data.attachmentLimits ? { attachmentLimits: data.attachmentLimits } : {}),
          ...(deviceRetention ? { deviceRetention } : {}),
          ...(offlineSessionLimit ? { offlineSessionLimit } : {}),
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
const bootstrapInflight = new Set<Promise<PullResult>>()

export async function waitForBootstrapInFlight(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const pending = [...bootstrapInflight]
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

  return pullBootstrap(signal)
}
