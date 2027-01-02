import type { FieldDefinition } from '@/types/sync'
import { matchesSearch } from '@/utils/persianSearch'

/**
 * The answer of a form field of type `unit` (backend V92): one operational unit,
 * `{ type, unitId, code, name }`. The server writes the code and the name again when it stores it.
 */
export interface UnitChoice {
  id: number | string
  code?: string | null
  name?: string | null
}

export const isUnitDataType = (dataType: string | undefined) => dataType === 'unit'

/** The chosen unit's id as text, or null for no answer. */
export function unitIdOf(value: unknown): string | null {
  const raw = value && typeof value === 'object' ? (value as { unitId?: unknown }).unitId : value
  const text = raw == null ? '' : String(raw).trim()
  return /^[1-9][0-9]*$/.test(text) ? text : null
}

export const unitLabel = (unit: UnitChoice) =>
  !unit.name ? (unit.code ?? String(unit.id)) : unit.code && unit.code !== unit.name ? `${unit.name} · ${unit.code}` : unit.name

export function unitDisplay(value: unknown): string | null {
  const id = unitIdOf(value)
  if (id == null) return null
  const stored = value && typeof value === 'object' ? value as { code?: string; name?: string } : {}
  return unitLabel({ id, code: stored.code, name: stored.name })
}

export const unitAnswer = (unit: UnitChoice) => ({ type: 'unit' as const, unitId: unit.id, code: unit.code ?? null, name: unit.name ?? null })

/** The units this field offers: those its author listed, or all the form brought with it. */
export function offeredUnits(field: Pick<FieldDefinition, 'validation'>, units: UnitChoice[]): UnitChoice[] {
  const listed = field.validation?.unitChoices
  if (!Array.isArray(listed)) return units
  const ids = new Set(listed.map(String))
  return units.filter(unit => ids.has(String(unit.id)))
}

/** The form as it is now, then what the draft kept from the day it was started. */
export function knownUnits(live: UnitChoice[] | undefined, kept: UnitChoice[] | undefined): UnitChoice[] {
  const byId = new Map<string, UnitChoice>()
  for (const unit of [...(live ?? []), ...(kept ?? [])]) if (!byId.has(String(unit.id))) byId.set(String(unit.id), unit)
  return [...byId.values()]
}

/** The unit to show as chosen. One chosen earlier is still shown after the author has taken it off the list. */
export function chosenUnit(offered: UnitChoice[], value: unknown): UnitChoice | null {
  const id = unitIdOf(value)
  if (id == null) return null
  const stored = value && typeof value === 'object' ? value as { code?: string; name?: string } : {}
  return offered.find(unit => String(unit.id) === id) ?? { id, code: stored.code, name: stored.name }
}

/** How many a list shows at once; more are found by typing. */
export const UNIT_RESULTS = 50

export const searchUnits = (units: UnitChoice[], term: string) =>
  units.filter(unit => matchesSearch(`${unit.name ?? ''} ${unit.code ?? ''}`, term)).slice(0, UNIT_RESULTS)
