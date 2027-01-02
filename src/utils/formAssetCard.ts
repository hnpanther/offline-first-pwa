import { assetAnswer, isPendingAsset } from './assetValue'
import type { FieldDefinition } from '@/types/sync'

/** Equipment fields of a form that show something about the equipment chosen in them (backend V92). */
export function assetCardFieldKeys(fields: readonly FieldDefinition[] | undefined): ReadonlySet<string> {
  return new Set((fields ?? [])
    .filter(field => field.dataType === 'asset'
      && (field.validation?.showAssetState === true || field.validation?.showAssetHistory === true))
    .map(field => field.key))
}

/** The equipment to ask about; null while a code waits for the server to say which equipment it is. */
export function cardAssetId(value: unknown): string | null {
  if (isPendingAsset(value)) return null
  const id = assetAnswer(value)?.assetId
  return id == null || String(id) === '' ? null : String(id)
}

/**
 * `hidden`: the server does not show this to this person, or is older than V92; nothing is said, because
 * there is nothing the operator could do about it. `failed`: worth a second try.
 */
export function cardFailure(status: number | undefined): 'hidden' | 'failed' {
  return status === 403 || status === 404 ? 'hidden' : 'failed'
}
