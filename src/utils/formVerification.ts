import type { FormApprovalPolicy } from '@/types'
import type { StageFieldDto, StageViewDto } from '@/services/api/formVerification'

/**
 * The tablet's half of an approved form looked up by number (backend V74, forms.md «Looking up
 * an approved filing by number»). Pure, so the rules the page depends on are tested on their own.
 *
 * The server is the only judge: every verdict here is one it gave, and nothing on the tablet
 * ever decides that a permit is valid. What the tablet decides is narrower — whether an answer
 * it already holds is still fresh enough to act on, and how to word it.
 */

/** A verdict the server can answer with (`VerificationVerdict.answered()`). */
export type VerificationVerdict =
  | 'VALID'
  | 'NOT_YET_VALID'
  | 'EXPIRED'
  | 'PENDING_APPROVAL'
  | 'UNDER_REVISION'
  | 'REVOKED'
  | 'CLOSED'
  | 'NOT_FOUND'
  | 'AMBIGUOUS'

export type VerificationMethod = 'TYPED' | 'QR' | 'BARCODE' | 'NFC'

/**
 * How long an answer may be acted on. A permit can be revoked a minute after it was shown, and
 * an operator who looked a number up, walked to the work and pressed «ثبت» twenty minutes later
 * would be recording a use against the server's old answer. Past this the page asks for a fresh
 * lookup. The server re-judges the filing when the use arrives anyway; this keeps the screen
 * from showing a green «معتبر» that is no longer the server's answer.
 */
export const RESULT_FRESH_MS = 5 * 60_000

/** Unknown or missing reads as `OPTIONAL`, as the server reads a filing older than V74. */
export function approvalPolicyOf(raw: unknown): FormApprovalPolicy | undefined {
  if (raw === 'NONE' || raw === 'OPTIONAL' || raw === 'REQUIRED') return raw
  return undefined
}

/** A delivered filing that a supervisor has still to approve. */
export function isAwaitingApproval(
  row: { serverStatus?: string | null; approvalPolicy?: string | null }
): boolean {
  return row.serverStatus === 'SUBMITTED' && row.approvalPolicy === 'REQUIRED'
}

const VERDICT_TEXT: Record<VerificationVerdict, { label: string; detail: string; tone: 'success' | 'info' | 'warning' | 'error' }> = {
  VALID: { label: 'معتبر', detail: 'این فرم تأیید شده و اکنون در بازهٔ اعتبار است.', tone: 'success' },
  NOT_YET_VALID: { label: 'هنوز معتبر نشده', detail: 'تأیید شده، اما بازهٔ اعتبارش هنوز شروع نشده است.', tone: 'info' },
  EXPIRED: { label: 'منقضی شده', detail: 'بازهٔ اعتبار این فرم تمام شده است.', tone: 'error' },
  PENDING_APPROVAL: { label: 'در انتظار تأیید', detail: 'این فرم ثبت شده اما هنوز تأیید نشده است. پیش از تأیید معتبر نیست.', tone: 'warning' },
  UNDER_REVISION: { label: 'در حال اصلاح', detail: 'این فرم برای اصلاح بازگردانده شده و تا ثبت و تأیید دوباره معتبر نیست.', tone: 'warning' },
  REVOKED: { label: 'ابطال شده', detail: 'این فرم ابطال شده و معتبر نیست.', tone: 'error' },
  CLOSED: { label: 'بسته شده', detail: 'کار این فرم با ثبت مرحلهٔ پایانی بسته شده است؛ ثبت تازه‌ای پذیرفته نمی‌شود.', tone: 'info' },
  NOT_FOUND: { label: 'یافت نشد', detail: 'فرمی با این شماره یافت نشد، یا شما اجازهٔ دیدن آن را ندارید.', tone: 'error' },
  AMBIGUOUS: { label: 'چند فرم با این شماره', detail: 'این شماره در بیش از یک فرم هست. فرم را انتخاب کنید.', tone: 'info' }
}

export function verdictText(verdict: string | null | undefined): { label: string; detail: string; tone: 'success' | 'info' | 'warning' | 'error' } {
  return VERDICT_TEXT[(verdict ?? 'NOT_FOUND') as VerificationVerdict] ?? VERDICT_TEXT.NOT_FOUND
}

/**
 * Whether «ثبت استفاده» may be offered for an answer. Only the server's `VALID`, with the
 * filing id it returns only then, while the server can be reached, and while the answer is fresh.
 * The device clock is used only to measure the answer's age against the moment it arrived on
 * this device — never against the server's `checkedAt`, which a wrong tablet clock would distort.
 */
export function canRecordUse(input: {
  verdict: string | null | undefined
  submissionId: unknown
  useActions: readonly string[] | undefined
  receivedAt: number
  now: number
  online: boolean
}): boolean {
  if (input.verdict !== 'VALID' || input.submissionId == null) return false
  if (!input.useActions || input.useActions.length === 0) return false
  if (!input.online) return false
  const age = input.now - input.receivedAt
  return age >= 0 && age <= RESULT_FRESH_MS
}

/** True when an answer has outlived {@link RESULT_FRESH_MS}, or the device clock went backwards. */
export function isStale(receivedAt: number, now: number): boolean {
  const age = now - receivedAt
  return age < 0 || age > RESULT_FRESH_MS
}

/**
 * The scan sources a form's profile offers, as {@link ScanFieldAdornment} takes them, and
 * whether typing is offered. `TYPED` is the keyboard; the other three are readers.
 */
export function scanSourcesOf(methods: readonly string[]): { sources: Array<'NFC' | 'QR' | 'BARCODE'>; typed: boolean } {
  const sources: Array<'NFC' | 'QR' | 'BARCODE'> = []
  for (const m of methods) {
    if ((m === 'NFC' || m === 'QR' || m === 'BARCODE') && !sources.includes(m)) sources.push(m)
  }
  return { sources, typed: methods.includes('TYPED') }
}

/** Every method any of the given profiles accepts — the page offers their union before a form is chosen. */
export function unionOfMethods(profiles: ReadonlyArray<{ methods: readonly string[] }>): string[] {
  const out: string[] = []
  for (const p of profiles) for (const m of p.methods) if (!out.includes(m)) out.push(m)
  return out
}

/** A fresh idempotency key for one press of «ثبت»; reused for that press's retries only. */
export function newClientActionId(): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `verify-use-${random}`
}

// ------------------------------------------------------------------ stages (backend V75)

/** At most this many photographs per stage photo field (`VerificationStage.MAX_PHOTOS_PER_FIELD`). */
export const MAX_STAGE_PHOTOS = 3

/** A stage photograph on the device: its server id once uploaded, and a local preview. */
export interface StagePhoto {
  id: string
  previewUrl: string
}

/** What the person has entered for one stage, by field key. A photo field holds {@link StagePhoto}s. */
export type StageDraft = Record<string, unknown>

/**
 * A new stage's starting values: a date-and-time field starts at «now» on this device — the person
 * corrects it if the work started earlier — and everything else starts empty. The server stamps its
 * own time on the use regardless; this value is what the person declares.
 */
export function initialStageDraft(stage: StageViewDto | null | undefined, now: number): StageDraft {
  const draft: StageDraft = {}
  for (const field of stage?.fields ?? []) {
    if (field.type === 'datetime') draft[field.key] = { type: 'datetime', epochMs: now }
    if (field.type === 'image') draft[field.key] = []
  }
  return draft
}

function isEmpty(field: StageFieldDto, value: unknown): boolean {
  if (value == null) return true
  if (field.type === 'image') return !Array.isArray(value) || value.length === 0
  if (field.type === 'checkbox') return typeof value !== 'boolean'
  if (typeof value === 'string') return value.trim() === ''
  return false
}

/** The labels of required fields still empty — said before a request is sent, not after. */
export function missingStageFields(stage: StageViewDto | null | undefined, draft: StageDraft): string[] {
  return (stage?.fields ?? []).filter(f => f.required && isEmpty(f, draft[f.key])).map(f => f.label)
}

/**
 * The values a use sends, in the shape the server normalises: a date and time as
 * `{type:'datetime', epochMs}`, a photo field as the uploaded ids, empty fields left out.
 */
export function stageValuesPayload(stage: StageViewDto | null | undefined, draft: StageDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const field of stage?.fields ?? []) {
    const value = draft[field.key]
    if (isEmpty(field, value)) continue
    if (field.type === 'image') out[field.key] = (value as StagePhoto[]).map(p => p.id)
    else if (typeof value === 'string') out[field.key] = value.trim()
    else out[field.key] = value
  }
  return out
}
