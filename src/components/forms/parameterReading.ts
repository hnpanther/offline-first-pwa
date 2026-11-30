/**
 * The band shown under a parameter reading on an asset-parameter line.
 * Same rule as the panel's `line-group.js` and the log-sheet fill page:
 * the standard range is always shown, and a state gate withholds the live colour.
 */

export interface ParameterBand {
  gated: boolean
  warningText: string | null
  dangerText: string | null
  warningMin: number | null
  warningMax: number | null
  dangerMin: number | null
  dangerMax: number | null
}

function bound(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

function formatBound(value: number): string {
  return value === Math.trunc(value) ? String(Math.trunc(value)) : String(value)
}

function formatRange(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return `${formatBound(min)}–${formatBound(max)}`
  if (min !== null) return `≥ ${formatBound(min)}`
  if (max !== null) return `≤ ${formatBound(max)}`
  return null
}

function nested(validation: Record<string, unknown> | undefined, key: string): { min: number | null, max: number | null } {
  const raw = validation?.[key]
  if (!raw || typeof raw !== 'object') return { min: null, max: null }
  const range = raw as { min?: unknown, max?: unknown }
  return { min: bound(range.min), max: bound(range.max) }
}

export function parameterBand(validation?: Record<string, unknown>): ParameterBand {
  let warning = nested(validation, 'warning')
  if (warning.min === null && warning.max === null) {
    warning = { min: bound(validation?.min), max: bound(validation?.max) }
  }
  const danger = nested(validation, 'danger')
  const conditions = validation?.conditions
  const gated = Array.isArray(conditions) && conditions.length > 0
  return {
    gated,
    warningText: formatRange(warning.min, warning.max),
    dangerText: formatRange(danger.min, danger.max),
    warningMin: gated ? null : warning.min,
    warningMax: gated ? null : warning.max,
    dangerMin: gated ? null : danger.min,
    dangerMax: gated ? null : danger.max,
  }
}

/** How the parameter's own value is entered. A missing type stays a number, as a class band is. */
export function parameterValueKind(
  dataType: string | undefined
): 'number' | 'choice' | 'checkbox' | 'media' | 'text' {
  if (dataType === 'select' || dataType === 'multiselect') return 'choice'
  if (dataType === 'checkbox') return 'checkbox'
  if (parameterMediaKind(dataType)) return 'media'
  if (dataType == null || dataType === '' || dataType === 'number') return 'number'
  return 'text'
}

export function parameterMediaKind(dataType: string | undefined): 'IMAGE' | 'AUDIO' | 'VIDEO' | null {
  if (dataType === 'image') return 'IMAGE'
  if (dataType === 'audio') return 'AUDIO'
  if (dataType === 'video') return 'VIDEO'
  return null
}

/**
 * Text for a stored parameter reading. An object is a lookup, an asset or a file
 * reference; stringifying it is the `[object Object]` the operator must not see.
 */
export function parameterReadingText(
  dataType: string | undefined,
  raw: unknown,
  optionLabel?: (value: unknown) => string
): string {
  if (raw == null || raw === '') return '—'
  const kind = parameterValueKind(dataType)
  if (kind === 'media' || mediaCount(raw) > 0) return mediaReadingLabel(dataType, raw)
  if (kind === 'checkbox') {
    return raw === true || raw === 'true' ? 'بله' : raw === false || raw === 'false' ? 'خیر' : String(raw)
  }
  if (kind === 'choice' && optionLabel) return optionLabel(raw)
  if (raw && typeof raw === 'object') return objectReadingText(raw)
  return String(raw)
}

function objectReadingText(raw: object): string {
  const record = raw as { label?: unknown; code?: unknown; assetId?: unknown; name?: unknown }
  const label = typeof record.label === 'string' ? record.label.trim() : ''
  const code = typeof record.code === 'string' ? record.code.trim() : ''
  if (label && code && label !== code) return `${label} · ${code}`
  if (label || code) return label || code
  if (typeof record.name === 'string' && record.name.trim()) return record.name.trim()
  if (record.assetId != null && String(record.assetId).trim()) return String(record.assetId)
  return '—'
}

/** A stored media reading is a count, never the raw object. */
export function mediaReadingLabel(dataType: string | undefined, raw: unknown): string {
  const count = mediaCount(raw)
  if (count === 0) return '—'
  const noun = dataType === 'audio' ? 'صوت' : dataType === 'video' ? 'ویدئو' : 'تصویر'
  return `${count} ${noun}`
}

function mediaCount(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0
  const ids = (raw as { ids?: unknown }).ids
  return Array.isArray(ids) ? ids.length : 0
}

export function parameterSeverity(band: ParameterBand, raw: unknown): 'danger' | 'warning' | 'ok' | null {
  if (band.gated) return null
  const value = bound(raw)
  if (raw === '' || raw == null || value === null) return null
  if (band.dangerMin !== null && value < band.dangerMin) return 'danger'
  if (band.dangerMax !== null && value > band.dangerMax) return 'danger'
  if (band.warningMin !== null && value < band.warningMin) return 'warning'
  if (band.warningMax !== null && value > band.warningMax) return 'warning'
  return 'ok'
}
