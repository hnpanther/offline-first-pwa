import type { CalculationFormula, CalculationOperand, FieldDefinition } from '@/types/sync'

/**
 * A calculated field's value on the tablet (backend roadmap §64) — the PREVIEW only.
 *
 * The server is the only writer: whatever the tablet holds under a calculated key is discarded
 * and recomputed by `CalculatedValues` from the operands it receives. This module exists so the
 * operator sees the number while typing, offline, and it must therefore agree with the server to
 * the last digit. Both sides run `calculation-vectors.json`; the backend test fails when its copy
 * and this one differ.
 *
 * Decimal arithmetic on scaled BigInts — never floating point: 0.1 + 0.2 must be 0.30.
 *  - An operand is at most 15 significant digits and 6 decimals; Persian and Arabic-Indic digits,
 *    «٫» and «−» are read as ASCII. An exponent is not a number here.
 *  - sum, subtract, multiply, min and max are exact; divide is taken to 12 decimals, HALF_UP.
 *  - The result is rounded to the field's scale, HALF_UP (half away from zero), and written with
 *    exactly that many decimals; −0 is written 0. More than 15 integer digits is OVERFLOW.
 *  - A missing operand is MISSING_OPERAND — never zero; missing wins over invalid.
 */

export type CalculationReason = 'MISSING_OPERAND' | 'INVALID_OPERAND' | 'DIVIDE_BY_ZERO' | 'OVERFLOW'

export interface CalculationResult {
  value?: string
  reason?: CalculationReason
}

/** What the server stores under a calculated key. */
export interface CalculatedValue {
  type: 'calculated'
  value?: string
  state: 'OK' | 'UNAVAILABLE'
  reason?: CalculationReason
  formulaHash?: string
}

export const CALCULATION_REASON_FA: Record<CalculationReason, string> = {
  MISSING_OPERAND: 'ورودی ناقص',
  INVALID_OPERAND: 'ورودی نامعتبر',
  DIVIDE_BY_ZERO: 'تقسیم بر صفر',
  OVERFLOW: 'عدد بیش از حد بزرگ'
}

const MAX_SIGNIFICANT_DIGITS = 15
const MAX_SCALE = 6
const DIVISION_SCALE = 12
const MAX_INTEGER_DIGITS = 15
const OPS = new Set(['sum', 'subtract', 'multiply', 'divide', 'min', 'max'])

interface Decimal {
  u: bigint
  s: number
}

const pow10 = (n: number): bigint => 10n ** BigInt(n)
const abs = (v: bigint): bigint => (v < 0n ? -v : v)

export function isCalculatedDataType(dataType: string | undefined): boolean {
  return dataType === 'calculated'
}

export function isCalculatedValue(value: unknown): value is CalculatedValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (value as { type?: unknown }).type === 'calculated'
}

/** Persian / Arabic-Indic digits, «٫» and «−» to ASCII. «،» is NOT a decimal point. */
export function normaliseDigits(text: string): string {
  let out = ''
  for (const ch of text.trim()) {
    const c = ch.charCodeAt(0)
    if (c >= 0x06f0 && c <= 0x06f9) out += String.fromCharCode(48 + c - 0x06f0)
    else if (c >= 0x0660 && c <= 0x0669) out += String.fromCharCode(48 + c - 0x0660)
    else if (c === 0x066b) out += '.'
    else if (c === 0x2212) out += '-'
    else out += ch
  }
  return out
}

/** An operand as this arithmetic reads it, or null when it is not one. */
function parseDecimal(raw: unknown): Decimal | null {
  let text: string
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null
    text = String(raw)
  } else if (typeof raw === 'string') {
    text = normaliseDigits(raw)
  } else {
    return null
  }
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text)
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null
  const negative = m[1] === '-'
  const fraction = (m[3] ?? '').replace(/0+$/, '')
  const digits = ((m[2] || '0') + fraction).replace(/^0+/, '') || '0'
  if (fraction.length > MAX_SCALE) return null
  const unscaled = BigInt(digits)
  if (unscaled !== 0n && digits.length > MAX_SIGNIFICANT_DIGITS) return null
  return { u: negative ? -unscaled : unscaled, s: unscaled === 0n ? 0 : fraction.length }
}

function align(a: Decimal, s: number): bigint {
  return a.u * pow10(s - a.s)
}

/** Divides by 10^n, rounding half away from zero (Java's HALF_UP). */
function roundDown(u: bigint, n: number): bigint {
  if (n <= 0) return u * pow10(-n)
  const d = pow10(n)
  const q = abs(u) / d
  const r = abs(u) % d
  const rounded = r * 2n >= d ? q + 1n : q
  return u < 0n ? -rounded : rounded
}

function compare(a: Decimal, b: Decimal): number {
  const s = Math.max(a.s, b.s)
  const x = align(a, s)
  const y = align(b, s)
  return x < y ? -1 : x > y ? 1 : 0
}

function format(u: bigint, scale: number): string {
  const negative = u < 0n
  let digits = abs(u).toString()
  if (scale > 0) {
    digits = digits.padStart(scale + 1, '0')
    digits = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
  }
  return negative && u !== 0n ? `-${digits}` : digits
}

/** One operation over operands already read, rounded once to `scale`. */
function apply(op: string, values: Decimal[], scale: number): CalculationResult {
  let result: Decimal
  switch (op) {
    case 'sum':
    case 'subtract': {
      const s = Math.max(...values.map(v => v.s))
      let u = align(values[0], s)
      for (const v of values.slice(1)) u = op === 'sum' ? u + align(v, s) : u - align(v, s)
      result = { u, s }
      break
    }
    case 'multiply':
      result = values.reduce((acc, v) => ({ u: acc.u * v.u, s: acc.s + v.s }), { u: 1n, s: 0 })
      break
    case 'divide': {
      const [a, b] = values
      if (b.u === 0n) return { reason: 'DIVIDE_BY_ZERO' }
      // a / b to DIVISION_SCALE decimals: (a.u·10^(12 − a.s + b.s)) / b.u, the exact quotient
      // rounded half away from zero — BigDecimal.divide(b, 12, HALF_UP).
      const numerator = abs(a.u) * pow10(DIVISION_SCALE - a.s + b.s)
      const divisor = abs(b.u)
      let q = numerator / divisor
      if ((numerator % divisor) * 2n >= divisor) q += 1n
      const negative = (a.u < 0n) !== (b.u < 0n)
      result = { u: negative ? -q : q, s: DIVISION_SCALE }
      break
    }
    case 'min':
      result = values.reduce((a, b) => (compare(a, b) <= 0 ? a : b))
      break
    case 'max':
      result = values.reduce((a, b) => (compare(a, b) >= 0 ? a : b))
      break
    default:
      return { reason: 'INVALID_OPERAND' }
  }
  const rounded = roundDown(result.u, result.s - scale)
  if (abs(rounded) >= pow10(MAX_INTEGER_DIGITS + scale)) return { reason: 'OVERFLOW' }
  return { value: format(rounded, scale) }
}

function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  return true
}

/**
 * The operation over raw answers, in order: a constant is a decimal string, an unanswered operand
 * is missing, anything else this arithmetic cannot read as a number is invalid. Missing wins over
 * invalid; both win over the operation. `calculation-vectors.json` runs through this.
 */
export function compute(op: string, scale: number, rawOperands: unknown[]): CalculationResult {
  let missing = false
  let invalid = false
  const values: Decimal[] = []
  for (const raw of rawOperands) {
    if (!isAnswered(raw)) {
      missing = true
      continue
    }
    const v = parseDecimal(raw)
    if (v == null) invalid = true
    else values.push(v)
  }
  if (missing) return { reason: 'MISSING_OPERAND' }
  if (invalid) return { reason: 'INVALID_OPERAND' }
  return apply(op, values, scale)
}

interface ParsedFormula {
  op: string
  scale: number
  operands: Array<{ field?: string; constant?: string }>
}

function parseFormula(formula: CalculationFormula | undefined): ParsedFormula | null {
  if (!formula || !OPS.has(String(formula.op))) return null
  const scale = formula.scale == null ? 2 : Number(formula.scale)
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) return null
  const operands = (formula.operands ?? []).map((o: CalculationOperand) =>
    typeof o === 'string' ? { field: o } : 'field' in o ? { field: o.field } : { constant: o.const })
  if (operands.length < 2) return null
  return { op: String(formula.op), scale, operands }
}

/**
 * The preview of one calculated field from the answers in hand — the same rules as the server's
 * stamp: nothing when no field operand is answered yet, MISSING_OPERAND when some are.
 *
 * @param typeByKey the data type of each sibling field; an operand that is not a number field
 *                  reads nothing (INVALID_OPERAND), as on the server
 */
export function previewCalculation(
  def: Pick<FieldDefinition, 'validation'>,
  answers: Record<string, unknown> | undefined,
  typeByKey: Record<string, string | undefined>
): CalculationResult | null {
  const formula = parseFormula(def.validation?.calculation)
  if (!formula) return null
  let anyAnswered = false
  let wrongType = false
  const raw: unknown[] = []
  for (const operand of formula.operands) {
    if (operand.field == null) {
      raw.push(operand.constant)
      continue
    }
    const answer = answers?.[operand.field]
    if (isAnswered(answer)) {
      anyAnswered = true
      if (typeByKey[operand.field] !== 'number') wrongType = true
    }
    raw.push(answer)
  }
  if (!anyAnswered) return null
  if (wrongType) return { reason: 'INVALID_OPERAND' }
  return compute(formula.op, formula.scale, raw)
}

/** The field keys a formula reads — what a preview has to watch. */
export function calculationOperandKeys(def: Pick<FieldDefinition, 'validation'>): string[] {
  const formula = parseFormula(def.validation?.calculation)
  return formula ? formula.operands.flatMap(o => (o.field == null ? [] : [o.field])) : []
}

/** What a reader shows: the number, or «— (reason)». */
export function calculationDisplay(result: CalculationResult | CalculatedValue | null | undefined): string {
  if (!result) return '—'
  if (result.value != null && (!('state' in result) || result.state === 'OK')) return result.value
  return result.reason ? `— (${CALCULATION_REASON_FA[result.reason]})` : '—'
}

/** «p_out × 1.5» — the formula in symbols for a hint beside the value. */
export function formulaText(def: Pick<FieldDefinition, 'validation'>, labelOf: (key: string) => string): string {
  const formula = parseFormula(def.validation?.calculation)
  if (!formula) return ''
  const parts = formula.operands.map(o => (o.field != null ? labelOf(o.field) : String(o.constant)))
  switch (formula.op) {
    case 'sum': return parts.join(' + ')
    case 'subtract': return parts.join(' − ')
    case 'multiply': return parts.join(' × ')
    case 'divide': return parts.join(' ÷ ')
    case 'min': return `کمینه(${parts.join('، ')})`
    default: return `بیشینه(${parts.join('، ')})`
  }
}
