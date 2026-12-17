/**
 * Whether a form shows answers that differ from what is stored — the question the back button
 * asks before it closes a form that would discard them (services/navigation/backNavigation.ts).
 *
 * Not react-hook-form's `isDirty`: that compares with the form's default values, and a field that
 * registers itself after the form was filled (every Controller with its own default) makes an
 * untouched form read as dirty. This compares what the operator sees with what is saved.
 *
 * Only the keys on the form count: an answer stored for a field the form no longer shows cannot
 * have been edited. Empty is empty whatever its shape — `''`, `null`, `undefined`, `[]`, `{}` —
 * and a number equals its text (`5` and `"5"`), because inputs hand back text. A value the server
 * computes (`{type: 'calculated'}`) is never the operator's edit.
 */
export function hasUnsavedAnswers(
  current: Record<string, unknown>,
  stored: Record<string, unknown> | undefined
): boolean {
  const saved = stored ?? {}
  for (const key of Object.keys(current)) {
    const a = current[key]
    const b = saved[key]
    if (isComputed(a) || isComputed(b)) continue
    if (isEmpty(a) && isEmpty(b)) continue
    if (canonical(a) !== canonical(b)) return true
  }
  return false
}

function isComputed(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'calculated'
}

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') {
    const ids = (value as { ids?: unknown }).ids
    if (Array.isArray(ids)) return ids.length === 0
    return Object.keys(value as object).length === 0
  }
  return false
}

function canonical(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}'
  }
  return String(value)
}
