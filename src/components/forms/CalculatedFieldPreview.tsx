import { Box, Typography } from '@mui/material'
import CalculateOutlinedIcon from '@mui/icons-material/CalculateOutlined'
import { useMemo } from 'react'
import { useWatch } from 'react-hook-form'
import type { Control } from 'react-hook-form'
import type { FieldDefinition } from '@/types/sync'
import {
  calculationDisplay,
  calculationOperandKeys,
  formulaText,
  isCalculatedValue,
  previewCalculation,
  type CalculationResult
} from '@/utils/calculation'
import { evaluateFieldSeverity, severityMessage } from '@/utils/fieldValidation'

/**
 * A calculated field (backend roadmap §64) — shown, never typed.
 *
 * While filling, the value is a live PREVIEW from the operands on this form, by the same
 * arithmetic as the server (utils/calculation.ts). Nothing is registered with the form, so
 * nothing is sent: the server computes and stores the value from the operands it receives.
 * When reading a delivered record, the stored value is shown as the server stamped it.
 */
export function CalculatedFieldPreview({
  def,
  siblings,
  control,
  fieldPrefix,
  storedValue,
  readOnlyValues
}: {
  def: FieldDefinition
  siblings: FieldDefinition[]
  control?: Control<any>
  fieldPrefix?: string
  /** The value stored under this key, when reading a record. */
  storedValue?: unknown
  /** Every answer of the record, when reading one — the preview's source before a sync. */
  readOnlyValues?: Record<string, unknown>
}) {
  const operandKeys = useMemo(() => calculationOperandKeys(def), [def])
  const names = useMemo(
    () => operandKeys.map(k => (fieldPrefix ? `${fieldPrefix}.${k}` : k)),
    [operandKeys, fieldPrefix]
  )
  // Watching only the operands: a keystroke elsewhere on the form does not re-render this.
  const watched = useWatch({ control, name: names, disabled: !control || readOnlyValues != null }) as unknown[] | undefined
  const typeByKey = useMemo(
    () => Object.fromEntries(siblings.map(s => [s.key, s.dataType])) as Record<string, string | undefined>,
    [siblings]
  )

  let result: CalculationResult | null
  let stored = false
  if (isCalculatedValue(storedValue)) {
    result = storedValue.state === 'OK' ? { value: storedValue.value } : { reason: storedValue.reason }
    stored = true
  } else {
    const answers: Record<string, unknown> = readOnlyValues
      ?? Object.fromEntries(operandKeys.map((k, i) => [k, Array.isArray(watched) ? watched[i] : undefined]))
    result = previewCalculation(def, answers, typeByKey)
  }

  const severity = result?.value != null
    ? evaluateFieldSeverity('number', result.value, def.validation)
    : 'ok'
  const color = severity === 'danger' ? 'error.main' : severity === 'warning' ? 'warning.main' : 'text.primary'
  const message = severityMessage(severity)
  const labelOf = (key: string) => siblings.find(s => s.key === key)?.label || key

  return (
    <Box
      data-testid={`calculated-${def.key}`}
      sx={{ py: 1, px: 1.25, borderRadius: 1, bgcolor: 'action.hover', border: '1px dashed', borderColor: 'divider' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <CalculateOutlinedIcon fontSize="small" sx={{ color: 'text.secondary' }} aria-hidden />
        <Typography variant="body2" sx={{ color: 'text.secondary', flex: 1 }}>
          {def.label}
        </Typography>
        <Typography variant="body1" sx={{ fontWeight: 700, color, direction: 'ltr' }}>
          {calculationDisplay(result)}
        </Typography>
        {def.unit && result?.value != null && (
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>{def.unit}</Typography>
        )}
      </Box>
      <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.5 }}>
        {stored ? 'محاسبه‌شده توسط سرور' : 'محاسبهٔ خودکار — پس از ارسال، سرور همین را حساب و ثبت می‌کند'}
        {' · '}
        <span dir="ltr">{formulaText(def, labelOf)}</span>
      </Typography>
      {message && (
        <Typography variant="caption" sx={{ color, fontWeight: 600, display: 'block', mt: 0.5 }}>
          {message}
        </Typography>
      )}
    </Box>
  )
}
