import { describe, expect, it } from 'vitest'
import vectors from './calculation-vectors.json'
import {
  calculationDisplay,
  calculationOperandKeys,
  compute,
  formulaText,
  isCalculatedValue,
  previewCalculation
} from './calculation'

/**
 * Backend roadmap §64: the tablet's preview must agree with the server's stamp to the last digit.
 * The same file runs through `CalculationArithmeticTest` on the server.
 */
describe('calculation — the shared vectors', () => {
  for (const c of vectors.cases as Array<{ name: string; op: string; scale: number; operands: unknown[]; expect?: string; reason?: string }>) {
    it(c.name, () => {
      const result = compute(c.op, c.scale, c.operands)
      if (c.expect != null) {
        expect(result).toEqual({ value: c.expect })
      } else {
        expect(result).toEqual({ reason: c.reason })
      }
    })
  }
})

describe('calculation — the shared formulas (backend roadmap §85)', () => {
  for (const c of vectors.formulas as Array<{ name: string; formula: never; answers: Record<string, string>; expect?: string | null; reason?: string }>) {
    it(c.name, () => {
      const def = { validation: { calculation: c.formula } }
      const types = Object.fromEntries(calculationOperandKeys(def).map(k => [k, 'number']))
      const result = previewCalculation(def, c.answers, types)
      if (c.reason) expect(result).toEqual({ reason: c.reason })
      else expect(result).toEqual(c.expect == null ? null : { value: c.expect })
    })
  }

  it('writes a group in the words of the panel', () => {
    const calculation = {
      v: 2, op: 'grouped' as const, scale: 2,
      expr: { op: 'multiply' as const, operands: [{ group: { op: 'average' as const, operands: ['a', 'b'], skipEmpty: true, minAnswered: 1 } }, { group: { op: 'subtract' as const, operands: ['c', 'd'] } }] }
    }
    expect(formulaText({ validation: { calculation } }, k => k)).toBe('میانگین(a، b؛ دست‌کم 1 پاسخ) × (c − d)')
  })
})

describe('calculation — the preview of one field', () => {
  const dp = { validation: { calculation: { op: 'subtract' as const, scale: 2, operands: ['p_out', 'p_in'] } } }
  const kw = { validation: { calculation: { op: 'multiply' as const, scale: 1, operands: [{ field: 'p_out' }, { const: '1.5' }] } } }
  const types = { p_out: 'number', p_in: 'number', note: 'text' }

  it('shows nothing until an operand is answered, as the server stores nothing', () => {
    expect(previewCalculation(dp, {}, types)).toBeNull()
    expect(previewCalculation(dp, { p_out: '' }, types)).toBeNull()
  })

  it('a missing operand is never zero', () => {
    expect(previewCalculation(dp, { p_out: '5' }, types)).toEqual({ reason: 'MISSING_OPERAND' })
    expect(calculationDisplay({ reason: 'MISSING_OPERAND' })).toBe('— (ورودی ناقص)')
  })

  it('computes with a constant and rounds like the server', () => {
    expect(previewCalculation(dp, { p_out: '5.2', p_in: '4.35' }, types)).toEqual({ value: '0.85' })
    expect(previewCalculation(kw, { p_out: '7.25' }, types)).toEqual({ value: '10.9' })
  })

  it('an operand that is not a number field reads nothing', () => {
    const bad = { validation: { calculation: { op: 'sum' as const, operands: ['p_out', 'note'] } } }
    expect(previewCalculation(bad, { p_out: '1', note: '2' }, types)).toEqual({ reason: 'INVALID_OPERAND' })
  })

  it('a malformed formula previews nothing rather than a wrong number', () => {
    expect(previewCalculation({ validation: { calculation: { op: 'power', operands: ['a', 'b'] } as never } }, { a: '1', b: '2' }, types)).toBeNull()
    expect(previewCalculation({ validation: { calculation: { op: 'sum', scale: 9, operands: ['p_out', 'p_in'] } } }, { p_out: '1', p_in: '2' }, types)).toBeNull()
  })

  it('reads the stored value the server stamped', () => {
    const stored = { type: 'calculated', value: '2.50', state: 'OK', formulaHash: 'sha256:x' }
    expect(isCalculatedValue(stored)).toBe(true)
    expect(calculationDisplay(stored as never)).toBe('2.50')
    expect(calculationDisplay({ type: 'calculated', state: 'UNAVAILABLE', reason: 'DIVIDE_BY_ZERO' } as never)).toBe('— (تقسیم بر صفر)')
  })

  it('names its operands and writes its formula', () => {
    expect(calculationOperandKeys(kw)).toEqual(['p_out'])
    expect(formulaText(dp, k => (k === 'p_out' ? 'خروجی' : 'ورودی'))).toBe('خروجی − ورودی')
  })
})

describe('calculation — the bands judge the stamped number', () => {
  it('warns and dangers on the computed value, and never on an unavailable one', async () => {
    const { evaluateFieldSeverity } = await import('./fieldValidation')
    const bands = { warning: { max: 1 }, danger: { max: 2 } }
    const ok = (value: string) => ({ type: 'calculated', state: 'OK', value })
    expect(evaluateFieldSeverity('calculated', ok('0.85'), bands)).toBe('ok')
    expect(evaluateFieldSeverity('calculated', ok('1.50'), bands)).toBe('warning')
    expect(evaluateFieldSeverity('calculated', ok('2.50'), bands)).toBe('danger')
    expect(evaluateFieldSeverity('calculated', { type: 'calculated', state: 'UNAVAILABLE', reason: 'MISSING_OPERAND' }, bands)).toBe('ok')
    expect(evaluateFieldSeverity('calculated', '99', bands)).toBe('ok')
  })
})
