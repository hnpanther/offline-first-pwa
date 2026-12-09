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
 * Field order when the form has no instruction. Otherwise the published layout, with any field
 * the layout does not name appended so a note cannot hide an answer.
 */
export function formLayoutSlots(
  fields: FieldDefinition[],
  layout?: FormLayoutItem[] | null
): FormLayoutSlot[] {
  const sorted = [...fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const hasInstruction = (layout ?? []).some(item => item?.type === 'instruction' && item.body?.trim())
  if (!hasInstruction) return sorted.map(def => ({ kind: 'field', def }))

  const byKey = new Map(sorted.map(def => [def.key, def]))
  const used = new Set<string>()
  const slots: FormLayoutSlot[] = []
  for (const item of layout ?? []) {
    if (item?.type === 'instruction') {
      if (item.body?.trim()) slots.push({ kind: 'note', id: String(item.id ?? slots.length), body: item.body })
      continue
    }
    if (item?.type === 'field' && item.key && byKey.has(item.key) && !used.has(item.key)) {
      used.add(item.key)
      slots.push({ kind: 'field', def: byKey.get(item.key)! })
    }
  }
  for (const def of sorted) {
    if (!used.has(def.key)) slots.push({ kind: 'field', def })
  }
  return slots
}
