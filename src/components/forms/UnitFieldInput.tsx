import { Autocomplete, TextField } from '@mui/material'
import { useMemo } from 'react'
import type { FieldDefinition } from '@/types/sync'
import { chosenUnit, offeredUnits, searchUnits, unitAnswer, unitLabel, type UnitChoice } from '@/utils/unitValue'
import { COMBOBOX_POPPER_STRATEGY } from './comboboxLayout'

interface Props {
  def: FieldDefinition
  units: UnitChoice[]
  value: unknown
  onChange: (value: unknown) => void
  error?: string
  disabled?: boolean
}

/** One operational unit (backend V92). Its choices came with the form, so it works without the server. */
export function UnitFieldInput({ def, units, value, onChange, error, disabled }: Props) {
  const offered = useMemo(() => offeredUnits(def, units), [def, units])
  return (
    <Autocomplete
      options={offered}
      value={chosenUnit(offered, value)}
      disabled={disabled}
      onChange={(_, unit) => onChange(unit ? unitAnswer(unit) : null)}
      getOptionLabel={unitLabel}
      getOptionKey={unit => String(unit.id)}
      isOptionEqualToValue={(a, b) => String(a.id) === String(b.id)}
      filterOptions={(all, state) => searchUnits(all, state.inputValue)}
      noOptionsText={offered.length === 0
        ? 'فهرست واحدهای این فیلد روی تبلت نیست. یک بار با اتصال به سرور، فهرست فرم‌ها را تازه کنید.'
        : 'واحدی با این نام یا کد پیدا نشد.'}
      slotProps={{ popper: { popperOptions: { strategy: COMBOBOX_POPPER_STRATEGY } } }}
      renderInput={params => (
        <TextField {...params} label={def.label + (def.required ? ' *' : '')} error={!!error} helperText={error} />
      )}
    />
  )
}
