import { describe, expect, it } from 'vitest'
import { formLayoutSlots, layoutForAsset, layoutForQuestions, type FormLayoutItem } from './formLayout'
import type { FieldDefinition } from '@/types/sync'

function field(key: string, order: number): FieldDefinition {
  return {
    id: key, classId: '1', key, label: key, dataType: 'text', order, required: false,
    createdAt: 0, updatedAt: 0, version: 1, deleted: false, synced: true
  }
}

describe('formLayoutSlots', () => {
  it('keeps field order when there is no instruction', () => {
    const slots = formLayoutSlots([field('b', 2), field('a', 1)], null)
    expect(slots.map(slot => (slot.kind === 'field' ? slot.def.key : slot.body))).toEqual(['a', 'b'])
  })

  it('places the instruction before the field that shares its position and never as an answer', () => {
    const layout: FormLayoutItem[] = [
      { type: 'field', key: 'temp' },
      { type: 'instruction', id: 7, body: 'ببندید شیر را' },
      { type: 'field', key: 'note' }
    ]
    const slots = formLayoutSlots([field('note', 2), field('temp', 1)], layout)
    expect(slots.map(slot => slot.kind)).toEqual(['field', 'note', 'field'])
    expect(slots[1]).toMatchObject({ kind: 'note', body: 'ببندید شیر را' })
    expect(slots.filter(slot => slot.kind === 'field').map(slot => slot.def.key)).toEqual(['temp', 'note'])
  })

  it('appends a field the layout forgot', () => {
    const slots = formLayoutSlots(
      [field('kept', 1), field('extra', 2)],
      [{ type: 'instruction', body: 'بخوانید' }, { type: 'field', key: 'kept' }]
    )
    expect(slots.map(slot => (slot.kind === 'field' ? slot.def.key : 'note'))).toEqual(['note', 'kept', 'extra'])
  })

  it("never moves an asset's own parameter when the class layout has a note (backend AGENTS.md #282)", () => {
    // The class layout names only class fields; the asset adds «vib» at order 2 of its own.
    const classLayout: FormLayoutItem[] = [
      { type: 'field', key: 'temp' },
      { type: 'instruction', id: 1, body: 'پیش از فشار' },
      { type: 'field', key: 'pressure' }
    ]
    const slots = formLayoutSlots([field('temp', 1), field('vib', 2), field('pressure', 3)], classLayout)
    expect(slots.map(slot => (slot.kind === 'field' ? slot.def.key : slot.body)))
      .toEqual(['temp', 'vib', 'پیش از فشار', 'pressure'])
  })

  it('moves a note whose field is gone to the next field, and closes the list with one that has none', () => {
    const layout: FormLayoutItem[] = [
      { type: 'instruction', id: 1, body: 'اول' },
      { type: 'field', key: 'removed' },
      { type: 'field', key: 'kept' },
      { type: 'instruction', id: 2, body: 'آخر' }
    ]
    const slots = formLayoutSlots([field('kept', 5)], layout)
    expect(slots.map(slot => (slot.kind === 'field' ? slot.def.key : slot.body))).toEqual(['اول', 'kept', 'آخر'])
  })
})

describe('round layout', () => {
  const note = (body: string): FormLayoutItem => ({ type: 'instruction', body })

  it('uses the asset copy when that asset has its own text', () => {
    const layout = {
      classes: { '4': [note('کلاس')] },
      assets: { '9': [note('همین تجهیز')] }
    }
    expect(layoutForAsset(layout, 4, 9)?.[0].body).toBe('همین تجهیز')
    expect(layoutForAsset(layout, 4, 8)?.[0].body).toBe('کلاس')
    expect(layoutForQuestions(layout)).toBeUndefined()
  })
})
