import type { CalculationExpression, CalculationFormula, FieldDefinition } from '@/types/sync'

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
 *  - average divides an exact sum, to 12 decimals. A group (§85) is worked out by the same rules and
 *    is not rounded to the scale: only the end is.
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
const OPS = new Set(['sum', 'subtract', 'multiply', 'divide', 'min', 'max', 'average'])

/** What an operand or an expression came to: a number, or why there is none. A constant is no answer. */
interface Part {
  value?: Decimal
  reason?: CalculationReason
  answers: 0 | 1
}

/** The order in which reasons win. */
const REASONS: CalculationReason[] = ['MISSING_OPERAND', 'INVALID_OPERAND', 'DIVIDE_BY_ZERO', 'OVERFLOW']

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

/** a / b to DIVISION_SCALE decimals, half away from zero — BigDecimal.divide(b, 12, HALF_UP). */
function divide(a: Decimal, b: Decimal): Decimal {
  // a.u / 10^a.s over b.u / 10^b.s. A group's product may carry more decimals than the 12 wanted,
  // and then the power belongs under the line.
  const shift = DIVISION_SCALE - a.s + b.s
  const numerator = abs(a.u) * pow10(Math.max(shift, 0))
  const divisor = abs(b.u) * pow10(Math.max(-shift, 0))
  let q = numerator / divisor
  if ((numerator % divisor) * 2n >= divisor) q += 1n
  return { u: (a.u < 0n) !== (b.u < 0n) ? -q : q, s: DIVISION_SCALE }
}

/** One operation over operands already read, not rounded to the field's scale. */
function apply(op: string, values: Decimal[]): Part {
  let result: Decimal
  switch (op) {
    case 'sum':
    case 'average':
    case 'subtract': {
      const s = Math.max(...values.map(v => v.s))
      let u = align(values[0], s)
      for (const v of values.slice(1)) u = op === 'subtract' ? u - align(v, s) : u + align(v, s)
      result = op === 'average' ? divide({ u, s }, { u: BigInt(values.length), s: 0 }) : { u, s }
      break
    }
    case 'multiply':
      result = values.reduce((acc, v) => ({ u: acc.u * v.u, s: acc.s + v.s }), { u: 1n, s: 0 })
      break
    case 'divide': {
      const [a, b] = values
      if (b.u === 0n) return { reason: 'DIVIDE_BY_ZERO', answers: 0 }
      result = divide(a, b)
      break
    }
    case 'min':
      result = values.reduce((a, b) => (compare(a, b) <= 0 ? a : b))
      break
    case 'max':
      result = values.reduce((a, b) => (compare(a, b) >= 0 ? a : b))
      break
    default:
      return { reason: 'INVALID_OPERAND', answers: 0 }
  }
  return { value: result, answers: 1 }
}

/** The one rounding, at the very end. */
function round(part: Part, scale: number): CalculationResult {
  if (!part.value) return { reason: part.reason }
  const rounded = roundDown(part.value.u, part.value.s - scale)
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
  return round(combine(op, null, rawOperands.map(read)), scale)
}

function read(raw: unknown): Part {
  if (!isAnswered(raw)) return { reason: 'MISSING_OPERAND', answers: 0 }
  const value = parseDecimal(raw)
  return value == null ? { reason: 'INVALID_OPERAND', answers: 0 } : { value, answers: 1 }
}

/** `minAnswered` null: every input must be answered. Otherwise empty ones are left out. */
function combine(op: string, minAnswered: number | null, parts: Part[]): Part {
  const reasons = parts.flatMap(p => (p.reason && (minAnswered == null || p.reason !== 'MISSING_OPERAND') ? [p.reason] : []))
  const worst = REASONS.find(r => reasons.includes(r))
  if (worst) return { reason: worst, answers: 0 }
  if (minAnswered != null && parts.filter(p => p.answers === 1).length < minAnswered) {
    return { reason: 'MISSING_OPERAND', answers: 0 }
  }
  return apply(op, parts.flatMap(p => (p.value ? [p.value] : [])))
}

interface ParsedOperand {
  field?: string
  constant?: string
  group?: ParsedExpression
}

interface ParsedExpression {
  op: string
  operands: ParsedOperand[]
  minAnswered: number | null
}

interface ParsedFormula extends ParsedExpression {
  scale: number
}

function evaluate(expr: ParsedExpression, answers: Record<string, unknown>): Part {
  return combine(expr.op, expr.minAnswered, expr.operands.map((o): Part => {
    if (o.group) return evaluate(o.group, answers)
    if (o.field != null) return read(answers[o.field])
    const constant = read(o.constant)
    return constant.value ? { value: constant.value, answers: 0 } : constant
  }))
}

function fieldKeysOf(expr: ParsedExpression): string[] {
  return expr.operands.flatMap(o => (o.group ? fieldKeysOf(o.group) : o.field == null ? [] : [o.field]))
}

/** Null for anything this app does not know: no preview is better than a wrong one. */
function parseExpression(raw: CalculationExpression | undefined, mayGroup: boolean): ParsedExpression | null {
  if (!raw || !OPS.has(String(raw.op)) || !Array.isArray(raw.operands) || raw.operands.length < 2) return null
  const operands: ParsedOperand[] = []
  for (const o of raw.operands) {
    if (typeof o === 'string') operands.push({ field: o })
    else if ('group' in o) {
      const group = mayGroup ? parseExpression(o.group, false) : null
      if (!group) return null
      operands.push({ group })
    } else operands.push('field' in o ? { field: o.field } : { constant: o.const })
  }
  const minAnswered = raw.skipEmpty === true ? Number(raw.minAnswered) : null
  if (minAnswered != null && !(minAnswered >= 1)) return null
  return { op: String(raw.op), operands, minAnswered }
}

function parseFormula(formula: CalculationFormula | undefined): ParsedFormula | null {
  if (!formula) return null
  const scale = formula.scale == null ? 2 : Number(formula.scale)
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) return null
  const expr = formula.op === 'grouped'
    ? parseExpression(formula.expr, true)
    : parseExpression({ op: formula.op, operands: formula.operands ?? [] }, false)
  return expr && { ...expr, scale }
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
  const answered = fieldKeysOf(formula).filter(key => isAnswered(answers?.[key]))
  if (answered.length === 0) return null
  if (answered.some(key => typeByKey[key] !== 'number')) return { reason: 'INVALID_OPERAND' }
  return round(evaluate(formula, answers ?? {}), formula.scale)
}

/** The field keys a formula reads — what a preview has to watch. */
export function calculationOperandKeys(def: Pick<FieldDefinition, 'validation'>): string[] {
  const formula = parseFormula(def.validation?.calculation)
  return formula ? fieldKeysOf(formula) : []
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
  return formula ? expressionText(formula, labelOf) : ''
}

const FUNCTION_FA: Record<string, string> = { min: 'کمینه', max: 'بیشینه', average: 'میانگین' }

function expressionText(expr: ParsedExpression, labelOf: (key: string) => string): string {
  const parts = expr.operands.map(o => {
    if (!o.group) return o.field != null ? labelOf(o.field) : String(o.constant)
    const group = expressionText(o.group, labelOf)
    return FUNCTION_FA[o.group.op] ? group : `(${group})`
  })
  switch (expr.op) {
    case 'sum': return parts.join(' + ')
    case 'subtract': return parts.join(' − ')
    case 'multiply': return parts.join(' × ')
    case 'divide': return parts.join(' ÷ ')
    default: {
      const least = expr.minAnswered == null ? '' : `؛ دست‌کم ${expr.minAnswered} پاسخ`
      return `${FUNCTION_FA[expr.op]}(${parts.join('، ')}${least})`
    }
  }
}
