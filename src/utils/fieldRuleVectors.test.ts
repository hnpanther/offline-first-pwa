import { describe, expect, it } from 'vitest'
import vectors from './field-rule-vectors.json'
import { attachmentIdsOf } from '@/services/storage/attachments'
import { dateTimeBoundsError } from './dateTimeBounds'
import type { FieldDefinition } from '@/types/sync'
import { evaluateDependencies } from './fieldDependencies'
import { decimalNumber, entryLimitError, evaluateFieldSeverity } from './fieldValidation'

/**
 * Issue A-05: the shared cases of the rules both the server and the tablet implement, through the
 * tablet's code. `FieldRuleVectorsTest` runs the same file through the server's, and fails when its
 * copy of the file differs from this one.
 */
type Validation = Record<string, unknown> | undefined
type Named = { name: string; validation: unknown }

const validationOf = (c: Named) => (c.validation ?? undefined) as Validation

function limitKind(message: string | null): string | null {
  if (message == null) return null
  if (message === 'مقدار باید عدد باشد.') return 'NUMBER'
  if (message === 'فقط عدد صحیح پذیرفته می‌شود.') return 'WHOLE'
  if (message.startsWith('مقدار باید بین ')) return 'BETWEEN'
  if (message.startsWith('مقدار باید حداقل ')) return 'MIN'
  if (message.startsWith('مقدار باید حداکثر ')) return 'MAX'
  return message
}

function dateKind(message: string | undefined): string | null {
  if (message == null) return null
  if (message.includes('بازهٔ تعیین‌شده')) return 'RANGE'
  if (message.includes('دقیقه قبل')) return 'BEFORE'
  if (message.includes('دقیقه بعد')) return 'AFTER'
  return message
}

describe('field rules — the shared cases', () => {
  describe('what counts as a number', () => {
    for (const c of vectors.numbers as Array<{ value: unknown; expect: number | null }>) {
      it(JSON.stringify(c.value), () => expect(decimalNumber(c.value)).toBe(c.expect))
    }
  })

  describe('the verdict on an answer', () => {
    for (const c of vectors.severity as Array<Named & {
      dataType: string; value: unknown; siblings?: Record<string, unknown>; expect: string
    }>) {
      it(c.name, () =>
        expect(evaluateFieldSeverity(c.dataType, c.value, validationOf(c), c.siblings)).toBe(c.expect))
    }
  })

  describe('what a number field refuses', () => {
    for (const c of vectors.entryLimit as Array<Named & { value: unknown; expect: string | null }>) {
      it(c.name, () => expect(limitKind(entryLimitError(c.value, validationOf(c)))).toBe(c.expect))
    }
  })

  describe('what a date field refuses', () => {
    for (const c of vectors.dateTime as Array<Named & { epoch: number; now: number; expect: string | null }>) {
      it(c.name, () => expect(dateKind(
        dateTimeBoundsError({ type: 'datetime', epochMs: c.epoch }, validationOf(c), c.now)
      )).toBe(c.expect))
    }
  })

  describe('the files an answer names', () => {
    for (const c of vectors.fileIds as Array<{ name: string; value: unknown; expect: string[] }>) {
      it(c.name, () => expect(attachmentIdsOf(c.value)).toEqual(c.expect))
    }
  })

  describe('which fields are asked, and which must be answered', () => {
    for (const c of vectors.dependencies as unknown as Array<{
      name: string; fields: FieldDefinition[]; answers: Record<string, unknown>; notAsked: string[]; required: string[]
    }>) {
      it(c.name, () => {
        const state = evaluateDependencies(c.fields, c.answers)
        expect(c.fields.filter(f => !state.asked(f)).map(f => f.key).sort()).toEqual([...c.notAsked].sort())
        expect(c.fields.filter(state.required).map(f => f.key).sort()).toEqual([...c.required].sort())
      })
    }
  })
})
