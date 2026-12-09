import { Autocomplete, Box, TextField } from '@mui/material'
import { useEffect, useState } from 'react'
import { searchFormAssets, searchLogSheetAssets, type AssetFieldHit } from '@/services/api'
import { hasAssetDirectory, searchAssetDirectory } from '@/services/forms/formAssetDirectory'
import { ScanFieldAdornment } from './ScanFieldAdornment'
import type { ScanFieldConfig } from '@/services/scan/scanFieldFill'
import {
  PLANT_WIDE_MIN_LENGTH,
  assetAnswer,
  assetDisplay,
  assetHitForAnswer,
  isPendingAsset,
  matchScannedAsset,
  offersPendingCode,
  pendingAssetAnswer,
  termLength,
  type AssetAnswer
} from '@/utils/assetValue'

export interface AssetFieldInputProps {
  label: string
  formId?: string
  /** Set for a log-sheet question. The form search is used when `formId` is set. */
  logSheetId?: string
  fieldKey: string
  /** Set when this picker is one column of a repeating group. */
  column?: string
  /** True when the field must not fall back to a downloaded directory. */
  onlineOnly: boolean
  /**
   * The author ticked «search every active asset while online» (backend V56). The server then
   * searches the plant; the downloaded directory still holds only the field's coverage.
   */
  plantWide?: boolean
  value: unknown
  onChange: (value: unknown) => void
  error?: string
  disabled?: boolean
  scan?: ScanFieldConfig | null
}

/** The id of the one row that is not equipment: «keep this code for the server». */
const PENDING_CHOICE = '__pending_code__'

const NEEDS_SERVER = 'انتخاب این تجهیز فقط وقتی سرور سایت در دسترس است انجام می‌شود.'

function pendingChoice(term: string): AssetFieldHit {
  return {
    assetId: PENDING_CHOICE,
    code: term.trim(),
    label: `ثبت «${term.trim()}» برای شناسایی هنگام همگام‌سازی`,
    tag: null
  } as unknown as AssetFieldHit
}

function isPendingChoice(hit: AssetFieldHit | null | undefined): boolean {
  return !!hit && String(hit.assetId) === PENDING_CHOICE
}

function offline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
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
 * Picks one piece of equipment. Online search uses the same coverage as the offline directory,
 * unless the field searches the whole plant while connected. A scan writes a code or tag into the
 * search; it does not check a chip serial and it does not open the round's asset matcher.
 *
 * On a plant-wide field that may be filled offline, equipment outside the downloaded copy can
 * still be named without the server: the typed code, or the scanned tag, is kept as an answer
 * «waiting for identification», and the server identifies it across the plant at sync.
 */
export function AssetFieldInput({
  label, formId, logSheetId, fieldKey, column, onlineOnly, plantWide = false, value, onChange, error, disabled, scan
}: AssetFieldInputProps) {
  const current = assetAnswer(value)
  const [input, setInput] = useState(() => assetDisplay(value) ?? '')
  const [options, setOptions] = useState<AssetFieldHit[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  // Whether the last attempt to ask the site server got an answer. Only then is a plant-wide
  // search complete; until then a code the tablet does not hold may be kept for the server.
  const [serverReachable, setServerReachable] = useState(true)

  const [missingDirectory, setMissingDirectory] = useState(false)

  const selected = assetHitForAnswer(value, options)
  // A settled choice is either a row, or a code waiting for the server; neither is a query.
  const selectedLabel = selected || isPendingAsset(value) ? (assetDisplay(value) ?? '') : ''
  const shortForPlant = plantWide && termLength(input) < PLANT_WIDE_MIN_LENGTH

  useEffect(() => {
    setInput(selectedLabel)
  }, [selectedLabel])

  useEffect(() => {
    // A settled choice is not a query. Searching it again replaces the list, the choice falls
    // out of that list, and the field looks empty — online and offline do this the same way.
    if ((!formId && !logSheetId) || !input.trim() || (selectedLabel !== '' && input === selectedLabel)) {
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
        if (!onlineOnly && formId) {
          const local = await searchAssetDirectory(formId, fieldKey, input, column)
          if (cancelled) return
          setProblem(null)
          setOptions(local)
          const missing = !local.length && !await hasAssetDirectory(formId, fieldKey, column)
          if (cancelled) return
          setMissingDirectory(missing)
          if (offline()) {
            setServerReachable(false)
            return
          }
        } else if (offline()) {
          setServerReachable(false)
          setProblem(NEEDS_SERVER)
          setOptions([])
          return
        }
        // The server would answer one character with the field's own coverage, which is not
        // what a plant-wide field promises; ask it from two characters on.
        if (shortForPlant) {
          if (onlineOnly) setOptions([])
          return
        }
        try {
          const found = formId
            ? await searchFormAssets(formId, fieldKey, input, controller.signal, column)
            : await searchLogSheetAssets(logSheetId!, fieldKey, input, controller.signal)
          if (cancelled) return
          setServerReachable(true)
          setProblem(null)
          setMissingDirectory(false)
          // An empty answer must not wipe the directory. A foreign network can fail open
          // with nothing, and the assets already on the device stay searchable.
          if (!onlineOnly && (!found || found.length === 0)) return
          setOptions(found ?? [])
        } catch {
          if (cancelled) return
          setServerReachable(false)
          if (!onlineOnly) return
          setProblem(NEEDS_SERVER)
          setOptions([])
        }
      })()
    }, 200)
    return () => {
      cancelled = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [formId, logSheetId, fieldKey, column, input, onlineOnly, selectedLabel, shortForPlant])

  /** Search for a scan. `reached` says whether the site server answered this time. */
  async function resolve(term: string): Promise<{ hits: AssetFieldHit[]; reached: boolean }> {
    if (!formId && !logSheetId) return { hits: [], reached: false }
    if (!onlineOnly && formId) {
      const local = await searchAssetDirectory(formId, fieldKey, term, column)
      if (offline()) {
        setServerReachable(false)
        setProblem(null)
        return { hits: local, reached: false }
      }
      try {
        const found = await searchFormAssets(formId, fieldKey, term, undefined, column)
        setServerReachable(true)
        setProblem(null)
        return { hits: found?.length ? found : local, reached: true }
      } catch {
        setServerReachable(false)
        setProblem(null)
        return { hits: local, reached: false }
      }
    }
    if (offline()) {
      setServerReachable(false)
      setProblem(NEEDS_SERVER)
      return { hits: [], reached: false }
    }
    try {
      const found = formId
        ? await searchFormAssets(formId, fieldKey, term, undefined, column)
        : await searchLogSheetAssets(logSheetId!, fieldKey, term)
      setServerReachable(true)
      setProblem(null)
      return { hits: found ?? [], reached: true }
    } catch {
      setServerReachable(false)
      setProblem(NEEDS_SERVER)
      return { hits: [], reached: false }
    }
  }

  function keepForServer(term: string, method: 'MANUAL' | 'SCAN') {
    const answer = pendingAssetAnswer(term, method)
    setProblem(null)
    onChange(answer)
    setOptions([])
    setInput(assetDisplay(answer) ?? term)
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
    const { hits: found, reached } = await resolve(payload)
    const hit = matchScannedAsset(payload, found)
    if (!hit) {
      // Equipment of another unit cannot be in the downloaded copy. Without the server, the
      // scanned tag is the evidence: kept, and identified across the plant at sync.
      if (!found.length && offersPendingCode({
        plantWide, onlineOnly, serverReachable: reached, term: payload, hits: found
      })) {
        keepForServer(payload, 'SCAN')
        return
      }
      setInput(payload)
      setOptions(found)
      setProblem(found.length
        ? 'چند تجهیز با این شناسه پیدا شد؛ یکی را انتخاب کنید.'
        : plantWide
          ? 'تجهیز فعالی با این شناسه در کارخانه پیدا نشد.'
          : 'تجهیزی با این شناسه در محدودهٔ این فیلد پیدا نشد.')
      return
    }
    setProblem(null)
    const answer = asAnswer(hit, 'SCAN')
    onChange(answer)
    setOptions([])
    setInput(assetDisplay(answer) ?? payload)
  }

  const scopeHint = plantWide
    ? (onlineOnly
      ? 'جستجو و اسکن در همهٔ تجهیزات فعال کارخانه، از سرور سایت؛ دست‌کم دو نویسه.'
      : serverReachable
        ? 'با اتصال، جستجو در همهٔ تجهیزات فعال کارخانه است؛ بدون اتصال، در نسخهٔ ذخیره‌شدهٔ این فیلد.'
        : 'بدون اتصال فقط نسخهٔ ذخیره‌شدهٔ این فیلد جستجو می‌شود. کد تجهیز دیگر را می‌توانید برای شناسایی هنگام همگام‌سازی ثبت کنید.')
    : (onlineOnly ? 'جستجو و اسکن از سرور سایت انجام می‌شود.' : 'بدون اتصال، جستجو از نسخهٔ ذخیره‌شده روی دستگاه است.')
  const helper = error
    ?? (missingDirectory && !onlineOnly ? 'فهرست آفلاین این تجهیز هنوز روی دستگاه کامل نشده است. به سرور سایت متصل شوید.' : null)
    ?? problem
    ?? scopeHint

  const pendingOffer = selectedLabel === '' && offersPendingCode({
    plantWide, onlineOnly, serverReachable, term: input, hits: options
  })
  const found = pendingOffer ? [...options, pendingChoice(input)] : options
  const choices = selected && !found.some(hit => String(hit.assetId) === String(selected.assetId))
    ? [selected, ...found]
    : found
  return (
    <Autocomplete
      options={choices}
      filterOptions={rows => rows}
      isOptionEqualToValue={(hit, chosen) => String(hit.assetId) === String(chosen.assetId)}
      getOptionLabel={hit => isPendingChoice(hit) ? hit.label : (assetDisplay(asAnswer(hit, 'SEARCH')) ?? hit.code)}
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
      noOptionsText={!input.trim()
        ? 'نام، کد یا شناسه را بنویسید'
        : shortForPlant
          ? 'برای جستجو در کل کارخانه دست‌کم دو نویسه بنویسید.'
          : plantWide && serverReachable
            ? 'تجهیز فعالی با این عبارت در کارخانه پیدا نشد.'
            : 'تجهیزی در محدودهٔ این فیلد پیدا نشد.'}
      onChange={(_, hit) => {
        if (isPendingChoice(hit)) {
          keepForServer(input, 'MANUAL')
          return
        }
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
