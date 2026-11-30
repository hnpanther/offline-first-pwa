import { describe, expect, it } from 'vitest'
import { parameterBand, parameterSeverity } from './parameterReading'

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

  it('a state gate still shows the range and does not colour the value', () => {
    const band = parameterBand({ ...pressure, conditions: [{ when: { field: 'run', op: 'in' } }] })
    expect(band.warningText).toBe('10–20')
    expect(band.dangerMax).toBeNull()
    expect(parameterSeverity(band, 41)).toBeNull()
  })
})
