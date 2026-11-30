/**
 * The answer of an asset form field. The server stamps a resolved identity; the tablet may
 * hold a code or a tag until that stamp arrives. Chip serial is never part of this value.
 */

export interface AssetAnswer {
  type?: 'asset'
  assetId?: number | string
  code?: string
  label?: string
  tag?: string
  resolution?: 'RESOLVED' | 'AWAITING_IDENTIFICATION'
  rawCode?: string
  rawTag?: string
  captureMethod?: string
}

export function isAssetDataType(dataType: string | undefined): boolean {
  return dataType === 'asset'
}

export function assetAnswer(value: unknown): AssetAnswer | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as AssetAnswer
}

/** Blank when it names no equipment. An unreadable shape is not blank — the server rejects it. */
export function isAssetBlank(value: unknown): boolean {
  if (value == null) return true
  const answer = assetAnswer(value)
  if (!answer) return false
  const id = answer.assetId
  const hasId = id != null && String(id).trim() !== ''
  return !hasId && !text(answer.code) && !text(answer.tag) && !text(answer.rawCode) && !text(answer.rawTag)
}

export function assetDisplay(value: unknown): string | null {
  const answer = assetAnswer(value)
  if (!answer) return null
  const label = text(answer.label)
  const code = text(answer.code) || text(answer.rawCode)
  const base = label && code && label !== code ? `${label} · ${code}` : (label || code || text(answer.tag) || text(answer.rawTag))
  if (!base) return null
  return answer.resolution === 'AWAITING_IDENTIFICATION' ? `${base} · در انتظار شناسایی` : base
}

function text(value: string | undefined): string {
  return (value ?? '').trim()
}
