import { apiClient } from './client'

/**
 * `/api/form-verifications` (backend V74). Online only, by design: the answer is the server's,
 * now, and the server sends it `no-store`. Nothing here is written to IndexedDB.
 */

/** A form this person may look numbers up in (`FormVerificationDtos.Profile`). */
export interface VerificationProfileDto {
  formId: number | string
  formTitle: string
  numberMode: 'FILING_ID' | 'FIELD'
  methods: string[]
  /** Whether the form offers «ثبت استفاده» at all. */
  recordsUse: boolean
}

export interface VerificationAnswerDto {
  key: string
  label: string
  value: string | null
}

export interface VerificationUseDto {
  id: number | string
  actionLabel: string
  usedAt: number
  usedByName?: string | null
  note?: string | null
  /** The stage's answers as text, in field order (V75). */
  values?: VerificationAnswerDto[]
  /** The photographs the use claimed; the tablet only counts them. */
  photoIds?: string[]
}

/** The closed set of stage field types (`VerificationStage.FIELD_TYPES`). */
export type StageFieldType = 'datetime' | 'text' | 'textarea' | 'number' | 'checkbox' | 'select' | 'image'

export interface StageFieldDto {
  key: string
  label: string
  type: StageFieldType
  required: boolean
  options?: string[]
}

/** A stage of the form as this filing stands (V75): whether it may be recorded now, and why not. */
export interface StageViewDto {
  label: string
  available: boolean
  reason?: string
  once: boolean
  requires?: string
  closes: boolean
  fields?: StageFieldDto[]
}

/** A stage photograph stored for one lookup, not yet claimed by a use. */
export interface StageFileDto {
  id: string
  stage: string
  fieldKey: string
  sizeBytes?: number
  width?: number
  height?: number
}

export interface VerificationLookupResult {
  checkId?: number | string
  verdict: string
  verdictLabel?: string
  checkedAt?: number
  formId?: number | string
  formTitle?: string
  submissionId?: number | string
  number?: string
  unitLabel?: string
  reportedByName?: string
  approvedByName?: string
  approvedAt?: number
  validFrom?: number
  validUntil?: number
  answers?: VerificationAnswerDto[]
  uses?: VerificationUseDto[]
  usesTotal?: number
  useActions?: string[]
  candidates?: Array<{ formId: number | string; formTitle: string }>
  /** Every stage with its availability (V75); absent from an older server, where `useActions` is all there is. */
  stages?: StageViewDto[]
  /** When a closing stage closed the filing (verdict `CLOSED`). */
  closedAt?: number
}

export interface VerificationUseResult {
  recorded: boolean
  duplicate: boolean
  verdict: string
  verdictLabel?: string
  use?: VerificationUseDto
  uses?: VerificationUseDto[]
  usesTotal?: number
  /** The stages as the filing now stands (V75); absent once nothing more can be recorded. */
  stages?: StageViewDto[]
}

export function fetchVerificationProfiles(signal?: AbortSignal): Promise<VerificationProfileDto[]> {
  return apiClient.get<VerificationProfileDto[]>('/api/form-verifications/profiles', signal)
}

export function lookupFormNumber(
  body: { number: string; method: string; formId?: number | string | null },
  signal?: AbortSignal
): Promise<VerificationLookupResult> {
  return apiClient.post<VerificationLookupResult>('/api/form-verifications', body, signal)
}

export function recordFormUse(
  body: {
    submissionId: number | string
    checkId?: number | string | null
    action: string
    note?: string | null
    clientActionId: string
    values?: Record<string, unknown>
  },
  signal?: AbortSignal
): Promise<VerificationUseResult> {
  return apiClient.post<VerificationUseResult>('/api/form-verifications/uses', body, signal)
}

/**
 * Uploads one stage photograph for a lookup, before the use that names it. Online, at once: the
 * photograph is never queued on the device, because a use can only be recorded online anyway.
 * The id is minted here, so a retried upload returns the same stored row.
 */
export function uploadStageFile(
  input: { id: string; checkId: number | string; stage: string; fieldKey: string; blob: Blob; width?: number; height?: number },
  signal?: AbortSignal
): Promise<StageFileDto> {
  const form = new FormData()
  form.append('id', input.id)
  form.append('checkId', String(input.checkId))
  form.append('stage', input.stage)
  form.append('fieldKey', input.fieldKey)
  if (input.width) form.append('width', String(input.width))
  if (input.height) form.append('height', String(input.height))
  form.append('file', input.blob, 'stage-photo.jpg')
  return apiClient.multipart<StageFileDto>('/api/form-verifications/files', form, signal)
}
