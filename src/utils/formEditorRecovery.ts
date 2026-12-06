/**
 * Unsaved input of an open ad-hoc form, kept in `syncMeta` under a `form-editor:` key so a
 * reload, a waiting service worker or a killed tab does not lose it (backend issue R-03).
 *
 * The record also says what the editor was based on. When the stored filing changed behind
 * the editor, the restored input must not silently replace it: the page marks a conflict and
 * the operator compares the two copies.
 */
export interface FormEditorRecovery {
  values: Record<string, unknown>
  unit: string
  /** `serverUpdatedAt` of the row the editor opened. Written by every build. */
  base?: number
  /**
   * Digest of the answers and filing unit the editor opened (issue P-10). Absent on records
   * written before the digest existed; those fall back to `base`.
   */
  baseDigest?: string
  /** When the record was last written. Absent on records written before it existed. */
  savedAt?: number
}

/** What the editor's answers were based on: the stored row, or nothing for a new filing. */
export interface FormEditorBase {
  formData?: Record<string, unknown> | null
  reporterUnitId?: string | null
}

/** JSON with object keys sorted at every depth, so an equal copy gives an equal digest. */
export function stableJson(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']'
  const record = value as Record<string, unknown>
  return '{' + Object.keys(record)
    .filter(key => record[key] !== undefined)
    .sort()
    .map(key => JSON.stringify(key) + ':' + stableJson(record[key]))
    .join(',') + '}'
}

export function formEditorBaseDigest(row: FormEditorBase | null | undefined): string {
  return stableJson({ formData: row?.formData ?? {}, unit: row?.reporterUnitId ?? null })
}

/**
 * Whether the stored filing changed behind restored input.
 *
 * Compared by content, not by `serverUpdatedAt`: this device's own draft upload moves
 * `serverUpdatedAt` without changing an answer, and comparing the stamp turned every reload
 * after a background draft sync into a conflict that blocked the final submit (issue P-10).
 */
export function recoveryChangedBehindEditor(
  stored: FormEditorRecovery | undefined,
  current: FormEditorBase | null | undefined,
  currentBase: number | undefined
): boolean {
  if (!stored) return false
  if (stored.baseDigest !== undefined) return stored.baseDigest !== formEditorBaseDigest(current)
  return stored.base !== currentBase
}
