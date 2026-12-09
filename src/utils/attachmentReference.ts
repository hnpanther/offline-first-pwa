/**
 * Replacing one attachment id inside a stored answer without changing its shape (issue R-25).
 *
 * A file's id is written into the answer when it is captured, and every shape an answer can take
 * must survive a re-minted id:
 *
 * | Shape | Example | Kept as it is |
 * |---|---|---|
 * | reference object | `{ type: 'attachment', ids: [a, b] }` | every other property and id |
 * | signature | `{ type: 'signature', ids: [a], signedByUserId, signedAt, … }` | signer, time, hashes |
 * | repeating group (`lines`) | `[{ rowId, photo: { ids: [a] }, note }, …]` | other rows, other cells, `rowId` |
 * | legacy list of ids | `[a, b]` | order and the other ids |
 * | legacy scalar | `"a"` | — |
 *
 * Ids are compared the way `attachmentIdsOf` reads them: as trimmed strings.
 */

/** Where in a repeating group the file was captured. Absent for a field that is not a group. */
export interface AttachmentCellLocator {
  lineRowId?: string
  lineColumnKey?: string
}

export interface ReferenceReplacement {
  /** The answer with the id replaced, or the very same value when nothing named the id. */
  value: unknown
  replaced: boolean
}

const UNCHANGED = (value: unknown): ReferenceReplacement => ({ value, replaced: false })

function sameId(candidate: unknown, id: string): boolean {
  return candidate != null && String(candidate).trim() === id
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

/** A repeating group's value: a list holding at least one row object. */
export function isLineRows(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) && value.some(item => isRecord(item) && 'rowId' in item)
}

/**
 * Row bookkeeping. `parameterValue` is not in this set: it is the reading, and a photo, voice
 * note or video parameter stores its attachment reference there.
 */
const LINE_METADATA_KEYS = new Set([
  'rowId',
  'parameterKey',
  'parameterLabel',
  'parameterUnit',
  'parameterDataType',
  'parameterSeverity',
  'parameterBand',
  'parameterBreachCause'
])

export function isLineMetadataKey(key: string): boolean {
  return LINE_METADATA_KEYS.has(key)
}

function replaceInIdList(ids: unknown[], oldId: string, newId: string): unknown[] | null {
  if (!ids.some(id => sameId(id, oldId))) return null
  return ids.map(id => (sameId(id, oldId) ? newId : id))
}

/** A reference or signature object: only its `ids` member changes. */
function replaceInReferenceObject(
  value: Record<string, unknown>,
  oldId: string,
  newId: string
): ReferenceReplacement {
  const ids = value.ids
  if (Array.isArray(ids)) {
    const next = replaceInIdList(ids, oldId, newId)
    return next ? { value: { ...value, ids: next }, replaced: true } : UNCHANGED(value)
  }
  if (sameId(ids, oldId)) return { value: { ...value, ids: newId }, replaced: true }
  return UNCHANGED(value)
}

function replaceInLineRows(
  rows: unknown[],
  oldId: string,
  newId: string,
  locator: AttachmentCellLocator
): ReferenceReplacement {
  let replaced = false
  const next = rows.map(row => {
    if (!isRecord(row)) return row
    if (locator.lineRowId != null && row.rowId !== locator.lineRowId) return row
    let changedRow: Record<string, unknown> | null = null
    for (const [key, cell] of Object.entries(row)) {
      if (isLineMetadataKey(key)) continue
      if (locator.lineColumnKey != null && key !== locator.lineColumnKey) continue
      if (!isRecord(cell) || !('ids' in cell)) continue
      const result = replaceInReferenceObject(cell, oldId, newId)
      if (!result.replaced) continue
      changedRow = { ...(changedRow ?? row), [key]: result.value }
    }
    if (!changedRow) return row
    replaced = true
    return changedRow
  })
  return replaced ? { value: next, replaced } : UNCHANGED(rows)
}

/**
 * The answer with `oldId` replaced by `newId`, every other part kept.
 *
 * For a repeating group the locator narrows the search to the row and column the file was
 * captured in; without one, any reference cell of any row is searched.
 */
export function replaceAttachmentReference(
  value: unknown,
  oldId: string,
  newId: string,
  locator: AttachmentCellLocator = {}
): ReferenceReplacement {
  const id = oldId.trim()
  if (value == null || !id) return UNCHANGED(value)
  if (isLineRows(value)) return replaceInLineRows(value, id, newId, locator)
  if (Array.isArray(value)) {
    const next = replaceInIdList(value, id, newId)
    return next ? { value: next, replaced: true } : UNCHANGED(value)
  }
  if (isRecord(value)) return replaceInReferenceObject(value, id, newId)
  return sameId(value, id) ? { value: newId, replaced: true } : UNCHANGED(value)
}
