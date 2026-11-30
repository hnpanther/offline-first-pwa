import { describe, expect, it } from 'vitest'
import { parameterBand, parameterReadingText, parameterSeverity, parameterValueKind } from './parameterReading'

const pressure = {
  warning: { min: 10, max: 20 },
  danger: { max: 40 },
}

describe('parameterBand', () => {
  it('prints the standard range and colours a value outside it', () => {
    const band = parameterBand(pressure)
    expect(band.warningText).toBe('10–20')
    expect(band.dangerText).toBe('≤ 40')
    expect(parameterSeverity(band, 15)).toBe('ok')
    expect(parameterSeverity(band, 25)).toBe('warning')
    expect(parameterSeverity(band, 41)).toBe('danger')
  })

  it('an asset that only re-bands the warning still shows that limit', () => {
    const band = parameterBand({ warning: { max: 27.7 } })
    expect(band.warningText).toBe('≤ 27.7')
    expect(band.dangerText).toBeNull()
    expect(parameterSeverity(band, 101)).toBe('warning')
  })

  it('a select parameter is a choice and a number stays a number', () => {
    expect(parameterValueKind('select')).toBe('choice')
    expect(parameterValueKind('multiselect')).toBe('choice')
    expect(parameterValueKind('checkbox')).toBe('checkbox')
    expect(parameterValueKind('number')).toBe('number')
    expect(parameterValueKind(undefined)).toBe('number')
    expect(parameterValueKind('text')).toBe('text')
    expect(parameterValueKind('image')).toBe('media')
    expect(parameterValueKind('audio')).toBe('media')
    expect(parameterValueKind('video')).toBe('media')
    expect(parameterReadingText('number', 12)).toBe('12')
    expect(parameterReadingText('lookup', { code: 'P-1', label: 'پمپ' })).toBe('پمپ · P-1')
    expect(parameterReadingText('asset', { assetId: 4, code: 'A-1', label: 'پمپ' })).toBe('پمپ · A-1')
    expect(parameterReadingText('image', { ids: ['a', 'b'] })).toBe('2 تصویر')
    expect(parameterReadingText(undefined, { ids: ['a'] })).not.toContain('object')
  })

  it('a state gate still shows the range and does not colour the value', () => {
    const band = parameterBand({ ...pressure, conditions: [{ when: { field: 'run', op: 'in' } }] })
    expect(band.warningText).toBe('10–20')
    expect(band.dangerMax).toBeNull()
    expect(parameterSeverity(band, 41)).toBeNull()
  })
})
