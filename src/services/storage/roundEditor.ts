import { db } from './db'
import { createFormDraftCache, type FormDraftCache } from '@/utils/formDraftCache'

export function roundEditor(site: string, owner: string | null, sheet: string | undefined,
  onFailure: () => void): FormDraftCache & { restore(): Promise<void> } {
  const cache = createFormDraftCache()
  const prefix = 'form-editor:round:' + JSON.stringify([site, owner, sheet]) + ':'
  return {
    ...cache,
    async restore() {
      if (!owner || !sheet) return
      const rows = await db.syncMeta.where('key').startsWith(prefix).toArray()
      for (const row of rows) cache.remember(row.key.slice(prefix.length), row.value as Record<string, unknown>)
    },
    remember(key, values) {
      cache.remember(key, values)
      if (owner && sheet) void db.syncMeta.put({ key: prefix + key, value: structuredClone(values) }).catch(onFailure)
    },
    forget(key) {
      cache.forget(key)
      if (owner && sheet) void db.syncMeta.delete(prefix + key).catch(onFailure)
    }
  }
}
