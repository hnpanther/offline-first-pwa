import { describe, expect, it } from 'vitest'
import {
  formEditorBaseDigest,
  recoveryChangedBehindEditor,
  stableJson,
  type FormEditorRecovery
} from '@/utils/formEditorRecovery'

/** Issue P-10: restored input is compared with the filing by content, not by its timestamp. */
describe('form editor recovery base', () => {
  const saved = { formData: { pressure: 4, note: 'نشتی' }, reporterUnitId: '3' }

  function stored(overrides: Partial<FormEditorRecovery> = {}): FormEditorRecovery {
    return {
      values: { pressure: 5 },
      unit: '3',
      base: 100,
      baseDigest: formEditorBaseDigest(saved),
      savedAt: 1,
      ...overrides
    }
  }

  it('is not a conflict when only this device’s own draft upload moved serverUpdatedAt', () => {
    // Save → the draft lane is acknowledged (serverUpdatedAt 100 → 250) → reload.
    expect(recoveryChangedBehindEditor(stored(), saved, 250)).toBe(false)
  })

  it('is a conflict when the answers or the filing unit changed behind the editor', () => {
    expect(recoveryChangedBehindEditor(stored(), { ...saved, formData: { pressure: 9, note: 'نشتی' } }, 250)).toBe(true)
    expect(recoveryChangedBehindEditor(stored(), { ...saved, reporterUnitId: '4' }, 100)).toBe(true)
  })

  it('ignores key order and undefined members', () => {
    const reordered = { formData: { note: 'نشتی', pressure: 4, gone: undefined }, reporterUnitId: '3' }
    expect(formEditorBaseDigest(reordered)).toBe(formEditorBaseDigest(saved))
    expect(stableJson({ b: [2, { d: 1, c: 0 }], a: null })).toBe('{"a":null,"b":[2,{"c":0,"d":1}]}')
  })

  it('treats a new filing with no row as an empty base', () => {
    const record = stored({ baseDigest: formEditorBaseDigest(null), base: undefined })
    expect(recoveryChangedBehindEditor(record, null, undefined)).toBe(false)
  })

  it('falls back to the timestamp for a record written before the digest existed', () => {
    const legacy = stored({ baseDigest: undefined })
    expect(recoveryChangedBehindEditor(legacy, saved, 100)).toBe(false)
    expect(recoveryChangedBehindEditor(legacy, saved, 250)).toBe(true)
  })

  it('has nothing to compare without a stored record', () => {
    expect(recoveryChangedBehindEditor(undefined, saved, 250)).toBe(false)
  })
})
