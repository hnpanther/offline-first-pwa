import type { FieldDefinition } from '@/types/sync'
import { dateTimeBoundsError } from '@/utils/dateTimeBounds'
import { Button, FormHelperText } from '@mui/material'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { DateTimePicker } from '@mui/x-date-pickers/DateTimePicker'
import { AdapterDateFnsJalali } from '@mui/x-date-pickers/AdapterDateFnsJalaliV3'
import { faIR } from 'date-fns-jalali/locale/fa-IR'
import { fromSiteWallDate, siteNowWallDate, toSiteWallDate } from '@/utils/siteTime'
import {
  canonicalDateTime,
  parseDateTimeEpoch,
  type DateTimeValue
} from '@/utils/dateTimeValue'

/**
 * The adapter works in the device's zone and offers no other. The picker is therefore given dates
 * whose local fields are the site's clock, and «now» — today's mark and the month an empty field
 * opens on — comes from the same place.
 */
class SiteTimeAdapter extends AdapterDateFnsJalali {
  constructor(options: ConstructorParameters<typeof AdapterDateFnsJalali>[0]) {
    super(options)
    const parse = this.date
    this.date = ((value?: string | null) =>
      value === undefined ? siteNowWallDate() : parse(value)) as unknown as typeof this.date
  }
}

interface DateTimeFieldInputProps {
  validation?: FieldDefinition['validation']
  label: string
  required?: boolean
  value: unknown
  onChange: (next: DateTimeValue | null) => void
  error?: string
}

/**
 * Jalali date+time picker for a `datetime` field.
 *
 * Stores `{ type: 'datetime', epochMs }` — the same shape the server validates and keeps.
 * What is shown and picked is the site's clock, whatever zone the tablet is set to (`siteTime`).
 * Wrapped in its own LocalizationProvider so the rest of the app does not need a jalali adapter.
 * `AdapterDateFnsJalaliV3` is the adapter that speaks date-fns-jalali 4; the unsuffixed one
 * still imports `date-fns-jalali/_lib/...`, which that package no longer exposes.
 */
export function DateTimeFieldInput({
  label,
  required,
  value,
  onChange,
  error,
  validation
}: DateTimeFieldInputProps) {
  const problem = error ?? dateTimeBoundsError(value, validation)
  const epoch = parseDateTimeEpoch(value)
  const selected = epoch == null ? null : toSiteWallDate(epoch)

  return (
    <LocalizationProvider dateAdapter={SiteTimeAdapter} adapterLocale={faIR}>
      <DateTimePicker
        label={label + (required ? ' *' : '')}
        value={selected}
        ampm={false}
        onChange={next => {
          if (next == null || Number.isNaN(next.getTime())) {
            onChange(null)
            return
          }
          const canonical = canonicalDateTime(fromSiteWallDate(next))
          onChange(canonical ?? null)
        }}
        slotProps={{
          textField: {
            fullWidth: true,
            size: 'medium',
            error: !!problem,
            helperText: problem
          }
        }}
      />
      {selected && (
        <Button type="button" size="small" onClick={() => onChange(null)} aria-label={`پاک کردن تاریخ و ساعت ${label}`}>
          پاک کردن تاریخ و ساعت
        </Button>
      )}
      {!problem && <FormHelperText>تاریخ و ساعت شمسی</FormHelperText>}
    </LocalizationProvider>
  )
}
