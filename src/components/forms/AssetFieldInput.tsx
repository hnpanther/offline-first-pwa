import { Autocomplete, Box, TextField } from '@mui/material'
import { useEffect, useState } from 'react'
import { searchFormAssets, type AssetFieldHit } from '@/services/api'
import { hasAssetDirectory, searchAssetDirectory } from '@/services/forms/formAssetDirectory'
import { ScanFieldAdornment } from './ScanFieldAdornment'
import type { ScanFieldConfig } from '@/services/scan/scanFieldFill'
import { assetAnswer, assetDisplay, assetHitForAnswer, matchScannedAsset, type AssetAnswer } from '@/utils/assetValue'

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
  const [input, setInput] = useState(() => assetDisplay(value) ?? '')
  const [options, setOptions] = useState<AssetFieldHit[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const [missingDirectory, setMissingDirectory] = useState(false)

  const selected = assetHitForAnswer(value, options)
  const selectedLabel = selected ? (assetDisplay(value) ?? '') : ''

  useEffect(() => {
    setInput(selectedLabel)
  }, [selectedLabel])

  useEffect(() => {
    // A settled choice is not a query. Searching it again replaces the list, the choice falls
    // out of that list, and the field looks empty — online and offline do this the same way.
    if (!formId || !input.trim() || (selectedLabel !== '' && input === selectedLabel)) {
      setOptions([])
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void (async () => {
        // The directory is shown before any request. Another Wi-Fi still looks online, and
        // waiting for the site server — then cancelling that wait on the next keystroke —
        // hid every asset the tablet already held.
        if (!onlineOnly) {
          const local = await searchAssetDirectory(formId, fieldKey, input, column)
          if (cancelled) return
          setProblem(null)
          setOptions(local)
          const missing = !local.length && !await hasAssetDirectory(formId, fieldKey, column)
          if (cancelled) return
          setMissingDirectory(missing)
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return
        } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setProblem('انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.')
          setOptions([])
          return
        }
        try {
          const found = await searchFormAssets(formId, fieldKey, input, controller.signal, column)
          if (cancelled) return
          setProblem(null)
          setMissingDirectory(false)
          // An empty answer must not wipe the directory. A foreign network can fail open
          // with nothing, and the assets already on the device stay searchable.
          if (!onlineOnly && (!found || found.length === 0)) return
          setOptions(found ?? [])
        } catch {
          if (cancelled || !onlineOnly) return
          setProblem('انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.')
          setOptions([])
        }
      })()
    }, 200)
    return () => {
      cancelled = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [formId, fieldKey, column, input, onlineOnly, selectedLabel])

  async function resolve(term: string): Promise<AssetFieldHit[]> {
    if (!formId) return []
    if (!onlineOnly) {
      const local = await searchAssetDirectory(formId, fieldKey, term, column)
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setProblem(null)
        return local
      }
      try {
        const found = await searchFormAssets(formId, fieldKey, term, undefined, column)
        setProblem(null)
        return found?.length ? found : local
      } catch {
        setProblem(null)
        return local
      }
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setProblem('انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.')
      return []
    }
    try {
      const found = await searchFormAssets(formId, fieldKey, term, undefined, column)
      setProblem(null)
      return found ?? []
    } catch {
      setProblem('انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.')
      return []
    }
  }

  async function applyScan(payload: string) {
    if (!onlineOnly && formId) {
      const local = await searchAssetDirectory(formId, fieldKey, payload, column)
      const localHit = matchScannedAsset(payload, local)
      if (localHit) {
        setProblem(null)
        const answer = asAnswer(localHit, 'SCAN')
        onChange(answer)
        setOptions([])
        setInput(assetDisplay(answer) ?? payload)
        return
      }
    }
    const found = await resolve(payload)
    const hit = matchScannedAsset(payload, found)
    if (!hit) {
      setInput(payload)
      setOptions(found)
      setProblem(found.length
        ? 'چند تجهیز با این شناسه پیدا شد؛ یکی را انتخاب کنید.'
        : 'تجهیزی با این شناسه در محدودهٔ این فیلد پیدا نشد.')
      return
    }
    setProblem(null)
    const answer = asAnswer(hit, 'SCAN')
    onChange(answer)
    setOptions([])
    setInput(assetDisplay(answer) ?? payload)
  }

  const helper = error
    ?? (missingDirectory && !onlineOnly ? 'فهرست آفلاین این تجهیز هنوز روی دستگاه کامل نشده است. به سرور سایت متصل شوید.' : null)
    ?? problem
    ?? (onlineOnly ? 'جستجو و اسکن از سرور سایت انجام می‌شود.' : 'بدون اتصال، جستجو از نسخهٔ ذخیره‌شده روی دستگاه است.')

  const choices = selected && !options.some(hit => String(hit.assetId) === String(selected.assetId))
    ? [selected, ...options]
    : options
  return (
    <Autocomplete
      options={choices}
      filterOptions={rows => rows}
      isOptionEqualToValue={(hit, chosen) => String(hit.assetId) === String(chosen.assetId)}
      getOptionLabel={hit => assetDisplay(asAnswer(hit, 'SEARCH')) ?? hit.code}
      inputValue={input}
      onInputChange={(_, next, reason) => {
        // `reset` fires when the result list arrives and the value is not in it. Following it
        // deletes the query and the choice. The stored answer owns the text once it is settled.
        if (reason === 'reset') return
        if (String(reason) === 'blur' && selectedLabel) {
          setInput(selectedLabel)
          return
        }
        setInput(next)
      }}
      value={selected}
      disabled={disabled || !formId}
      noOptionsText={input.trim() ? 'تجهیزی در محدودهٔ این فیلد پیدا نشد.' : 'نام، کد یا شناسه را بنویسید'}
      onChange={(_, hit) => {
        setProblem(null)
        onChange(hit ? asAnswer(hit, 'SEARCH') : null)
        setInput(hit ? assetDisplay(asAnswer(hit, 'SEARCH')) ?? '' : '')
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
                      void applyScan(payload)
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
