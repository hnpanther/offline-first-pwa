import { fetchAssetDirectoryPage, type AssetFieldHit } from '@/services/api'
import { db } from '@/services/storage/db'

/** Cache key for one asset field on one form. Not a lookup list. */
export function assetDirectoryId(formId: string, fieldKey: string, column?: string): string {
  return column ? `${formId}:${fieldKey}:${column}` : `${formId}:${fieldKey}`
}

const MAX_PAGES = 30

/**
 * Downloads the offline directory for every asset field that asked for one.
 *
 * Runs after lookup sync and never throws: a failure here must not skip or roll back
 * reference-list paging. Online-only asset fields are not requested.
 */
export async function pullAssetDirectories(signal?: AbortSignal): Promise<void> {
  try {
    const forms = await db.formDefinitions.toArray()
    const keep = new Set<string>()
    for (const form of forms) {
      for (const field of form.fields ?? []) {
        const targets = offlineAssetTargets(field)
        for (const target of targets) {
          const id = assetDirectoryId(form.id, field.key, target.column)
          keep.add(id)
          const assets = await readPages(form.id, field.key, signal, target.column)
          await db.formAssetDirectory.put({
            id,
            formId: form.id,
            fieldKey: field.key,
            assets,
            syncedAt: Date.now()
          })
        }
      }
    }
    const existing = await db.formAssetDirectory.toArray()
    const stale = existing.filter(row => !keep.has(row.id)).map(row => row.id)
    if (stale.length > 0) await db.formAssetDirectory.bulkDelete(stale)
  } catch (err) {
    console.warn('Asset directory pull failed', err)
  }
}

export async function clearAssetDirectories(): Promise<void> {
  await db.formAssetDirectory.clear()
}

export async function searchAssetDirectory(
  formId: string,
  fieldKey: string,
  query: string,
  column?: string
): Promise<AssetFieldHit[]> {
  const row = await db.formAssetDirectory.get(assetDirectoryId(formId, fieldKey, column))
  if (!row) return []
  const needle = query.trim().toLowerCase()
  return row.assets
    .filter(hit => {
      if (!needle) return true
      return [hit.code, hit.label, hit.tag].some(part => (part ?? '').toLowerCase().includes(needle))
    })
    .slice(0, 20)
}

function offlineAssetTargets(field: { dataType?: string; validation?: { capture?: string; columns?: { key: string; dataType: string; validation?: { capture?: string } }[] } }): { column?: string }[] {
  if (field.dataType === 'asset' && field.validation?.capture === 'OFFLINE') return [{}]
  if (field.dataType !== 'lines') return []
  return (field.validation?.columns ?? [])
    .filter(column => column.dataType === 'asset' && column.validation?.capture === 'OFFLINE')
    .map(column => ({ column: column.key }))
}

async function readPages(formId: string, fieldKey: string, signal?: AbortSignal, column?: string): Promise<AssetFieldHit[]> {
  const out: AssetFieldHit[] = []
  let afterId = 0
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = column
      ? await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal, column)
      : await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal)
    const assets = body.assets ?? []
    out.push(...assets)
    if (!body.hasMore || assets.length === 0 || body.nextAfterId <= afterId) break
    afterId = body.nextAfterId
  }
  return out
}
