import { describe, expect, it } from 'vitest'
import { hasUnsavedAnswers } from './unsavedAnswers'

describe('hasUnsavedAnswers', () => {
  it('an untouched form whose fields registered empty defaults is not unsaved', () => {
    expect(hasUnsavedAnswers({ Ampere: '', Status: '', Picture: { type: 'attachment', ids: [] }, tags: [] }, {})).toBe(false)
    expect(hasUnsavedAnswers({ Ampere: '' }, undefined)).toBe(false)
  })
  it('a stored answer shown unchanged is not unsaved, whatever its type on the way back', () => {
    expect(hasUnsavedAnswers({ Ampere: '23.5', on: true }, { Ampere: '23.5', on: true })).toBe(false)
    expect(hasUnsavedAnswers({ count: '5' }, { count: 5 })).toBe(false)
    expect(hasUnsavedAnswers({ pick: { label: 'A', code: '1' } }, { pick: { code: '1', label: 'A' } })).toBe(false)
  })
  it('typing, clearing and adding a photo are unsaved', () => {
    expect(hasUnsavedAnswers({ Ampere: '31.2' }, {})).toBe(true)
    expect(hasUnsavedAnswers({ Ampere: '' }, { Ampere: '23.5' })).toBe(true)
    expect(hasUnsavedAnswers({ Picture: { type: 'attachment', ids: ['a'] } }, {})).toBe(true)
    expect(hasUnsavedAnswers({ tags: ['x', 'y'] }, { tags: ['x'] })).toBe(true)
  })
  it('a stored answer the form does not show, and a computed value, are not edits', () => {
    expect(hasUnsavedAnswers({ Ampere: '1' }, { Ampere: '1', retired: 'x' })).toBe(false)
    expect(hasUnsavedAnswers({ dp: { type: 'calculated', value: '2' } }, { dp: { type: 'calculated', value: '1' } })).toBe(false)
  })
})
