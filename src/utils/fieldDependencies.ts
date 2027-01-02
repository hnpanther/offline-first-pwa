import type { FieldDefinition, FieldDependency, FieldStateGate } from '@/types/sync'
import {
  FIELD_SEVERITY_LABELS_FA,
  evaluateFieldSeverity,
  gateHolds,
  gateSummaryFa,
  stateConditionFieldKeys
} from '@/utils/fieldValidation'
import { lookupChoices } from '@/utils/lookupValue'
import { isUnitDataType, unitIdOf, unitLabel, type UnitChoice } from '@/utils/unitValue'

/**
 * Fields that wait for another answer (backend roadmap §84): shown, opened or made required only
 * while the condition holds.
 *
 * The rule is the server's `domain/FieldDependencies`, which decides again on every write; the
 * panel's `field-dependencies.js` is the third copy. `field-rule-vectors.json` holds the three equal.
 *
 * - A field that is not asked has no answer: it is removed on save, and blocks nothing.
 * - It counts as unanswered for the fields that wait for it, so a chain closes by itself.
 * - A box that is asked and not ticked is «خیر»; a box that is not asked is unanswered.
 * - A condition on a field this page does not have is not applied, and the field is simply asked.
 */
export interface DependencyState {
  asked(field: Pick<FieldDefinition, 'key'>): boolean
  required(field: Pick<FieldDefinition, 'key'>): boolean
}

type Field = Pick<FieldDefinition, 'key' | 'dataType' | 'required' | 'validation' | 'deleted'>
type Answers = Record<string, unknown> | null | undefined

const EFFECTS = new Set(['SHOW', 'ENABLE', 'REQUIRE'])
const OPS = new Set(['in', 'notIn', 'gt', 'gte', 'lt', 'lte', 'answered', 'notAnswered', 'severity'])
const lower = (key: unknown) => (typeof key === 'string' ? key.trim().toLowerCase() : '')

/** The stored condition, or null when there is none or it cannot be read: the field is then always asked. */
export function dependencyOf(field: Pick<FieldDefinition, 'validation'>): FieldDependency | null {
  const raw = field.validation?.dependsOn
  if (!raw || !EFFECTS.has(raw.effect) || !Array.isArray(raw.when) || raw.when.length === 0) return null
  return raw.when.every(c => c && lower(c.field) && OPS.has(c.op)) ? raw : null
}

export const hasDependentField = (fields: Array<Pick<FieldDefinition, 'validation'>>) =>
  fields.some(field => dependencyOf(field) != null)

export function evaluateDependencies(fields: Field[], answers: Answers): DependencyState {
  const byKey = new Map<string, Field>()
  for (const field of fields) if (!byKey.has(lower(field.key))) byKey.set(lower(field.key), field)
  const given = new Map<string, unknown>()
  for (const [key, value] of Object.entries(answers ?? {})) if (!given.has(lower(key))) given.set(lower(key), value)
  const known = new Map<string, boolean>()

  const visible = (key: string) => (!byKey.has(key) || isAsked(key) ? given.get(key) : undefined)
  const applies = (dependency: FieldDependency) => dependency.when.every(c => byKey.has(lower(c.field)))

  const holds = (condition: FieldDependency['when'][number]) => {
    const key = lower(condition.field)
    const source = byKey.get(key)!
    let answer = visible(key)
    if (condition.op === 'severity') {
      return gateHolds({ field: 'it', op: 'answered' }, { it: answer }) &&
        (condition.values ?? []).includes(ownSeverity(source, answer))
    }
    if (answer == null && source.dataType === 'checkbox' && isAsked(key)) {
      if (condition.op === 'in' || condition.op === 'notIn') answer = false
    }
    return gateHolds({ ...condition, field: 'it' } as FieldStateGate, { it: readable(answer) })
  }

  /** The answer's own band with its state conditions. The rate of change is not known while typing. */
  const ownSeverity = (source: Field, answer: unknown) => {
    const siblings = Object.fromEntries(
      stateConditionFieldKeys(source.validation).map(key => [key, readable(visible(lower(key)))]))
    return evaluateFieldSeverity(source.dataType, answer, source.validation, siblings).toUpperCase()
  }

  const met = (dependency: FieldDependency) =>
    dependency.match === 'ANY' ? dependency.when.some(holds) : dependency.when.every(holds)

  function isAsked(key: string): boolean {
    const before = known.get(key)
    if (before !== undefined) return before
    // The editor refuses a circle; one written some other way is asked rather than followed for ever.
    known.set(key, true)
    const field = byKey.get(key)
    const dependency = field && dependencyOf(field)
    const asked = !dependency || dependency.effect === 'REQUIRE' || !applies(dependency) || met(dependency)
    known.set(key, asked)
    return asked
  }

  return {
    asked: field => isAsked(lower(field.key)),
    required: ({ key }) => {
      const field = byKey.get(lower(key))
      if (!field || !isAsked(lower(key))) return false
      const dependency = dependencyOf(field)
      return field.required === true ||
        (dependency?.effect === 'REQUIRE' && applies(dependency) && met(dependency))
    }
  }
}

/** A reference-list answer is asked about by its codes, a unit by its id; every other answer as it is. */
function readable(value: unknown): unknown {
  if (value && typeof value === 'object' && (value as { type?: unknown }).type === 'unit') return unitIdOf(value)
  const items = Array.isArray(value) ? value : [value]
  if (!items.some(item => item && typeof item === 'object')) return value
  const codes = lookupChoices(value).map(choice => choice.code)
  return codes.length > 0 ? codes : value
}

/**
 * The fields that are asked with these answers, each `required` as it stands now. Every check that
 * walks the definitions of one page walks these; the same list when nothing on the page waits.
 */
export function askedFields<T extends Field>(fields: T[], answers: Answers): T[] {
  if (!hasDependentField(fields)) return fields
  const state = evaluateDependencies(fields, answers)
  return fields.filter(state.asked).map(field =>
    state.required(field) === (field.required === true) ? field : { ...field, required: state.required(field) })
}

/** The answers without those of fields that were not asked; the same object when nothing is removed. */
export function askedAnswers<A extends Answers>(answers: A, fields: Field[]): A {
  if (!answers || !hasDependentField(fields)) return answers
  const state = evaluateDependencies(fields, answers)
  const unasked = fields.filter(field => field.key in answers && !state.asked(field)).map(field => field.key)
  if (unasked.length === 0) return answers
  return Object.fromEntries(Object.entries(answers).filter(([key]) => !unasked.includes(key))) as A
}

/** The keys whose answers decide what is asked on this page, as the definitions spell them. */
export function dependencySourceKeys(fields: Field[]): string[] {
  const wanted = new Set<string>()
  const spelled = new Map(fields.map(field => [lower(field.key), field]))
  for (const field of fields) {
    for (const condition of dependencyOf(field)?.when ?? []) {
      const source = spelled.get(lower(condition.field))
      if (!source) continue
      wanted.add(source.key)
      if (condition.op !== 'severity') continue
      for (const gate of stateConditionFieldKeys(source.validation)) {
        const sibling = spelled.get(lower(gate))
        if (sibling) wanted.add(sibling.key)
      }
    }
  }
  return [...wanted]
}

/** «فقط وقتی …» beside a field that is not open yet. A unit is compared by its id and read by its name. */
export function dependencyReasonFa(
  field: Field, fields: Array<Pick<FieldDefinition, 'key' | 'label' | 'dataType'>>, units: UnitChoice[] = []
): string {
  const dependency = dependencyOf(field)
  if (!dependency) return ''
  const labelOf = (key: string) => fields.find(f => lower(f.key) === lower(key))?.label || key
  const valuesOf = (condition: FieldDependency['when'][number]) =>
    !isUnitDataType(fields.find(f => lower(f.key) === lower(condition.field))?.dataType) ? condition.values
      : condition.values?.map(id => {
        const unit = units.find(u => String(u.id) === String(id))
        return unit ? unitLabel(unit) : id
      })
  const parts = dependency.when.map(condition => condition.op === 'severity'
    ? `${labelOf(condition.field)} در وضعیت ${(condition.values ?? [])
        .map(v => FIELD_SEVERITY_LABELS_FA[v as keyof typeof FIELD_SEVERITY_LABELS_FA] ?? v).join(' یا ')}`
    : gateSummaryFa({ ...condition, field: labelOf(condition.field), values: valuesOf(condition) } as FieldStateGate))
  return `فقط وقتی ${parts.filter(Boolean).join(dependency.match === 'ANY' ? ' یا ' : ' و ')}`
}
