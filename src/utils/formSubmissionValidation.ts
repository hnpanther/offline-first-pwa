import { serverNow } from '@/services/clock/serverClock'
import { dateTimeBoundsError } from './dateTimeBounds'
import { isFieldValueBlank } from '@/utils/formDataValidation'
import { askedFields } from '@/utils/fieldDependencies'
import { entryLimitError } from '@/utils/fieldValidation'
import type { FieldDefinition } from '@/types/sync'

export interface FormFieldIssue {
  fieldKey: string
  fieldLabel: string
  problem?: string
}

/**
 * Required / entry-limit issues the server would refuse on final form submit.
 * Same blankness rules as log sheets; allow when uncertain (no schema → allow).
 */
export interface LineParameterRule {
  dataType?: string
  validation?: Record<string, unknown>
}

export function findFormSubmitBlockingIssues(
  fields: FieldDefinition[],
  formData: Record<string, unknown> | undefined,
  recordedAt = serverNow(),
  requireComplete = true,
  lineParameters?: Record<string, Record<string, LineParameterRule>>
): FormFieldIssue[] {
  if (!fields.length) return []
  const issues: FormFieldIssue[] = []
  for (const def of askedFields(fields.filter(field => !field.deleted), formData)) {
    // A calculated field is the server's to compute (backend roadmap §64): never blocking here.
    if (def.dataType === 'calculated') continue
    const value = formData?.[def.key]
    if (requireComplete && def.required && isFieldValueBlank(value, def.dataType)) {
      issues.push({ fieldKey: def.key, fieldLabel: def.label || def.key })
      continue
    }
    if (def.dataType === 'lines') {
      issues.push(...lineGroupIssues(def, value, requireComplete, lineParameters?.[def.key]))
    }
    if (def.dataType === 'datetime') {
      const problem = dateTimeBoundsError(value, def.validation, recordedAt)
      if (problem) issues.push({ fieldKey: def.key, fieldLabel: def.label || def.key, problem })
    }
    if (def.dataType === 'number' && isPlainNumber(value)) {
      const problem = entryLimitError(value, def.validation)
      if (problem) {
        issues.push({ fieldKey: def.key, fieldLabel: def.label || def.key, problem })
      }
    }
  }
  return issues
}

export function describeFormSubmitBlockingIssues(issues: FormFieldIssue[]): string {
  if (issues.length === 0) return ''
  const missing = issues.filter(i => !i.problem)
  const refused = issues.filter(i => i.problem)
  const parts: string[] = []
  if (missing.length > 0) {
    parts.push(
      `فیلدهای الزامی تکمیل نشده‌اند — ${missing
        .slice(0, 3)
        .map(i => i.fieldLabel)
        .join('، ')}.`
    )
  }
  if (refused.length > 0) {
    parts.push(
      `مقدار خارج از حد مجاز — ${refused
        .slice(0, 3)
        .map(i => `${i.fieldLabel} (${i.problem})`)
        .join('، ')}`
    )
  }
  return parts.join(' ')
}

function lineGroupIssues(
  def: FieldDefinition,
  value: unknown,
  requireComplete: boolean,
  catalogue?: Record<string, LineParameterRule>
): FormFieldIssue[] {
  if (!Array.isArray(value)) return []
  const validation = def.validation as {
    lineKind?: string
    columns?: { key?: string; followsParameter?: boolean }[]
  } | undefined
  if (validation?.lineKind !== 'ASSET_PARAMETERS') return []
  const readingKey = validation.columns?.find(column => column.followsParameter)?.key ?? 'parameterValue'
  const issues: FormFieldIssue[] = []
  value.forEach(raw => {
    if (!raw || typeof raw !== 'object') return
    const row = raw as Record<string, unknown>
    const key = typeof row.parameterKey === 'string' ? row.parameterKey.trim() : ''
    if (!key) return
    const reading = row[readingKey]
    const label = typeof row.parameterLabel === 'string' && row.parameterLabel.trim()
      ? row.parameterLabel
      : key
    if (requireComplete && isFieldValueBlank(reading, undefined)) {
      issues.push({
        fieldKey: def.key,
        fieldLabel: `${def.label || def.key} · ${label}`,
        problem: 'مقدار پارامتر لازم است.'
      })
      return
    }
    const rule = catalogue?.[key]
    if (rule && isPlainNumber(reading)) {
      const problem = entryLimitError(reading, rule.validation)
      if (problem) {
        issues.push({ fieldKey: def.key, fieldLabel: label, problem })
      }
    }
  })
  return issues
}

function isPlainNumber(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'string' || value.trim() === '') return false
  return Number.isFinite(Number(value.trim()))
}
