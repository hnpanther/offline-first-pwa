import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from '@mui/material'
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera'
import CloseIcon from '@mui/icons-material/Close'
import { useRef, useState } from 'react'
import { DateTimeFieldInput } from '@/components/forms/DateTimeFieldInput'
import { compressImage } from '@/utils/mediaCapture'
import { captureQuality } from '@/services/settings/captureQuality'
import { ApiError } from '@/services/api/client'
import { uploadStageFile, type StageFieldDto } from '@/services/api/formVerification'
import {
  MAX_STAGE_PHOTOS,
  stageNumberHint,
  type StageAssetChoice,
  type StageChoice,
  type StagePhoto
} from '@/utils/formVerification'
import {
  StageAssetInput,
  StageLookupInput,
  StageMediaInput,
  StageSignatureInput
} from '@/components/forms/StageRichFieldInputs'

/**
 * One field of a stage recorded after a lookup (backend V75): a time, a short or long text, a
 * number, yes/no, a choice from a list, or photographs — and, since 2026-12-20, the form's richer
 * types: a reference-list choice, an asset, a signature, a video or a sound recording
 * (`StageRichFieldInputs`).
 *
 * <h3>Photographs go to the server at once, and are never queued</h3>
 *
 * A stage can only be recorded online, so a photograph is uploaded the moment it is taken, owned
 * by the lookup on the server until the use names it; nothing is written to IndexedDB. Removing a
 * thumbnail only drops it from this use: the server removes a photograph no use claimed with its
 * nightly sweep.
 */
export function StageFieldInput({
  field,
  stage,
  checkId,
  value,
  onChange,
  disabled
}: {
  field: StageFieldDto
  stage: string
  checkId: number | string | undefined
  value: unknown
  onChange: (next: unknown) => void
  disabled?: boolean
}) {
  const label = field.required ? `${field.label} *` : field.label
  switch (field.type) {
    case 'datetime':
      return (
        <Box>
          {/* The picker marks a required field itself; the label passed is the plain one. */}
          <DateTimeFieldInput label={field.label} required={field.required} value={value} onChange={next => onChange(next)} />
          <Button size="small" sx={{ mt: 0.5 }} disabled={disabled}
            onClick={() => onChange({ type: 'datetime', epochMs: Date.now() })}>
            اکنون
          </Button>
        </Box>
      )
    case 'checkbox':
      return (
        <FormControlLabel
          control={<Checkbox checked={value === true} disabled={disabled} onChange={e => onChange(e.target.checked)} />}
          label={label}
        />
      )
    case 'select':
      return (
        <FormControl size="small" fullWidth disabled={disabled}>
          <InputLabel>{label}</InputLabel>
          <Select label={label} value={typeof value === 'string' ? value : ''} onChange={e => onChange(String(e.target.value))}>
            <MenuItem value="">—</MenuItem>
            {(field.options ?? []).map(o => <MenuItem key={o} value={o}>{o}</MenuItem>)}
          </Select>
        </FormControl>
      )
    case 'image':
      return (
        <StagePhotos field={field} label={label} stage={stage} checkId={checkId}
          photos={Array.isArray(value) ? (value as StagePhoto[]) : []} onChange={onChange} disabled={disabled} />
      )
    case 'lookup':
    case 'lookupmulti':
      return (
        <StageLookupInput field={field} label={label} stage={stage} checkId={checkId} disabled={disabled}
          value={Array.isArray(value) ? (value as StageChoice[]) : []} onChange={onChange} />
      )
    case 'asset':
      return (
        <StageAssetInput field={field} label={label} stage={stage} checkId={checkId} disabled={disabled}
          value={value && typeof value === 'object' ? (value as StageAssetChoice) : null} onChange={onChange} />
      )
    case 'signature':
      return (
        <StageSignatureInput field={field} label={label} stage={stage} checkId={checkId} disabled={disabled}
          value={Array.isArray(value) ? (value as StagePhoto[]) : []} onChange={onChange} />
      )
    case 'video':
    case 'audio':
      return (
        <StageMediaInput field={field} label={label} stage={stage} checkId={checkId} disabled={disabled}
          value={Array.isArray(value) ? (value as StagePhoto[]) : []} onChange={onChange} />
      )
    default: {
      const limits = field.type === 'number' ? stageNumberHint(field, value) : null
      return (
        <TextField
          size="small"
          fullWidth
          label={label}
          disabled={disabled}
          value={typeof value === 'string' ? value : ''}
          onChange={e => onChange(e.target.value)}
          error={limits?.tone === 'error'}
          color={limits?.tone === 'warning' ? 'warning' : undefined}
          helperText={limits?.text}
          multiline={field.type === 'textarea'}
          minRows={field.type === 'textarea' ? 2 : undefined}
          inputProps={{
            maxLength: field.type === 'textarea' ? 2000 : field.type === 'number' ? 30 : 500,
            inputMode: field.type === 'number' ? 'decimal' : undefined,
            dir: field.type === 'number' ? 'ltr' : undefined
          }}
        />
      )
    }
  }
}

function StagePhotos({
  field,
  label,
  stage,
  checkId,
  photos,
  onChange,
  disabled
}: {
  field: StageFieldDto
  label: string
  stage: string
  checkId: number | string | undefined
  photos: StagePhoto[]
  onChange: (next: unknown) => void
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const atLimit = photos.length >= MAX_STAGE_PHOTOS

  const take = async (file: File) => {
    if (checkId == null) return
    setBusy(true)
    setError(null)
    try {
      const { blob, width, height } = await compressImage(file, (await captureQuality()).photo)
      const id = crypto.randomUUID()
      const stored = await uploadStageFile({ id, checkId, stage, fieldKey: field.key, blob, width, height })
      onChange([...photos, { id: stored.id, previewUrl: URL.createObjectURL(blob) }])
    } catch (err) {
      setError(err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message
        ? err.message
        : 'عکس به سرور نرسید. اتصال را بررسی کنید و دوباره عکس بگیرید.')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <Box>
      <Typography variant="body2" sx={{ mb: 0.5 }}>{label}</Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
        {photos.map(p => (
          <Box key={p.id} sx={{ position: 'relative' }}>
            <Box component="img" src={p.previewUrl} alt="عکس مرحله"
              sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1, border: 1, borderColor: 'divider' }} />
            <IconButton size="small" aria-label="حذف عکس" disabled={disabled}
              sx={{ position: 'absolute', top: -8, insetInlineEnd: -8, bgcolor: 'background.paper' }}
              onClick={() => {
                URL.revokeObjectURL(p.previewUrl)
                onChange(photos.filter(x => x.id !== p.id))
              }}>
              <CloseIcon fontSize="inherit" />
            </IconButton>
          </Box>
        ))}
        <input ref={inputRef} type="file" accept="image/*" capture="environment" hidden
          onChange={e => {
            const file = e.target.files?.[0]
            if (file) void take(file)
          }} />
        <Button variant="outlined" size="small" disabled={disabled || busy || atLimit || checkId == null}
          startIcon={busy ? <CircularProgress size={16} /> : <PhotoCameraIcon />}
          onClick={() => inputRef.current?.click()}>
          گرفتن عکس
        </Button>
      </Stack>
      <FormHelperText error={!!error}>
        {error ?? (atLimit ? `حداکثر ${MAX_STAGE_PHOTOS} عکس.` : 'عکس همان لحظه به سرور فرستاده می‌شود.')}
      </FormHelperText>
    </Box>
  )
}
