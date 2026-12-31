import { Alert, Box, Typography } from '@mui/material'
import { useMemo, type ReactNode } from 'react'
import { useWatch, type Control } from 'react-hook-form'
import type { FieldDefinition } from '@/types/sync'
import { isFieldValueBlank } from '@/utils/formDataValidation'

/**
 * A field that opens only while another answer allows it (backend roadmap §84, effect `ENABLE`).
 * Closed, it stays in its place with the reason under it, and neither a tap nor the keyboard reaches it.
 */
export function WaitingField({ open, reason, children }: { open: boolean; reason: string; children: ReactNode }) {
  // React 18 has no `inert` prop; the attribute itself is what the browser reads.
  const closed = open ? {} : ({ inert: '' } as object)
  return (
    <Box data-testid={open ? undefined : 'waiting-field'}>
      <Box {...closed} aria-disabled={!open} sx={open ? undefined : { opacity: 0.5, pointerEvents: 'none' }}>
        {children}
      </Box>
      {!open && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
          {reason}
        </Typography>
      )}
    </Box>
  )
}

/** Says, before the save, which typed answers it will drop because their field is not asked for any more. */
export function UnaskedAnswersNotice({ fields, control, fieldPrefix }: {
  fields: FieldDefinition[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  control: Control<any>
  fieldPrefix?: string
}) {
  const names = useMemo(
    () => fields.map(field => (fieldPrefix ? `${fieldPrefix}.${field.key}` : field.key)), [fields, fieldPrefix])
  const values = useWatch({ control, name: names }) as unknown[] | undefined
  const dropped = fields.filter((field, i) => !isFieldValueBlank(values?.[i], field.dataType))
  if (dropped.length === 0) return null
  return (
    <Alert severity="warning" data-testid="unasked-answers">
      پاسخ {dropped.map(field => `«${field.label}»`).join('، ')} با ذخیره حذف می‌شود، چون شرط پرسیده‌شدنش برقرار نیست.
    </Alert>
  )
}
