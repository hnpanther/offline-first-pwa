import type { LogSheetBundleDto } from '@/services/api'
import { db } from '@/services/storage/db'
import { readPullScope, sameScope, type PullScope } from '@/services/sync/pullScope'

/**
 * The rounds of the last inbox exactly as the server sent them, so the next pull can leave out the
 * ones that have not changed (backend issue R-68).
 *
 * They are merged again from here as if they had just arrived: the merge depends on what the
 * operator did meanwhile, so «unchanged on the server» does not mean there is nothing to merge.
 * Only a cache: it belongs to one session on one site, it goes with the inbox snapshot, and losing
 * it costs one full download.
 */
const PREFIX = 'inbox-bundle:'
const INDEX = 'inbox-bundles'

interface Index {
  scope: PullScope
  versions: Record<string, string>
}

const idOf = (bundle: LogSheetBundleDto) => String(bundle.sheet.id)

/** Round id → version, for this session only. */
export async function heldBundleVersions(scope: PullScope): Promise<Record<string, string>> {
  const index = (await db.syncMeta.get(INDEX))?.value as Index | undefined
  return index && sameScope(index.scope, scope) ? index.versions : {}
}

/** The kept round, only at exactly this version. Its asset cards were just read again at `serverTime`. */
export async function heldBundle(
  id: string, version: string, serverTime: number
): Promise<LogSheetBundleDto | undefined> {
  const bundle = (await db.syncMeta.get(PREFIX + id))?.value as LogSheetBundleDto | undefined
  if (bundle?.version !== version) return undefined
  for (const { assetCard } of bundle.entries) if (assetCard) assetCard.asOf = serverTime
  return bundle
}

/** Keeps this inbox and drops every round that is not in it. A full disk only costs the cache. */
export async function keepBundles(scope: PullScope, assigned: LogSheetBundleDto[]): Promise<void> {
  const kept = assigned.filter(bundle => bundle.version)
  const versions = Object.fromEntries(kept.map(bundle => [idOf(bundle), bundle.version!]))
  try {
    await db.transaction('rw', db.syncMeta, db.settings, async () => {
      if (!sameScope(scope, await readPullScope())) return
      const before = await heldBundleVersions(scope)
      await db.syncMeta.bulkDelete((await db.syncMeta.where('key').startsWith(PREFIX).primaryKeys())
        .filter(key => !(String(key).slice(PREFIX.length) in versions)))
      await db.syncMeta.bulkPut(kept.filter(bundle => before[idOf(bundle)] !== bundle.version)
        .map(bundle => ({ key: PREFIX + idOf(bundle), value: bundle })))
      await db.syncMeta.put({ key: INDEX, value: { scope, versions } satisfies Index })
    })
  } catch (err) {
    console.warn('Inbox rounds were not kept for the next pull', err)
    await clearBundles().catch(() => {})
  }
}

export async function clearBundles(): Promise<void> {
  await db.syncMeta.delete(INDEX)
  await db.syncMeta.where('key').startsWith(PREFIX).delete()
}
