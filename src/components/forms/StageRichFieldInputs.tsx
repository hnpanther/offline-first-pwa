import { Autocomplete, Box, Button, Chip, CircularProgress, FormHelperText, Stack, TextField, Typography } from '@mui/material'
import MicIcon from '@mui/icons-material/Mic'
import VideocamIcon from '@mui/icons-material/Videocam'
import StopIcon from '@mui/icons-material/Stop'
import { useEffect, useRef, useState } from 'react'
import { captureQuality } from '@/services/settings/captureQuality'
import { ApiError } from '@/services/api/client'
import {
  searchStageAssets,
  searchStageListItems,
  uploadStageFile,
  type StageAssetDto,
  type StageFieldDto,
  type StageListItemDto
} from '@/services/api/formVerification'
import {
  MAX_STAGE_CHOICES,
  stageAssetHint,
  type StageAssetChoice,
  type StageChoice,
  type StagePhoto
} from '@/utils/formVerification'
import {
  formatDuration,
  startAudioRecording,
  startVideoRecording,
  type AudioRecorderHandle,
  type VideoRecorderHandle
} from '@/utils/mediaCapture'

/**
 * The stage fields that take the form's own richer types (2026-12-20): a choice from a reference
 * list («پرسنل انجام‌دهنده»), an asset, a drawn signature, a video and a sound recording.
 *
 * A stage is recorded online only, so all of them talk to the server at once and through the
 * lookup: a list and the asset register are searched on the server (nothing is stored on the
 * device), and a file is uploaded the moment it is made, owned by the lookup until the use names
 * it. The server takes every label from its own list and register; the tablet sends codes and ids.
 */

type StageContext = {
  field: StageFieldDto
  label: string
  stage: string
  checkId: number | string | undefined
  disabled?: boolean
}

function failureText(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message ? err.message : fallback
}

/** Debounced server search; an empty term lists the first items, as the panel's picker does. */
function useStageSearch<T>(search: (q: string, signal: AbortSignal) => Promise<T[]>, term: string, enabled: boolean) {
  const [options, setOptions] = useState<T[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const searchRef = useRef(search)
  searchRef.current = search
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError(null)
      searchRef.current(term.trim(), controller.signal)
        .then(rows => setOptions(rows))
        .catch(err => {
          if (controller.signal.aborted) return
          setError(failureText(err, 'جستجو به سرور نرسید. اتصال را بررسی کنید.'))
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, 250)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [term, enabled])
  return { options, loading, error }
}

/** «انتخاب از فهرست مرجع» / «چند انتخاب از فهرست مرجع»: searched on the server through the lookup. */
export function StageLookupInput({
  field,
  label,
  stage,
  checkId,
  disabled,
  value,
  onChange
}: StageContext & { value: StageChoice[]; onChange: (next: StageChoice[]) => void }) {
  const multi = field.type === 'lookupmulti'
  const [term, setTerm] = useState('')
  const [open, setOpen] = useState(false)
  const { options, loading, error } = useStageSearch<StageListItemDto>(
    (q, signal) => searchStageListItems({ checkId: checkId!, stage, fieldKey: field.key, q }, signal),
    term,
    open && checkId != null
  )
  const atLimit = multi && value.length >= MAX_STAGE_CHOICES
  const choices: StageChoice[] = options.map(o => ({ code: o.code, label: o.label }))
  const details = new Map(options.map(o => [o.code, o.detail]))
  return (
    <Box>
      <Autocomplete<StageChoice, boolean>
        multiple={multi}
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        disabled={disabled || checkId == null}
        options={choices}
        loading={loading}
        filterOptions={x => x}
        getOptionLabel={o => (o.label ? `${o.label} (${o.code})` : o.code)}
        isOptionEqualToValue={(a, b) => a.code.toLowerCase() === b.code.toLowerCase()}
        getOptionDisabled={() => atLimit}
        value={multi ? value : (value[0] ?? null)}
        onChange={(_, next) => {
          if (Array.isArray(next)) onChange(next.slice(0, MAX_STAGE_CHOICES))
          else onChange(next ? [next] : [])
        }}
        inputValue={term}
        onInputChange={(_, next, reason) => {
          if (reason !== 'reset') setTerm(next)
        }}
        noOptionsText={term.trim() ? 'موردی یافت نشد' : 'برای جستجو بنویسید'}
        loadingText="در حال جستجو…"
        renderOption={(props, option) => (
          <li {...props} key={option.code}>
            <Box>
              <Typography variant="body2">{option.label || option.code}</Typography>
              <Typography variant="caption" color="text.secondary">
                {option.code}
                {details.get(option.code) ? ` · ${details.get(option.code)}` : ''}
              </Typography>
            </Box>
          </li>
        )}
        renderTags={(tags, getTagProps) =>
          tags.map((tag, index) => {
            const { key, ...rest } = getTagProps({ index })
            return <Chip key={key} size="small" label={tag.label || tag.code} {...rest} />
          })
        }
        renderInput={params => <TextField {...params} size="small" label={label} />}
      />
      <FormHelperText error={!!error}>
        {error ?? (atLimit ? `حداکثر ${MAX_STAGE_CHOICES} انتخاب.` : 'جستجو با اتصال به سرور انجام می‌شود.')}
      </FormHelperText>
    </Box>
  )
}

/** «تجهیز»: the asset search, through the lookup; names an asset, never its readings. */
export function StageAssetInput({
  field,
  label,
  stage,
  checkId,
  disabled,
  value,
  onChange
}: StageContext & { value: StageAssetChoice | null; onChange: (next: StageAssetChoice | null) => void }) {
  const [term, setTerm] = useState('')
  const [open, setOpen] = useState(false)
  // The server answers a term of two letters or more (`PlantWideAssetSearchQuery.MIN_TERM_LENGTH`).
  const searchable = term.trim().length >= 2
  const { options, loading, error } = useStageSearch<StageAssetDto>(
    (q, signal) => searchStageAssets({ checkId: checkId!, stage, fieldKey: field.key, q }, signal),
    term,
    open && searchable && checkId != null
  )
  const choices: StageAssetChoice[] = searchable
    ? options.map(o => ({ assetId: o.assetId, code: o.code, label: o.label }))
    : []
  return (
    <Box>
      <Autocomplete<StageAssetChoice, false>
        open={open}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        disabled={disabled || checkId == null}
        options={choices}
        loading={loading && searchable}
        filterOptions={x => x}
        getOptionLabel={o => (o.label ? `${o.code} — ${o.label}` : o.code)}
        isOptionEqualToValue={(a, b) => String(a.assetId) === String(b.assetId)}
        value={value}
        onChange={(_, next) => onChange(next)}
        inputValue={term}
        onInputChange={(_, next, reason) => {
          if (reason !== 'reset') setTerm(next)
        }}
        noOptionsText={searchable ? 'تجهیزی یافت نشد' : 'دست‌کم دو حرف از کد یا نام تجهیز را بنویسید'}
        loadingText="در حال جستجو…"
        renderInput={params => <TextField {...params} size="small" label={label} />}
      />
      <FormHelperText error={!!error}>{error ?? stageAssetHint(field)}</FormHelperText>
    </Box>
  )
}

const PAD_WIDTH = 640
const PAD_HEIGHT = 320

/** «امضا»: a pad; the drawing is a PNG uploaded at once and claimed by the use. */
export function StageSignatureInput({
  field,
  label,
  stage,
  checkId,
  disabled,
  value,
  onChange
}: StageContext & { value: StagePhoto[]; onChange: (next: StagePhoto[]) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const last = useRef<{ x: number; y: number } | null>(null)
  const pen = useRef(false)
  const [hasInk, setHasInk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const signed = value[0]

  const blank = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = '#111827'
    ctx.fillStyle = '#111827'
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    setHasInk(false)
  }

  useEffect(() => {
    if (!signed) blank()
  }, [signed])

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) * (e.currentTarget.width / rect.width),
      y: (e.clientY - rect.top) * (e.currentTarget.height / rect.height)
    }
  }

  const accept = async () => {
    const canvas = canvasRef.current
    if (!canvas || !hasInk || checkId == null) return
    setBusy(true)
    setError(null)
    try {
      const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('امضا ذخیره نشد.')
      const stored = await uploadStageFile({
        id: crypto.randomUUID(), checkId, stage, fieldKey: field.key, blob,
        width: canvas.width, height: canvas.height, fileName: 'stage-signature.png'
      })
      onChange([{ id: stored.id, previewUrl: URL.createObjectURL(blob) }])
    } catch (err) {
      setError(failureText(err, 'امضا به سرور نرسید. اتصال را بررسی کنید و دوباره امضا کنید.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box>
      <Typography variant="body2" sx={{ mb: 0.5 }}>{label}</Typography>
      {signed ? (
        <Stack direction="row" spacing={1} alignItems="center">
          <Box component="img" src={signed.previewUrl} alt="امضا"
            sx={{ width: 200, aspectRatio: `${PAD_WIDTH} / ${PAD_HEIGHT}`, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: '#fff' }} />
          <Button size="small" disabled={disabled} onClick={() => {
            URL.revokeObjectURL(signed.previewUrl)
            onChange([])
          }}>
            امضای دوباره
          </Button>
        </Stack>
      ) : (
        <>
          <Box
            component="canvas"
            ref={canvasRef}
            width={PAD_WIDTH}
            height={PAD_HEIGHT}
            aria-label={label}
            sx={{ width: '100%', maxWidth: 420, aspectRatio: `${PAD_WIDTH} / ${PAD_HEIGHT}`, border: 1,
              borderColor: 'divider', borderRadius: 1, bgcolor: '#fff', touchAction: 'none', display: 'block' }}
            onPointerDown={(e: React.PointerEvent<HTMLCanvasElement>) => {
              if (disabled) return
              e.preventDefault()
              const ctx = e.currentTarget.getContext('2d')
              if (!ctx) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              pen.current = true
              const p = point(e)
              last.current = p
              ctx.beginPath()
              ctx.arc(p.x, p.y, ctx.lineWidth / 2, 0, Math.PI * 2)
              ctx.fill()
              setHasInk(true)
            }}
            onPointerMove={(e: React.PointerEvent<HTMLCanvasElement>) => {
              if (!pen.current || !last.current) return
              e.preventDefault()
              const ctx = e.currentTarget.getContext('2d')
              if (!ctx) return
              const p = point(e)
              ctx.beginPath()
              ctx.moveTo(last.current.x, last.current.y)
              ctx.lineTo(p.x, p.y)
              ctx.stroke()
              last.current = p
            }}
            onPointerUp={() => {
              pen.current = false
              last.current = null
            }}
            onPointerCancel={() => {
              pen.current = false
              last.current = null
            }}
          />
          <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
            <Button size="small" variant="outlined" disabled={disabled || busy || !hasInk || checkId == null}
              startIcon={busy ? <CircularProgress size={16} /> : undefined} onClick={() => void accept()}>
              ثبت امضا
            </Button>
            <Button size="small" disabled={disabled || busy || !hasInk} onClick={blank}>پاک کردن</Button>
          </Stack>
        </>
      )}
      <FormHelperText error={!!error}>
        {error ?? 'امضا همان لحظه به سرور فرستاده می‌شود و به نام شما و با زمان سرور ثبت می‌شود.'}
      </FormHelperText>
    </Box>
  )
}

/** «ویدئو» / «صدا»: recorded in the app, uploaded the moment it stops. */
export function StageMediaInput({
  field,
  label,
  stage,
  checkId,
  disabled,
  value,
  onChange
}: StageContext & { value: StagePhoto[]; onChange: (next: StagePhoto[]) => void }) {
  const video = field.type === 'video'
  const [audioHandle, setAudioHandle] = useState<AudioRecorderHandle | null>(null)
  const [videoHandle, setVideoHandle] = useState<VideoRecorderHandle | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const previewRef = useRef<HTMLVideoElement>(null)
  const recording = audioHandle != null || videoHandle != null
  const recorded = value[0]

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => {
    const el = previewRef.current
    if (!el || !videoHandle) return
    el.srcObject = videoHandle.stream
    void el.play().catch(() => undefined)
    return () => {
      el.srcObject = null
    }
  }, [videoHandle])

  // Leaving the page mid-recording releases the camera and microphone.
  useEffect(() => () => {
    audioHandle?.cancel()
    videoHandle?.cancel()
  }, [audioHandle, videoHandle])

  const start = async () => {
    setError(null)
    try {
      const quality = await captureQuality()
      if (video) setVideoHandle(await startVideoRecording(undefined, quality.video))
      else setAudioHandle(await startAudioRecording(undefined, quality.audio))
      setStartedAt(Date.now())
      setNow(Date.now())
    } catch (err) {
      setError(err instanceof Error && err.message && !(err instanceof DOMException)
        ? err.message
        : 'دسترسی به دوربین یا میکروفون ممکن نشد.')
    }
  }

  const stop = async () => {
    if (checkId == null) return
    setBusy(true)
    try {
      const clip = video ? await videoHandle!.stop() : await audioHandle!.stop()
      setAudioHandle(null)
      setVideoHandle(null)
      setStartedAt(null)
      const extension = clip.mimeType.includes('mp4') ? 'mp4' : 'webm'
      const stored = await uploadStageFile({
        id: crypto.randomUUID(), checkId, stage, fieldKey: field.key, blob: clip.blob,
        fileName: `stage-${video ? 'video' : 'audio'}.${extension}`
      })
      onChange([{ id: stored.id, previewUrl: URL.createObjectURL(clip.blob) }])
    } catch (err) {
      setError(failureText(err, 'فایل به سرور نرسید. اتصال را بررسی کنید و دوباره ضبط کنید.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box>
      <Typography variant="body2" sx={{ mb: 0.5 }}>{label}</Typography>
      {videoHandle && (
        <Box component="video" ref={previewRef} muted playsInline
          sx={{ width: '100%', maxWidth: 360, borderRadius: 1, bgcolor: '#000', display: 'block', mb: 0.5 }} />
      )}
      {recorded && !recording && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          {video
            ? <Box component="video" src={recorded.previewUrl} controls sx={{ width: 220, borderRadius: 1 }} />
            : <Box component="audio" src={recorded.previewUrl} controls />}
          <Button size="small" disabled={disabled || busy} onClick={() => {
            URL.revokeObjectURL(recorded.previewUrl)
            onChange([])
          }}>
            حذف
          </Button>
        </Stack>
      )}
      {!recorded && !recording && (
        <Button variant="outlined" size="small" disabled={disabled || busy || checkId == null}
          startIcon={video ? <VideocamIcon /> : <MicIcon />} onClick={() => void start()}>
          {video ? 'ضبط ویدئو' : 'ضبط صدا'}
        </Button>
      )}
      {recording && (
        <Button variant="contained" color="error" size="small" disabled={busy}
          startIcon={busy ? <CircularProgress size={16} /> : <StopIcon />} onClick={() => void stop()}>
          پایان ضبط {startedAt != null ? `(${formatDuration(now - startedAt)})` : ''}
        </Button>
      )}
      <FormHelperText error={!!error}>{error ?? 'فایل پس از پایان ضبط همان لحظه به سرور فرستاده می‌شود.'}</FormHelperText>
    </Box>
  )
}
