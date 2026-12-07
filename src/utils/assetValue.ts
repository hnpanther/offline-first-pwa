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

/** The server searches the whole plant only from this many characters (backend V56). */
export const PLANT_WIDE_MIN_LENGTH = 2

/** Whether a field's author ticked «search every active asset while online». */
export function searchesWholePlant(validation: { onlineAssetSearchScope?: string } | undefined | null): boolean {
  return validation?.onlineAssetSearchScope === 'ALL_ACTIVE'
}

/** Characters as the operator counts them, so one Persian letter is one, not two code units. */
export function termLength(term: string): number {
  return Array.from(term.trim()).length
}

/**
 * Whether the picker should offer to keep a typed code for the server to identify at sync.
 *
 * Only on a plant-wide field that may be filled offline, only when the site server could not
 * be asked, and only when nothing the tablet holds is already exactly that code — picking the
 * real row is always better than a code waiting to be identified.
 */
export function offersPendingCode(options: {
  plantWide: boolean
  onlineOnly: boolean
  serverReachable: boolean
  term: string
  hits: Array<{ code: string; tag?: string | null }>
}): boolean {
  if (!options.plantWide || options.onlineOnly || options.serverReachable) return false
  if (termLength(options.term) < PLANT_WIDE_MIN_LENGTH) return false
  const needle = compactIdentity(options.term)
  return !options.hits.some(hit => compactIdentity(hit.code) === needle || compactIdentity(hit.tag) === needle)
}

/**
 * An answer naming equipment the tablet could not identify. A typed value is a code; a scanned
 * one is a tag, because the label on the equipment carries the tag (backend roadmap §25). The
 * server identifies it at sync across the plant, or keeps it as evidence.
 */
export function pendingAssetAnswer(value: string, method: 'MANUAL' | 'SCAN'): AssetAnswer {
  const trimmed = value.trim()
  return method === 'SCAN'
    ? { type: 'asset', rawTag: trimmed, resolution: 'AWAITING_IDENTIFICATION', captureMethod: 'SCAN' }
    : { type: 'asset', rawCode: trimmed, resolution: 'AWAITING_IDENTIFICATION', captureMethod: 'MANUAL' }
}

/** True for an answer that names no resolved asset yet, only a code or a tag. */
export function isPendingAsset(value: unknown): boolean {
  const answer = assetAnswer(value)
  if (!answer) return false
  const id = answer.assetId
  const hasId = id != null && String(id).trim() !== ''
  return !hasId && (!!text(answer.rawCode) || !!text(answer.rawTag) || !!text(answer.code) || !!text(answer.tag))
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

/**
 * The hit the asset field should display.
 *
 * A search list is replaced on every keystroke and dropped when the request finishes, so a
 * value taken only from the current results becomes empty the moment the operator picks one.
 * The stored answer is itself a hit: code, label and tag were copied onto it at selection.
 */
export function assetHitForAnswer<T extends { assetId: number | string }>(
  value: unknown,
  options: T[]
): T | null {
  const answer = assetAnswer(value)
  if (!answer || answer.assetId == null || String(answer.assetId).trim() === '') return null
  const found = options.find(hit => String(hit.assetId) === String(answer.assetId))
  if (found) return found
  const numeric = typeof answer.assetId === 'number' ? answer.assetId : Number(answer.assetId)
  return {
    assetId: Number.isFinite(numeric) ? numeric : answer.assetId,
    code: answer.code ?? '',
    label: answer.label ?? answer.code ?? String(answer.assetId),
    tag: answer.tag ?? null
  } as unknown as T
}

/**
 * The one equipment a scan named.
 *
 * An exact tag or code wins. Several exact hits are not a guess. A search that returned
 * exactly one row is that row. Anything else stays for the operator to pick.
 */
export function matchScannedAsset<T extends { code: string; tag?: string | null }>(
  payload: string,
  hits: T[]
): T | null {
  const needle = compactIdentity(payload)
  if (!needle || hits.length === 0) return null
  const exact = hits.filter(hit =>
    compactIdentity(hit.tag) === needle || compactIdentity(hit.code) === needle
  )
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null
  return hits.length === 1 ? hits[0] : null
}

function compactIdentity(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[\s:-]/g, '')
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
