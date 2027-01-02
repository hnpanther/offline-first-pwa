import { commitPull, readPullScope, type PullScope } from './pullScope'
import { fetchFillableForms } from '@/services/api'
import { replaceFormDefinitions } from '@/services/storage/formDefinitions'
import { mapFormFieldSnapshots, mapRequiredLookups } from '@/services/forms/mapFormFields'
import { toIdString } from '@/utils/ids'
import { mapReferenceDocuments } from '@/utils/referenceDocuments'
import { approvalPolicyOf } from '@/utils/formVerification'
import type { CachedFormDefinition } from '@/types'

/**
 * Pulls fillable form definitions into IndexedDB so offline create still has a schema.
 * Never throws — a catalog failure must not break inbox / log-sheet sync.
 */
export async function pullFillableForms(signal?: AbortSignal, expected?: PullScope): Promise<CachedFormDefinition[]> {
  try {
    const scope = expected ?? await readPullScope()
    const dtos = await fetchFillableForms(signal)
    const forms: CachedFormDefinition[] = dtos.map(dto => ({
      id: toIdString(dto.id),
      schemaVersionId: dto.schemaVersionId != null ? toIdString(dto.schemaVersionId) : undefined,
      code: dto.code,
      title: dto.title,
      description: dto.description,
      active: dto.active !== false,
      subjectUnitIds: (dto.subjectUnitIds ?? []).map(toIdString),
      fields: mapFormFieldSnapshots(dto.fields),
      requiredLookups: mapRequiredLookups(dto.requiredLookups),
      referenceDocuments: mapReferenceDocuments(dto.referenceDocuments),
      layout: dto.layout ?? undefined,
      units: dto.units ?? undefined,
      approvalPolicy: approvalPolicyOf(dto.approvalPolicy),
      verificationNumberField: dto.verificationNumberField || undefined,
      tabletFiling: dto.tabletFiling === false ? false : undefined,
      onlineOnly: dto.onlineOnly === true ? true : undefined,
      fetchedAt: Date.now()
    }))
    await commitPull(scope, () => replaceFormDefinitions(forms))
    return forms
  } catch (err) {
    console.warn('Fillable form catalog pull failed', err)
    return []
  }
}
