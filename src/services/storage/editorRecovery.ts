import { db } from './db'
import { parseArchivedLogSheetViewId } from './logSheetArchive'
import { resolveMaxDataAgeDays } from '@/services/sync/deviceRetention'

/**
 * Housekeeping for unsaved editor input kept in `syncMeta` (backend issue R-03).
 *
 * Three kinds of key share the `form-editor:` prefix:
 *
 * | Key | Written by | Parent |
 * |---|---|---|
 * | `form-editor:round:[site,owner,sheetLocalId]:<entry>` | `roundEditor` (asset readings, round questions) | the `logSheets` row |
 * | `form-editor:[site,owner,"edit",localId,schema]` | `FormFillPage` on a saved filing | the `formSubmissions` row |
 * | `form-editor:[site,owner,"new",formId,schema]` | `FormFillPage` before the first save | none |
 *
 * The editors remove their own row when the operator saves or cancels. A row whose parent is
 * later purged, deleted or discarded was left behind for good (issue P-12): it was restored by
 * nobody, still counted as unsynced work in the version-mismatch guard, and inflated the
 * `editors` count in the pre-wipe inventory.
 */
export const EDITOR_RECOVERY_PREFIX = 'form-editor:'
const ROUND_EDITOR_PREFIX = 'form-editor:round:'

/**
 * Input typed into a filing that was never saved has no parent row. It is kept this long after
 * its last keystroke, so an operator who comes back within the month still finds it.
 */
export const NEW_FORM_RECOVERY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type EditorRecoveryKey =
  | { kind: 'round'; sheetLocalId: string }
  | { kind: 'form'; mode: 'edit' | 'new'; id: string }

/** Reads the parent out of a recovery key. `null` for a key this build does not recognise. */
export function parseEditorRecoveryKey(key: string): EditorRecoveryKey | null {
  if (key.startsWith(ROUND_EDITOR_PREFIX)) {
    const rest = key.slice(ROUND_EDITOR_PREFIX.length)
    // `[site,owner,sheet]` is JSON, then `:` and the entry key. A site URL may itself hold
    // `]:`, so try each candidate end until one parses.
    for (let end = rest.indexOf(']:'); end >= 0; end = rest.indexOf(']:', end + 1)) {
      try {
        const parts = JSON.parse(rest.slice(0, end + 1)) as unknown
        if (Array.isArray(parts) && parts.length === 3 && typeof parts[2] === 'string' && parts[2]) {
          return { kind: 'round', sheetLocalId: parts[2] }
        }
      } catch {
        // Not the end of the array; keep looking.
      }
    }
    return null
  }
  if (!key.startsWith(EDITOR_RECOVERY_PREFIX)) return null
  try {
    const parts = JSON.parse(key.slice(EDITOR_RECOVERY_PREFIX.length)) as unknown
    if (!Array.isArray(parts) || parts.length < 4) return null
    const [, , mode, id] = parts
    if ((mode === 'edit' || mode === 'new') && typeof id === 'string' && id) return { kind: 'form', mode, id }
  } catch {
    // Unrecognised shape: left alone.
  }
  return null
}

/**
 * Removes recovery rows that can no longer be restored, in one transaction with the reads
 * that decide it, so a parent created or saved meanwhile keeps its row.
 *
 * - a round row whose `logSheets` row is gone;
 * - a saved filing's row whose `formSubmissions` row is gone;
 * - an unsaved new filing's row older than {@link NEW_FORM_RECOVERY_MAX_AGE_MS}. A row
 *   written before `savedAt` existed is stamped now and ages from here. While the age ceiling is
 *   on, that row is the ceiling's instead (`services/sync/dataAgeCeiling.ts`).
 *
 * A row whose parent still exists is kept whatever its age: the operator can still open it.
 * An unrecognised key is kept. Never throws into a sync pass.
 *
 * @returns the number of rows removed.
 */
export async function purgeOrphanEditorRecovery(now = Date.now()): Promise<number> {
  try {
    const settings = (await db.settings.get('app')) as { deviceRetention?: unknown } | undefined
    const ceilingOn = resolveMaxDataAgeDays(settings?.deviceRetention) != null
    return await db.transaction('rw', db.syncMeta, db.logSheets, db.formSubmissions, async () => {
      const rows = await db.syncMeta.where('key').startsWith(EDITOR_RECOVERY_PREFIX).toArray()
      let removed = 0
      for (const row of rows) {
        const parsed = parseEditorRecoveryKey(row.key)
        if (!parsed) continue
        let orphan = false
        if (parsed.kind === 'round') {
          // An archived snapshot opens read-only and writes no recovery; a key naming one is
          // not judged here.
          if (parseArchivedLogSheetViewId(parsed.sheetLocalId)) continue
          orphan = (await db.logSheets.where('localId').equals(parsed.sheetLocalId).count()) === 0
        } else if (parsed.mode === 'edit') {
          orphan = (await db.formSubmissions.where('localId').equals(parsed.id).count()) === 0
        } else if (ceilingOn) {
          // The age ceiling (backend V77) removes it, after a warning and with a report.
          continue
        } else {
          const value = row.value as { savedAt?: unknown } | null | undefined
          const savedAt = typeof value?.savedAt === 'number' ? value.savedAt : undefined
          if (savedAt == null) {
            if (value && typeof value === 'object') await db.syncMeta.put({ key: row.key, value: { ...value, savedAt: now } })
            continue
          }
          orphan = now - savedAt > NEW_FORM_RECOVERY_MAX_AGE_MS
        }
        if (orphan) {
          await db.syncMeta.delete(row.key)
          removed++
        }
      }
      return removed
    })
  } catch (err) {
    console.warn('Editor recovery cleanup failed', err)
    return 0
  }
}
