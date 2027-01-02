import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { FieldDefinition } from '@/types/sync'
import { UnitFieldInput } from '@/components/forms/UnitFieldInput'
import { buildValidationRules } from '@/components/forms/DynamicClassForm'
import { dependencyReasonFa } from './fieldDependencies'
import { isFieldValueBlank } from './formDataValidation'
import { chosenUnit, knownUnits, offeredUnits, searchUnits, unitAnswer, unitDisplay, unitIdOf, UNIT_RESULTS, type UnitChoice } from './unitValue'

const electric: UnitChoice = { id: 7, code: 'ELEC', name: 'تعمیرات برق' }
const mechanic: UnitChoice = { id: 8, code: 'MECH', name: 'تعمیرات مکانیک' }
const field = (unitChoices?: 'ALL' | number[]) =>
  ({ key: 'team', label: 'واحد مسئول', dataType: 'unit', order: 1, validation: { unitChoices } }) as unknown as FieldDefinition

describe('a unit answer (backend V92)', () => {
  it('names the unit, and reads its id from an object, a number or a text', () => {
    expect(unitAnswer(electric)).toEqual({ type: 'unit', unitId: 7, code: 'ELEC', name: 'تعمیرات برق' })
    expect([unitAnswer(electric), 7, '7', { unitId: '7' }].map(unitIdOf)).toEqual(['7', '7', '7', '7'])
    expect([null, undefined, '', 0, -7, 'برق', {}, { unitId: null }].map(unitIdOf)).toEqual(Array(8).fill(null))
    expect(unitDisplay(unitAnswer(electric))).toBe('تعمیرات برق · ELEC')
    expect(unitDisplay({ unitId: 7, code: 'ELEC' })).toBe('ELEC')
    expect(unitDisplay(null)).toBeNull()
  })

  it('offers what the author listed, or every unit', () => {
    expect(offeredUnits(field([8]), [electric, mechanic])).toEqual([mechanic])
    expect(offeredUnits(field('ALL'), [electric, mechanic])).toEqual([electric, mechanic])
    expect(offeredUnits(field(), [electric, mechanic])).toEqual([electric, mechanic])
    expect(offeredUnits(field([]), [electric, mechanic])).toEqual([])
  })

  it('a draft keeps its own units after the form has left the tablet, and takes the newer name while it is here', () => {
    expect(knownUnits(undefined, [electric])).toEqual([electric])
    expect(knownUnits([{ ...electric, id: '7', name: 'نام تازه' }], [electric, mechanic]).map(u => u.name)).toEqual(['نام تازه', 'تعمیرات مکانیک'])
  })

  it('is found by part of its name or code, whatever keyboard typed it, a screenful at a time', () => {
    expect(searchUnits([electric, mechanic], 'تعميرات مكان')).toEqual([mechanic])
    expect(searchUnits([electric, mechanic], 'elec')).toEqual([electric])
    expect(searchUnits(Array.from({ length: 900 }, (_, i) => ({ id: i + 1, name: `واحد ${i}` })), '')).toHaveLength(UNIT_RESULTS)
  })

  it('an unanswered required field blocks the final submit, an answered one does not', () => {
    expect(isFieldValueBlank(unitAnswer(electric), 'unit')).toBe(false)
    expect(isFieldValueBlank({ type: 'unit' }, 'unit')).toBe(true)
    const rule = buildValidationRules({ ...field(), required: true }).validate as (v: unknown) => unknown
    expect(rule(unitAnswer(electric))).toBe(true)
    expect(rule(null)).toBe('این فیلد الزامی است')
  })

  it('the waiting field says the name of the unit it waits for, not its number', () => {
    const waits = { ...field(), key: 'why', label: 'علت', dataType: 'text', validation: { dependsOn: { v: 1, effect: 'ENABLE', match: 'ALL',
      when: [{ field: 'team', op: 'in', values: ['7', '99'] }] } } } as unknown as FieldDefinition
    expect(dependencyReasonFa(waits, [field(), waits], [electric])).toBe('فقط وقتی واحد مسئول یکی از: تعمیرات برق · ELEC، 99')
  })

  it('shows a unit the author has since taken off the list, under the name it was chosen with', () => {
    expect(chosenUnit([mechanic], unitAnswer(electric))).toEqual({ ...electric, id: '7' })
    expect(chosenUnit([{ ...mechanic, name: 'نام تازه' }], unitAnswer(mechanic))?.name).toBe('نام تازه')
    expect(chosenUnit([mechanic], null)).toBeNull()
    expect(renderToStaticMarkup(createElement(UnitFieldInput, { def: field([8]), units: [], value: unitAnswer(electric), onChange: () => {} })))
      .toContain('واحد مسئول')
  })
})
