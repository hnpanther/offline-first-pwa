import { Autocomplete, Box, TextField } from '@mui/material'
import { useEffect, useState } from 'react'
import { searchFormAssets, type AssetFieldHit } from '@/services/api'
import { searchAssetDirectory } from '@/services/forms/formAssetDirectory'
import { ScanFieldAdornment } from './ScanFieldAdornment'
import type { ScanFieldConfig } from '@/services/scan/scanFieldFill'
import { assetAnswer, assetDisplay, type AssetAnswer } from '@/utils/assetValue'

export interface AssetFieldInputProps {
  label: string
  formId?: string
  fieldKey: string
  /** Set when this picker is one column of a repeating group. */
  column?: string
  /** True when the field must not fall back to a downloaded directory. */
  onlineOnly: boolean
  value: unknown
  onChange: (value: unknown) => void
  error?: string
  disabled?: boolean
  scan?: ScanFieldConfig | null
}

function asAnswer(hit: AssetFieldHit, method: string): AssetAnswer {
  return {
    type: 'asset',
    assetId: hit.assetId,
    code: hit.code,
    label: hit.label,
    tag: hit.tag ?? undefined,
    captureMethod: method
  }
}

/**
 * Picks one piece of equipment. Online search uses the same coverage as the offline directory.
 * A scan writes a code or tag into the search; it does not check a chip serial and it does not
 * open the round's asset matcher.
 */
export function AssetFieldInput({
  label, formId, fieldKey, column, onlineOnly, value, onChange, error, disabled, scan
}: AssetFieldInputProps) {
  const current = assetAnswer(value)
  const [input, setInput] = useState('')
  const [options, setOptions] = useState<AssetFieldHit[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!formId || !input.trim()) {
      setOptions([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void resolve(input).then(found => {
        if (!cancelled) setOptions(found)
      })
    }, 200)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [formId, fieldKey, input, onlineOnly])

  async function resolve(term: string): Promise<AssetFieldHit[]> {
    if (!formId) return []
    try {
      const found = await searchFormAssets(formId, fieldKey, term, undefined, column)
      setProblem(null)
      return found ?? []
    } catch {
      if (onlineOnly) {
        setProblem('انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.')
        return []
      }
      setProblem(null)
      return searchAssetDirectory(formId, fieldKey, term, column)
    }
  }

  const helper = error
    ?? problem
    ?? (onlineOnly ? 'جستجو و اسکن از سرور سایت انجام می‌شود.' : 'بدون اتصال، جستجو از نسخهٔ ذخیره‌شده روی دستگاه است.')

  return (
    <Autocomplete
      options={options}
      filterOptions={rows => rows}
      getOptionLabel={hit => hit.label ? `${hit.label} · ${hit.code}` : hit.code}
      inputValue={input}
      onInputChange={(_, next) => setInput(next)}
      value={current?.assetId != null
        ? options.find(hit => String(hit.assetId) === String(current.assetId)) ?? null
        : null}
      disabled={disabled || !formId}
      noOptionsText={input.trim() ? 'تجهیزی در محدودهٔ این فیلد پیدا نشد.' : 'نام، کد یا شناسه را بنویسید'}
      onChange={(_, hit) => {
        setProblem(null)
        onChange(hit ? asAnswer(hit, 'SEARCH') : null)
      }}
      renderInput={params => (
        <TextField
          {...params}
          label={label}
          error={!!error || !!problem}
          helperText={current ? (assetDisplay(current) ?? helper) : helper}
          InputProps={{
            ...params.InputProps,
            endAdornment: (
              <>
                {params.InputProps.endAdornment}
                {scan ? (
                  <ScanFieldAdornment
                    config={scan}
                    onError={setProblem}
                    onValue={payload => {
                      setInput(payload)
                    }}
                  />
                ) : null}
              </>
            )
          }}
        />
      )}
    />
  )
}

export function AssetFieldReadOnly({ value }: { value: unknown }) {
  return <Box>{assetDisplay(value) ?? '—'}</Box>
}
