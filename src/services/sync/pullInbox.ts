import { fetchLogSheetInbox } from '@/services/api'
import type { LogSheetBundleDto, ServerLogSheet } from '@/services/api'
import { heldBundle, heldBundleVersions, keepBundles } from '@/services/storage/inboxBundles'
import { readPullScope } from '@/services/sync/pullScope'
import { noteServerLife } from '@/services/sync/restoredServer'

export interface InboxPullResult {
  assigned: LogSheetBundleDto[]
  assignedSheets: ServerLogSheet[]
  available: ServerLogSheet[]
  teamOpen: ServerLogSheet[]
  serverTime: number
}

/** Header space on every proxy between here and the server is a few kilobytes. */
const MAX_HELD = 100

export async function pullInbox(signal?: AbortSignal): Promise<InboxPullResult> {
  const scope = await readPullScope()
  const held = Object.entries(await heldBundleVersions(scope)).slice(0, MAX_HELD)
    .map(([id, version]) => `${id}:${version}`).join(',')
  let response = await fetchLogSheetInbox(held, signal)
  // Before anything is merged: a restored server's rounds are older than what was delivered from here.
  await noteServerLife(response.databaseLife, scope)
  let assigned = await withHeldBundles(response.assigned ?? [], response.serverTime)
  if (!assigned) {
    // The kept copy went away between the two; ask again for everything.
    response = await fetchLogSheetInbox('', signal)
    assigned = response.assigned ?? []
  }
  await keepBundles(scope, assigned)
  return {
    assigned,
    assignedSheets: assigned.map(b => b.sheet),
    available: response.available ?? [],
    teamOpen: response.teamOpen ?? [],
    serverTime: response.serverTime
  }
}

/** Puts the kept copy where the server said «unchanged»; null when one of them is not here. */
async function withHeldBundles(assigned: LogSheetBundleDto[], serverTime: number): Promise<LogSheetBundleDto[] | null> {
  const full: LogSheetBundleDto[] = []
  for (const bundle of assigned) {
    const whole = bundle.unchangedId == null ? bundle : await heldBundle(String(bundle.unchangedId), bundle.version ?? '', serverTime)
    if (!whole) return null
    full.push(whole)
  }
  return full
}
