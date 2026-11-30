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
          const page = await readPages(form.id, field.key, signal, target.column)
          await db.formAssetDirectory.put({
            id,
            formId: form.id,
            fieldKey: field.key,
            assets: page.assets,
            definitions: page.definitions,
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

export interface StoredAssetParameter {
  key: string
  label: string
  dataType: string
  unit?: string | null
  validation?: Record<string, unknown>
}

/**
 * Parameters kept for one asset.
 *
 * The directory stores one brief per class, under that class id. An older copy may have
 * used the asset id. Either key is accepted. The asset's own class is what joins them.
 */
export async function parametersForAsset(
  formId: string,
  assetFieldKey: string,
  assetId: number
): Promise<StoredAssetParameter[]> {
  const row = await db.formAssetDirectory.get(assetDirectoryId(formId, assetFieldKey))
  if (!row?.definitions) return []
  const own = row.definitions[String(assetId)]
  if (own?.length) return own
  const asset = row.assets.find(hit => hit.assetId === assetId)
  if (asset?.classId == null) return []
  return row.definitions[String(asset.classId)] ?? []
}

async function readPages(
  formId: string,
  fieldKey: string,
  signal?: AbortSignal,
  column?: string
): Promise<{ assets: AssetFieldHit[]; definitions: Record<string, StoredAssetParameter[]> }> {
  const assets: AssetFieldHit[] = []
  const definitions: Record<string, StoredAssetParameter[]> = {}
  let afterId = 0
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = column
      ? await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal, column)
      : await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal)
    const rows = body.assets ?? []
    assets.push(...rows)
    mergeDefinitions(definitions, body.definitions)
    if (!body.hasMore || rows.length === 0 || body.nextAfterId <= afterId) break
    afterId = body.nextAfterId
  }
  return { assets, definitions }
}

function mergeDefinitions(
  into: Record<string, StoredAssetParameter[]>,
  raw: Record<string, unknown> | undefined
) {
  if (!raw) return
  for (const [assetId, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue
    const parameters = value.flatMap(item => {
      const hit = parameterOf(item)
      return hit ? [hit] : []
    })
    if (parameters.length) into[assetId] = parameters
  }
}

function parameterOf(item: unknown): StoredAssetParameter | null {
  if (!item || typeof item !== 'object') return null
  const row = item as Record<string, unknown>
  const key = typeof row.key === 'string' ? row.key : ''
  if (!key) return null
  const validation: Record<string, unknown> = {}
  const carried = row.validation
  if (carried && typeof carried === 'object' && !Array.isArray(carried)) {
    Object.assign(validation, carried as Record<string, unknown>)
  }
  // A directory saved before options travelled still has only the flat bounds.
  if (validation.warning == null && (row.warningMin != null || row.warningMax != null)) {
    validation.warning = { min: row.warningMin ?? null, max: row.warningMax ?? null }
  }
  if (validation.danger == null && (row.dangerMin != null || row.dangerMax != null)) {
    validation.danger = { min: row.dangerMin ?? null, max: row.dangerMax ?? null }
  }
  return {
    key,
    label: typeof row.label === 'string' ? row.label : key,
    dataType: typeof row.dataType === 'string' ? row.dataType : 'number',
    unit: typeof row.unit === 'string' ? row.unit : null,
    ...(Object.keys(validation).length ? { validation } : {})
  }
}
