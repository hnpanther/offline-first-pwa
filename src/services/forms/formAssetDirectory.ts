import { commitPull, readPullScope, sameScope, type PullScope } from '@/services/sync/pullScope'
import { fetchAssetDirectoryPage, fetchLineParameters, type AssetFieldHit } from '@/services/api'
import { db } from '@/services/storage/db'
import { normalizeForSearch } from '@/utils/persianSearch'

/**
 * Pages one directory may take: 2,000 pages, 200,000 assets even at a server's old 100 a page —
 * the largest plant the design is sized for (500 a page since 2026-12-13). The server's cursor already has to move forward; this bounds a server that keeps
 * answering `hasMore` (issue P-13). Exceeding it keeps the previous complete copy.
 */
export const MAX_DIRECTORY_PAGES = 2000

/** Cache key for one asset field on one form. Not a lookup list. */
export function assetDirectoryId(formId: string, fieldKey: string, column?: string): string {
  return column ? `${formId}:${fieldKey}:${column}` : `${formId}:${fieldKey}`
}

/**
 * Downloads the offline directory for every asset field that asked for one.
 *
 * Runs after lookup sync and never throws: a failure here must not skip or roll back
 * reference-list paging. Online-only asset fields are not requested.
 */
export async function pullAssetDirectories(signal?: AbortSignal, expected?: PullScope): Promise<void> {
  try {
    const scope = expected ?? await readPullScope()
    const forms = await db.formDefinitions.toArray()
    const keep = new Set<string>()
    for (const form of forms) {
      for (const field of form.fields ?? []) {
        const targets = offlineAssetTargets(field)
        for (const target of targets) {
          const id = assetDirectoryId(form.id, field.key, target.column)
          // Kept even when this field's download fails below: its last complete copy stays.
          keep.add(id)
          try {
            await pullOneDirectory(scope, form.id, field.key, target.column, id, signal)
          } catch (err) {
            // A session change stops the whole pull. Anything else is this field's problem
            // only — a field removed since the catalogue was cached answers 404 — and must not
            // keep every other field's directory stale (issue P-13).
            if (signal?.aborted || !sameScope(scope, await readPullScope())) throw err
            console.warn('Asset directory pull failed for', id, err)
          }
        }
      }
    }
    const existing = await db.formAssetDirectory.toCollection().primaryKeys()
    const stale = existing.filter(id => !keep.has(id))
    if (stale.length > 0) await commitPull(scope, async () => {
      await db.formAssetDirectory.bulkDelete(stale)
      await db.syncMeta.bulkDelete(stale.map(id => 'asset-directory-revision:' + id))
    })
  } catch (err) {
    console.warn('Asset directory pull failed', err)
  }
}

async function pullOneDirectory(
  scope: PullScope,
  formId: string,
  fieldKey: string,
  column: string | undefined,
  id: string,
  signal?: AbortSignal
): Promise<void> {
  const markerKey = 'asset-directory-revision:' + id
  const marker = (await db.syncMeta.get(markerKey))?.value
  const knownRevision = typeof marker === 'string' &&
    await db.formAssetDirectory.where('id').equals(id).count() ? marker : undefined
  const page = await readPages(formId, fieldKey, signal, column, knownRevision)
  if (!page) return
  await commitPull(scope, async () => {
    await db.formAssetDirectory.put({
      revision: page.revision,
      id,
      formId,
      fieldKey,
      assets: page.assets,
      definitions: page.definitions,
      assetDefinitions: page.assetDefinitions,
      syncedAt: Date.now()
    })
    if (page.revision) await db.syncMeta.put({ key: markerKey, value: page.revision })
    else await db.syncMeta.delete(markerKey)
  })
  searchIndex.delete(id)
}

export async function clearAssetDirectories(): Promise<void> {
  await db.transaction('rw', db.formAssetDirectory, db.syncMeta, async () => {
    await db.formAssetDirectory.clear()
    await db.syncMeta.where('key').startsWith('asset-directory-revision:').delete()
  })
  searchIndex.clear()
}

export async function hasAssetDirectory(formId: string, fieldKey: string, column?: string): Promise<boolean> {
  const id = assetDirectoryId(formId, fieldKey, column)
  return (await db.formAssetDirectory.where('id').equals(id).count()) > 0
}

/**
 * Search text of each directory, normalised once and kept for the life of the page.
 *
 * A directory row also carries every class and asset parameter list, so reading it from
 * IndexedDB on each keystroke cost far more than the match (issue P-13). An entry is used only
 * while the stored revision marker still equals the one it was built from; a directory saved
 * without a revision is read again each time, as before.
 */
interface DirectorySearchIndex {
  marker: string
  hits: AssetFieldHit[]
  text: string[][]
}
const searchIndex = new Map<string, DirectorySearchIndex>()

async function directorySearchIndex(id: string): Promise<DirectorySearchIndex | null> {
  const marker = (await db.syncMeta.get('asset-directory-revision:' + id))?.value
  const cached = searchIndex.get(id)
  // A key-only count: cheap, and a row removed by any path never answers from the cache.
  if (cached && typeof marker === 'string' && cached.marker === marker &&
      await db.formAssetDirectory.where('id').equals(id).count()) return cached
  const row = await db.formAssetDirectory.get(id)
  if (!row) {
    searchIndex.delete(id)
    return null
  }
  const built: DirectorySearchIndex = {
    marker: typeof marker === 'string' ? marker : '',
    hits: row.assets,
    text: row.assets.map(hit => [hit.code, hit.label, hit.tag].map(part => normalizeForSearch(part)))
  }
  if (typeof marker === 'string' && marker) searchIndex.set(id, built)
  else searchIndex.delete(id)
  return built
}

/**
 * Up to 20 assets whose code, label or tag contains the query, folded the same way as every
 * other search on the tablet (`utils/persianSearch`): «ي/ی», «ك/ک», ZWNJ, harakat, and
 * Persian or Arabic-Indic digits.
 */
export async function searchAssetDirectory(
  formId: string,
  fieldKey: string,
  query: string,
  column?: string
): Promise<AssetFieldHit[]> {
  const index = await directorySearchIndex(assetDirectoryId(formId, fieldKey, column))
  if (!index) return []
  const needle = normalizeForSearch(query)
  const out: AssetFieldHit[] = []
  for (let i = 0; i < index.hits.length && out.length < 20; i++) {
    if (!needle || index.text[i].some(part => part.includes(needle))) out.push(index.hits[i])
  }
  return out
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
 * The directory stores one brief per class. An asset whose bands differ is stored
 * separately under its asset id. An older copy may have put that list in `definitions`.
 */
export async function parametersForAsset(
  formId: string,
  assetFieldKey: string,
  assetId: number
): Promise<StoredAssetParameter[]> {
  const row = await db.formAssetDirectory.get(assetDirectoryId(formId, assetFieldKey))
  if (!row) return []
  const own = row.assetDefinitions?.[String(assetId)] ?? row.definitions?.[String(assetId)]
  if (own?.length) return own
  const asset = row.assets.find(hit => hit.assetId === assetId)
  if (asset?.classId == null || !row.definitions) return []
  return row.definitions[String(asset.classId)] ?? []
}

/**
 * Parameter rules for the submit gate. The live list wins when the site server answers,
 * because that is the list the server will stamp. Offline, the directory is the same list.
 */
export async function lineParameterCatalogues(
  formId: string,
  fields: Array<{ key: string; dataType?: string; validation?: { lineKind?: string; assetFieldKey?: string } }>,
  formData: Record<string, unknown>
): Promise<Record<string, Record<string, { dataType?: string; validation?: Record<string, unknown> }>>> {
  const catalogues: Record<string, Record<string, { dataType?: string; validation?: Record<string, unknown> }>> = {}
  for (const field of fields) {
    if (field.dataType !== 'lines' || field.validation?.lineKind !== 'ASSET_PARAMETERS') continue
    const assetFieldKey = field.validation.assetFieldKey
    const assetId = assetIdOf(assetFieldKey ? formData[assetFieldKey] : undefined)
    if (!assetFieldKey || assetId == null) continue
    let parameters = await parametersForAsset(formId, assetFieldKey, assetId)
    try {
      const live = await fetchLineParameters(formId, field.key, assetId)
      if (live.length) parameters = live
    } catch {
      // The directory brief remains. A transport failure must not hide the offline range.
    }
    catalogues[field.key] = Object.fromEntries(parameters.map(parameter => [parameter.key, {
      dataType: parameter.dataType,
      validation: parameter.validation
    }]))
  }
  return catalogues
}

function assetIdOf(value: unknown): number | null {
  if (!value || typeof value !== 'object' || !('assetId' in value)) return null
  const id = Number((value as { assetId: unknown }).assetId)
  return Number.isFinite(id) ? id : null
}

async function readPages(
  formId: string,
  fieldKey: string,
  signal?: AbortSignal,
  column?: string,
  knownRevision?: string
): Promise<null | {
  revision?: string
  assets: AssetFieldHit[]
  definitions: Record<string, StoredAssetParameter[]>
  assetDefinitions: Record<string, StoredAssetParameter[]>
}> {
  const assets: AssetFieldHit[] = []
  const definitions: Record<string, StoredAssetParameter[]> = {}
  const assetDefinitions: Record<string, StoredAssetParameter[]> = {}
  let afterId = 0
  let revision: string | undefined
  for (let pages = 0; ; pages++) {
    if (pages >= MAX_DIRECTORY_PAGES) throw new Error('Asset directory exceeds the page limit')
    const body = afterId === 0 && knownRevision
      ? await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal, column, knownRevision)
      : column
      ? await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal, column)
      : await fetchAssetDirectoryPage(formId, fieldKey, afterId, signal)
    if (body.unchanged && afterId === 0 && knownRevision && knownRevision === body.revision) return null
    if (afterId === 0) revision = body.revision
    if (typeof body.hasMore !== 'boolean' || body.revision !== revision || !Array.isArray(body.assets)) throw new Error("Asset directory changed during download")
    const rows = body.assets ?? []
    assets.push(...rows)
    mergeDefinitions(definitions, body.definitions)
    mergeDefinitions(assetDefinitions, body.assetDefinitions)
    if (!body.hasMore) break
    if (!rows.length || !Number.isSafeInteger(body.nextAfterId) || body.nextAfterId <= afterId) throw new Error("Invalid asset directory cursor")
    afterId = body.nextAfterId
  }
  return { assets, definitions, assetDefinitions, revision }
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
