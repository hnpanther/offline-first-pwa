import type { FieldDefinition } from '@/types/sync'

/** One item of a form layout. An instruction has no key and is not an answer. */
export interface FormLayoutItem {
  type?: string | null
  key?: string | null
  id?: number | string | null
  body?: string | null
}

export type FormLayoutSlot =
  | { kind: 'note'; id: string; body: string }
  | { kind: 'field'; def: FieldDefinition }

/** Frozen read-only texts of one round. An asset copy already includes its class texts. */
export interface RoundLayout {
  questions?: FormLayoutItem[] | null
  classes?: Record<string, FormLayoutItem[] | null | undefined> | null
  assets?: Record<string, FormLayoutItem[] | null | undefined> | null
}

function hasNote(items?: FormLayoutItem[] | null): boolean {
  return (items ?? []).some(item => item?.type === 'instruction' && item.body?.trim())
}

export function layoutForQuestions(layout?: RoundLayout | null): FormLayoutItem[] | undefined {
  return hasNote(layout?.questions) ? layout?.questions ?? undefined : undefined
}

export function layoutForAsset(
  layout: RoundLayout | null | undefined,
  classId?: number | string | null,
  assetId?: number | string | null
): FormLayoutItem[] | undefined {
  if (!layout) return undefined
  const own = assetId != null && assetId !== '' ? layout.assets?.[String(assetId)] : undefined
  if (hasNote(own)) return own ?? undefined
  const classLayout = classId != null && classId !== '' ? layout.classes?.[String(classId)] : undefined
  return hasNote(classLayout) ? classLayout ?? undefined : undefined
}

/**
 * The fields in their own order, with each note of the layout immediately before the next field
 * the layout names that this form has; a note with no such field after it closes the list.
 *
 * The fields never move: adding a note used to push every parameter an asset adds of its own to
 * the end, because a class layout does not name those and anything unnamed was appended (backend
 * AGENTS.md #282). A field the layout names but the form no longer has is skipped, and its note
 * moves on to the next field. The panel's `FormLayout.rows` applies the same rule.
 */
export function formLayoutSlots(
  fields: FieldDefinition[],
  layout?: FormLayoutItem[] | null
): FormLayoutSlot[] {
  const sorted = [...fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const hasInstruction = (layout ?? []).some(item => item?.type === 'instruction' && item.body?.trim())
  if (!hasInstruction) return sorted.map(def => ({ kind: 'field', def }))

  const present = new Set(sorted.map(def => def.key))
  const notesBefore = new Map<string, Array<{ id: string; body: string }>>()
  let pending: Array<{ id: string; body: string }> = []
  let noteIndex = 0
  for (const item of layout ?? []) {
    if (item?.type === 'instruction') {
      if (item.body?.trim()) pending.push({ id: String(item.id ?? `n${noteIndex}`), body: item.body })
      noteIndex += 1
      continue
    }
    if (item?.type === 'field' && item.key && present.has(item.key) && pending.length > 0) {
      notesBefore.set(item.key, [...(notesBefore.get(item.key) ?? []), ...pending])
      pending = []
    }
  }
  const used = new Set<string>()
  const slots: FormLayoutSlot[] = []
  for (const def of sorted) {
    if (used.has(def.key)) continue
    used.add(def.key)
    for (const note of notesBefore.get(def.key) ?? []) slots.push({ kind: 'note', ...note })
    slots.push({ kind: 'field', def })
  }
  for (const note of pending) slots.push({ kind: 'note', ...note })
  return slots
}
