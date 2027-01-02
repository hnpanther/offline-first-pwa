/**
 * ALL server API calls are defined here.
 * UI components, hooks, and sync services import only from this file.
 * Never import apiClient directly outside this module.
 *
 * Endpoint groups:
 *   - Health
 *   - Bootstrap (light user + operational units)
 *   - Log sheet bundles (per-sheet reference data)
 *   - Asset lookup (NFC scan → asset info)
 *   - Log sheets (push submitted log sheets)
 */

import { apiClient, ApiError } from './client'
import type {
  FormAssetCard,
  AssetCard,
  AssetCardRound,
  AssetCardFiling,
  AssetClass,
  AssetEntry,
  AssetScanMode,
  Location,
  PlantSystem,
  MainFunction,
  SubFunction,
  LogSheetServerStatus,
  LogSheetAssignmentType,
  OperationalUnit,
  ReadingRejection,
  RoundExcuse
} from '@/types'
import type { AssetFieldOverrideSnapshot, FieldDefinition, IssuedEntrySchema } from '@/types/sync'
import type { LoginRequest, LoginResponse, SignInAnswer, SignInCodeRequired, LoginCaptcha } from '@/types/auth'
import type { EnrollmentStateResponse, LoginChallengeResponse, WipeConfirmedResponse } from '@/types/device'
import { roundNumber } from '@/utils/ids'
import { measuredRequest } from '@/services/clock/serverClock'

// ===========================================================================
// Health
// ===========================================================================

export async function login(
  credentials: LoginRequest,
  signal?: AbortSignal
): Promise<SignInAnswer> {
  // Measured: a server from V28 on says its time in the answer, which sets this device's clock
  // correction from the first moment of a session (PWA roadmap §7). An older server says nothing,
  // and nothing is recorded.
  return measuredRequest(() =>
    apiClient.post<SignInAnswer & { serverTime?: number }>('/api/auth/login', credentials, signal, false)
  )
}

/** The second step for a person with a one-time code (backend V82). */
export async function signInWithCode(challengeId: string, otpCode: string): Promise<LoginResponse> {
  return measuredRequest(() =>
    apiClient.post<LoginResponse>('/api/auth/otp', { challengeId, otpCode }, undefined, false)
  )
}

/** Whether the login page has to show a picture, and the picture (backend V86). */
export async function fetchLoginCaptcha(): Promise<LoginCaptcha> {
  return apiClient.post<LoginCaptcha>('/api/auth/captcha', {}, undefined, false)
}

/** Another code for the same sign-in; the one before it stops working. */
export async function resendSignInCode(challengeId: string): Promise<SignInCodeRequired> {
  return apiClient.post<SignInCodeRequired>('/api/auth/otp/resend', { challengeId }, undefined, false)
}

// ===========================================================================
// Device enrolment — all unauthenticated: the device asking is not yet trusted
// ===========================================================================

/** A nonce to sign at login, or `{enforced: false}` when the server does not enrol devices. */
export async function fetchLoginChallenge(
  deviceId: number,
  keyFingerprint: string,
  signal?: AbortSignal
): Promise<LoginChallengeResponse> {
  return apiClient.post<LoginChallengeResponse>(
    '/api/auth/challenge',
    { deviceId, keyFingerprint },
    signal,
    false
  )
}

export async function requestDeviceEnrollment(
  publicKey: string,
  label: string | undefined,
  signal?: AbortSignal
): Promise<EnrollmentStateResponse> {
  return apiClient.post<EnrollmentStateResponse>(
    '/api/devices/enrollment-requests',
    { publicKey, label },
    signal,
    false
  )
}

export async function confirmDeviceEnrollment(
  requestId: number,
  enrollmentCode: string,
  signature: string,
  signal?: AbortSignal
): Promise<EnrollmentStateResponse> {
  // The id travels in the body, not the path: this endpoint is unauthenticated and must be on the
  // server's exact-match list of pre-authentication paths, which a path variable cannot be.
  return apiClient.post<EnrollmentStateResponse>(
    '/api/devices/enrollment-requests/confirm',
    { requestId, enrollmentCode, signature },
    signal,
    false
  )
}

/**
 * A revoked device confirming it has deleted its data (backend V28, wipe on revoke). Signed with
 * this device's key over `wipeMessage(deviceId, wipeOrderedAt)`; unauthenticated, because the
 * revoke ended every session. Under the enrolment prefix so the nginx rate limit already covers it.
 */
export async function confirmDeviceWipe(
  deviceId: number,
  wipeOrderedAt: number,
  signature: string,
  signal?: AbortSignal
): Promise<WipeConfirmedResponse> {
  return apiClient.post<WipeConfirmedResponse>(
    '/api/devices/enrollment-requests/wipe-confirm',
    { deviceId, wipeOrderedAt, signature },
    signal,
    false
  )
}

// ===========================================================================
// Log sheet inbox (kartabl)
// ===========================================================================

/** Server log sheet shape returned by inbox / claim / release. */
export interface ServerLogSheet {
  id: number
  /** This round and no other (backend V92): a restored server can give `id` to a second round. */
  roundKey?: string | null
  localId?: string | null
  templateId?: number | null
  templateName?: string | null
  scopeSummary?: string | null
  operationalUnitId?: number | null
  status?: LogSheetServerStatus | null
  origin?: string | null
  assigneeUserId?: number | null
  assignmentType?: LogSheetAssignmentType | null
  assignedByUserId?: number | null
  completedByUserId?: number | null
  operatorName?: string | null
  dueAt?: number | null
  assignedAt?: number | null
  claimedAt?: number | null
  startedAt?: number | null
  completedAt?: number | null
  expiredAt?: number | null
  submittedAt?: number | null
  syncedAt?: number | null
  draftSavedAt?: number | null
  syncStatus?: string | null
  syncError?: string | null
  createdAt?: number | null
  updatedAt?: number | null
  /**
   * Per-asset field overrides frozen onto this sheet, keyed by asset id as a string.
   *
   * The server has always sent it — it is a column on the sheet entity the bundle serialises
   * whole — but nothing here declared it, so `applyLogSheetBundle` never copied it onto the
   * stored record and `sheetFieldDefinitions` found `undefined` on every sheet. The device
   * therefore drew every asset against its class's bands, which is the defect the column
   * exists to remove.
   */
  entrySchema?: IssuedEntrySchema
  fieldOverridesSnapshot?: Record<string, AssetFieldOverrideSnapshot> | null
  /**
   * The round's OWN questions, frozen when this sheet was raised — asked once per sheet rather
   * than once per asset.
   *
   * Like `fieldOverridesSnapshot` above, this needed nothing new on the wire: the bundle
   * serialises the whole sheet entity, so both this and `sheetFormData` have travelled since
   * the server grew them. Declaring them is what lets the merge copy them onto the stored row.
   */
  /**
   * How this round identifies its assets — `NFC`, `QR`, `NFC_OR_QR` or `NONE`, frozen by the
   * server when the round was raised. Absent from a server older than that column, which the
   * device reads as `NFC`.
   */
  scanMode?: AssetScanMode | null
  sheetFieldDefinitionsSnapshot?: FieldDefinition[] | null
  /** The answers to those questions, keyed by field key. Null when nobody has answered. */
  sheetFormData?: Record<string, unknown> | null
  /**
   * Server time the answers last changed (`log_sheets.sheet_form_updated_at`) — on the wire since
   * V9, declared so a merge can tell answers older than this device's last delivery from newer
   * ones (`LogSheet.sheetFormDeliveredAt`).
   */
  sheetFormUpdatedAt?: number | null
  /** Completion needs every required question answered (backend V79). Absent from an older server. */
  requireRoundAnswers?: boolean | null
}

/** Server-generated rows for a log sheet (authoritative asset list). */
export interface ServerLogSheetEntry {
  assetId: number
  assetName?: string | null
  subFunctionCode?: string | null
  subFunctionTag?: string | null
  nfcTagId?: string | null
  /** Physical NFC chip serial (UID) snapshot, e.g. "00:aa:34:9f:12:cd". Optional. */
  nfcSerial?: string | null
  classId?: number | null
  formData?: Record<string, unknown> | null
  createdAt?: number | null
  updatedAt?: number | null
  /**
   * Display name of whoever last recorded this entry's values.
   *
   * Resolved on the server: the device holds no user directory and a round is filled offline
   * where it could not fetch one. The bundle has always carried `filledByUserId`, which names
   * nobody — this is the value the fill screen can actually show.
   */
  filledByName?: string | null
  /** Set while the asset is empty because a supervisor rejected its reading (backend V87). Never sent back. */
  rejection?: ReadingRejection | null
  /**
   * Previous accepted reading of each simple parameter, formatted on the server
   * (`value · jalali time`). Display only: a submit must not send it back.
   * Absent when this asset has no earlier sample. Stale until the next bundle refresh.
   */
  previousReadings?: Record<string, string> | null
  /**
   * The asset card (backend V57): criticality, status, live alarms and the last accepted rounds.
   * Display only, never sent back on submit. Absent from a server older than V57.
   */
  assetCard?: AssetCard | null
}

export interface LogSheetContextDto {
  locations?: Location[]
  plantSystems?: PlantSystem[]
  mainFunctions?: MainFunction[]
  subFunctions?: SubFunction[]
  assetEntries?: AssetEntry[]
  assetClasses?: AssetClass[]
  fieldDefinitions?: FieldDefinition[]
  scopeDisplayLabel?: string | null
  /**
   * The round's own questions, resolved by the server exactly as its fill page resolves them.
   * Present from the server that added it; an older server sends only the sheet's
   * `sheetFieldDefinitionsSnapshot`, which is null on a custom sheet until its first answer.
   */
  sheetFieldDefinitions?: FieldDefinition[]
  /**
   * The reference lists this round's lookup fields draw from, with the revision each stands at
   * (backend roadmap §31 Phase 2). The items never travel in a bundle — they arrive once per
   * device through `GET /api/lookups/{code}/items` (services/lookups/lookupSync.ts).
   */
  requiredLookups?: RequiredLookup[]
}

/** One list a round needs on the device. `code` is the list's identity; `revision` its version. */
export interface RequiredLookup {
  code: string
  name: string
  revision: number
}

/** One page of a reference list for a device — `GET /api/lookups/{code}/items`. */
export interface LookupDevicePage {
  code: string
  name: string
  revision: number
  serverTime: number
  leaseUntil: number
  columns: Array<{ key: string; label: string; searchable: boolean; display: boolean }>
  items: Array<{
    id: number
    code: string
    label: string
    active: boolean
    attributes: Record<string, string>
    parentCode?: string | null
    updatedAt: number
  }>
  hasMore: boolean
  nextSince: number
  nextAfterId: number
}

/** One reference document as the server lists it (backend V60) — ids are numbers on the wire. */
export interface ReferenceDocumentDto {
  id: number | string
  title: string
  description?: string | null
  fileName: string
  /** `application/pdf`, `image/jpeg` or `image/png` (V64); absent from an older server. */
  mimeType?: string | null
  sizeBytes: number
  revision: number
  ownerType: string
  ownerId: number | string
  uploadedAt?: number | null
}

/** Self-contained server payload for one log sheet (metadata + entries + scoped context). */
export interface LogSheetBundleDto {
  /** What the inbox sent, as a digest (backend R-68). Absent from an older server. */
  version?: string
  /** Set, with `version` and nothing else, for a round this device said it holds at that version. */
  unchangedId?: number | string
  /** On a round fetched alone; for a whole inbox it is on the response (backend V91). */
  databaseLife?: string | null
  /** This app cannot show the round: `sheet` names it and nothing of it was sent (backend R-81). */
  upgradeRequired?: boolean
  evidenceOnlySupported?: boolean
  sheet: ServerLogSheet
  entries: ServerLogSheetEntry[]
  context: LogSheetContextDto | null
  /**
   * The server's verdict on each signature on this round (backend roadmap §32) — see
   * `LogSheet.signatureStates`. Absent from an older server.
   */
  signatureStates?: Record<string, string>
  /**
   * The round's reference documents (backend V60): the template's, each asset's, each asset's
   * class's. The listing only — the bytes are `GET /api/log-sheets/{id}/documents/{documentId}`.
   * Absent from an older server and from a metadata-only bundle.
   */
  referenceDocuments?: ReferenceDocumentDto[] | null
  /**
   * Read-only texts frozen onto this round (backend V63). Among the round's questions, inside
   * each class, and inside an asset that has a text of its own. Absent when the round has none.
   */
  layout?: import('@/utils/formLayout').RoundLayout | null
  /** Why the round was not done or was finished incomplete, and the verdict (backend V79). */
  excuse?: RoundExcuse | null
}

export interface LogSheetInboxResponse {
  serverTime: number
  /** Which life of the database answered (backend V91); it changes when a backup is restored. */
  databaseLife?: string | null
  assigned: LogSheetBundleDto[]
  available: ServerLogSheet[]
  teamOpen?: ServerLogSheet[]
}

/** @param held `id:version,…` of the rounds kept from the last inbox; empty asks for every round */
export async function fetchLogSheetInbox(held = '', signal?: AbortSignal): Promise<LogSheetInboxResponse> {
  return measuredRequest(() => apiClient.get<LogSheetInboxResponse>(
    '/api/log-sheets/inbox', signal, true, { 'X-Held-Bundles': held }))
}

/**
 * A page of an asset's older history; `next` is absent on the last page. Since backend V67 a page
 * asked with `source` ALL or FORM also carries `filings`, and `next` names a round
 * (`beforeSheetId`) or a filing (`beforeFilingId`) — never both.
 */
export interface AssetHistoryCursor {
  beforeAt: number
  beforeSheetId?: number
  beforeFilingId?: number
}

export interface AssetHistoryPage {
  rounds: AssetCardRound[]
  filings?: AssetCardFiling[]
  next?: { beforeAt: number; beforeSheetId?: number; beforeFilingId?: number }
  /** The ceiling in force, counted from the newest round (backend V66). */
  maxRounds?: number
  /** True only when older rounds exist beyond the ceiling: they are in the reports, not here. */
  limitReached?: boolean
}

/**
 * GET /api/log-sheets/{id}/assets/{assetId}/history — older accepted rounds — and, with `source`
 * ALL or FORM, form filings (backend V67) — of one asset of this round, strictly before the
 * cursor. Online only: the card in the bundle is what works offline. Refused with 403 when the
 * round is not visible to this user or does not name the asset.
 *
 * `source` is always sent: the server defaults to ROUND for a tablet that does not send it.
 */
export async function fetchAssetHistory(
  serverId: number | string,
  assetId: number | string,
  cursor?: AssetHistoryCursor,
  limit?: number,
  signal?: AbortSignal,
  source: 'ALL' | 'ROUND' | 'FORM' = 'ROUND'
): Promise<AssetHistoryPage> {
  const query = historyQuery(cursor, source) + (limit != null ? `&limit=${limit}` : '')
  return apiClient.get<AssetHistoryPage>(
    `/api/log-sheets/${encodeURIComponent(String(serverId))}/assets/${encodeURIComponent(String(assetId))}/history?${query}`,
    signal
  )
}

function historyQuery(cursor: AssetHistoryCursor | undefined, source: 'ALL' | 'ROUND' | 'FORM'): string {
  const params = new URLSearchParams()
  if (cursor) {
    params.set('beforeAt', String(cursor.beforeAt))
    if (cursor.beforeFilingId != null) params.set('beforeFilingId', String(cursor.beforeFilingId))
    else if (cursor.beforeSheetId != null) params.set('beforeSheetId', String(cursor.beforeSheetId))
  }
  params.set('source', source)
  return params.toString()
}

function formAssetPath(formId: string, fieldKey: string, assetId: string): string {
  return `/api/forms/${encodeURIComponent(formId)}/fields/${encodeURIComponent(fieldKey)}/assets/${encodeURIComponent(assetId)}`
}

/**
 * What a form shows about the equipment just chosen in one of its fields (backend V92). Online only and
 * never stored. 403 means this field, or this equipment, is not one the person is told about; a server
 * older than V92 answers 404.
 */
export async function fetchFormAssetCard(
  formId: string, fieldKey: string, assetId: string, signal?: AbortSignal
): Promise<FormAssetCard> {
  return apiClient.get<FormAssetCard>(`${formAssetPath(formId, fieldKey, assetId)}/card`, signal)
}

/** «سوابق بیشتر» of that equipment, with the cursor and source of {@link fetchAssetHistory}. */
export async function fetchFormAssetHistory(
  formId: string, fieldKey: string, assetId: string, cursor: AssetHistoryCursor | undefined,
  source: 'ALL' | 'ROUND' | 'FORM', signal?: AbortSignal
): Promise<AssetHistoryPage> {
  return apiClient.get<AssetHistoryPage>(
    `${formAssetPath(formId, fieldKey, assetId)}/history?${historyQuery(cursor, source)}`, signal)
}

export async function fetchLogSheetBundle(
  serverId: number | string,
  signal?: AbortSignal
): Promise<LogSheetBundleDto> {
  return apiClient.get<LogSheetBundleDto>(`/api/log-sheets/${serverId}/bundle`, signal)
}

/**
 * One page of a reference list (backend roadmap §31 Phase 2). Refused with 403 when no open round
 * assigned to this user draws from the list — the caller then drops its copy.
 */
export async function fetchLookupPage(
  code: string,
  since: number,
  afterId: number,
  limit: number,
  signal?: AbortSignal
): Promise<LookupDevicePage> {
  const query = `since=${encodeURIComponent(String(since))}&afterId=${encodeURIComponent(String(afterId))}&limit=${limit}`
  return apiClient.get<LookupDevicePage>(`/api/lookups/${encodeURIComponent(code)}/items?${query}`, signal)
}

/** Live search of a reference list. Does not download or page the lease. */
export async function searchLookupItems(
  code: string,
  q: string,
  signal?: AbortSignal
): Promise<Array<{ code: string; label: string; active: boolean }>> {
  const query = `q=${encodeURIComponent(q)}`
  return apiClient.get(`/api/lookups/${encodeURIComponent(code)}/search?${query}`, signal)
}

export interface AssetFieldHit {
  assetId: number
  code: string
  label: string
  tag?: string | null
  classId?: number | null
  positionId?: number | null
}

export interface AssetDirectoryPage {
  revision?: string
  unchanged?: boolean
  assets: AssetFieldHit[]
  definitions?: Record<string, unknown>
  /** Effective parameters for assets whose bands differ from the class. Keyed by asset id. */
  assetDefinitions?: Record<string, unknown>
  nextAfterId: number
  hasMore: boolean
}

export async function searchLogSheetAssets(
  logSheetId: string,
  fieldKey: string,
  q: string,
  signal?: AbortSignal
): Promise<AssetFieldHit[]> {
  return apiClient.get(
    `/api/log-sheets/${encodeURIComponent(logSheetId)}/fields/${encodeURIComponent(fieldKey)}/assets?q=${encodeURIComponent(q)}`,
    signal
  )
}

export async function searchFormAssets(
  formId: string,
  fieldKey: string,
  q: string,
  signal?: AbortSignal,
  column?: string
): Promise<AssetFieldHit[]> {
  const query = `q=${encodeURIComponent(q)}${column ? `&column=${encodeURIComponent(column)}` : ''}`
  return apiClient.get(
    `/api/forms/${encodeURIComponent(formId)}/fields/${encodeURIComponent(fieldKey)}/assets?${query}`,
    signal
  )
}

export interface ClassParameterHit {
  key: string
  label: string
  dataType: string
  unit?: string | null
  validation?: Record<string, unknown>
}

export async function fetchLineParameters(
  formId: string,
  fieldKey: string,
  assetId: number,
  signal?: AbortSignal
): Promise<ClassParameterHit[]> {
  return apiClient.get(
    `/api/forms/${encodeURIComponent(formId)}/fields/${encodeURIComponent(fieldKey)}/parameters?assetId=${assetId}`,
    signal
  )
}

/**
 * Assets asked for per directory page. A server from before 2026-12-13 answers at most 100 and
 * the cursor carries on from there, so asking for more is safe against either.
 */
export const ASSET_DIRECTORY_PAGE_SIZE = 500

export async function fetchAssetDirectoryPage(
  formId: string,
  fieldKey: string,
  afterId: number,
  signal?: AbortSignal,
  column?: string,
  knownRevision?: string
): Promise<AssetDirectoryPage> {
  const columnQuery = column ? `&column=${encodeURIComponent(column)}` : ''
  return apiClient.get(
    `/api/forms/${encodeURIComponent(formId)}/fields/${encodeURIComponent(fieldKey)}/assets?afterId=${afterId}&limit=${ASSET_DIRECTORY_PAGE_SIZE}${columnQuery}${knownRevision ? "&knownRevision=" + encodeURIComponent(knownRevision) : ""}`,
    signal
  )
}

export async function claimLogSheet(
  serverId: number | string,
  signal?: AbortSignal
): Promise<LogSheetBundleDto> {
  return apiClient.post<LogSheetBundleDto>(
    `/api/log-sheets/${serverId}/claim`,
    {},
    signal
  )
}

export async function releaseLogSheet(
  serverId: number | string,
  signal?: AbortSignal
): Promise<ServerLogSheet> {
  return apiClient.post<ServerLogSheet>(
    `/api/log-sheets/${serverId}/release`,
    {},
    signal
  )
}

export async function assignLogSheet(
  serverId: number | string,
  operatorId: number | string,
  signal?: AbortSignal
): Promise<ServerLogSheet> {
  return apiClient.post<ServerLogSheet>(
    `/api/log-sheets/${serverId}/assign`,
    { operatorId: Number(operatorId) },
    signal
  )
}

export async function reassignLogSheet(
  serverId: number | string,
  operatorId: number | string,
  signal?: AbortSignal
): Promise<ServerLogSheet> {
  return apiClient.post<ServerLogSheet>(
    `/api/log-sheets/${serverId}/reassign`,
    { operatorId: Number(operatorId) },
    signal
  )
}

export interface UnitOperatorOption {
  id: number
  fullName: string
}

export async function fetchUnitOperators(
  unitId: number | string,
  signal?: AbortSignal
): Promise<UnitOperatorOption[]> {
  return apiClient.get<UnitOperatorOption[]>(
    `/api/operational-units/${unitId}/operators`,
    signal
  )
}

// ===========================================================================
// Bootstrap — lightweight app context (no plant hierarchy / assets)
// ===========================================================================

export interface BootstrapResponse {
  serverTime: number
  userId: number
  operationalUnits: Array<Omit<OperationalUnit, 'id' | 'parentId'> & {
    id: string | number
    parentId?: string | number | null
  }>
  accessibleUnitIds: number[]
  supervisorScopeUnitIds: number[]
  primaryUnitId?: number | null
  /** Absent from a server older than this feature; the client keeps its defaults then. */
  attachmentLimits?: {
    maxImagesPerField: number
    maxAudiosPerField: number
    maxVideosPerField: number
    maxAudioSeconds: number
    maxVideoSeconds: number
  }
  /** Backend V85. Read through `normalizeCaptureQuality`; absent keeps what the device has. */
  captureQuality?: unknown
  /**
   * Rules the device follows but does not own. Optional for the same reason as the ceilings
   * above — an older server simply says nothing and the tablet keeps what it has, which is
   * the only safe answer for a policy that cannot be re-derived locally.
   */
  mobilePolicy?: {
    imageAnnotationEnabled: boolean
    nfcStrictSerialMatch: boolean
    /** Optional: a server older than this field says nothing, and the device stays strict. */
    nfcManualEntryEnabled?: boolean
  }
  /** What this user's tablet shows (backend V83). `unknown` until `normalizeTabletVisibility` read it. */
  tabletVisibility?: unknown
  /**
   * How long the tablet keeps its own copy of a round (backend roadmap §41). Absent from a server
   * older than that; the device then keeps whatever it had, or the constants it shipped with.
   * Every field is typed `unknown` because nothing here is trusted until
   * `normalizeDeviceRetention` has checked it.
   */
  deviceRetention?: {
    syncedRetentionHours?: unknown
    unsyncedPurgeEnabled?: unknown
    unsyncedRetentionHours?: unknown
    /** Backend V77. Absent from an older server, which means off. */
    maxDataAgeEnabled?: unknown
    maxDataAgeDays?: unknown
  }
  /**
   * How long a signed-in session may keep working without any answer from the server (backend
   * V28). Absent from an older server; the device then never locks for lack of contact. Typed
   * `unknown` until `normalizeOfflineSessionLimit` has read it.
   */
  offlineSession?: {
    limitEnabled?: unknown
    limitHours?: unknown
  }
  /**
   * Lookup lists every FILL-able form needs (carrier 3). Absent on older servers.
   * Unioned with round `requiredLookups` before `syncRequiredLookups` so neither path drops
   * the other's lists.
   */
  requiredFormLookups?: RequiredLookup[]
  /** Reasons an operator may give (backend V79). `unknown` until `normalizeExcuseReasons` read it. */
  excuseReasons?: unknown
}

export type MasterDataResponse = BootstrapResponse

export async function fetchBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
  return measuredRequest(() => apiClient.get<BootstrapResponse>('/api/bootstrap', signal))
}

/** Backward-compat alias — always returns slim bootstrap, never full master data. */
export async function fetchMasterData(
  _since?: number,
  signal?: AbortSignal
): Promise<BootstrapResponse> {
  return fetchBootstrap(signal)
}

// ===========================================================================
// Asset lookup  (NFC scan → asset)
// ===========================================================================

/**
 * GET /api/asset-entries/nfc/:tagId
 *
 * Given an NFC tag serial number, return the registered AssetEntry plus
 * its AssetClass (so the app can build the form immediately).
 * Returns null if the tag is not registered on the server.
 */
export interface AssetLookupResponse {
  entry: AssetEntry
  assetClass: AssetClass
}

export async function fetchAssetByNfcTag(
  nfcTagId: string,
  signal?: AbortSignal
): Promise<AssetLookupResponse | null> {
  try {
    return await apiClient.get<AssetLookupResponse>(
      `/api/asset-entries/nfc/${encodeURIComponent(nfcTagId)}`,
      signal
    )
  } catch (err) {
    // "Not registered" is a legitimate answer and returns null. Anything else —
    // offline, 401/403, a server fault — is a real failure the caller has to be
    // able to tell apart, so it propagates instead of masquerading as "no asset".
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

/**
 * POST /api/asset-entries/:id/nfc-serial
 *
 * Binds a scanned physical chip (the hardware UID) to an asset. Admin-only on the server —
 * the read permission above deliberately does not unlock this. An empty string clears the
 * binding. Errors propagate so the caller can show why (e.g. the chip is on another asset).
 */
export async function saveAssetNfcSerial(
  assetId: string | number,
  nfcSerial: string,
  signal?: AbortSignal
): Promise<AssetEntry> {
  return apiClient.post<AssetEntry>(
    `/api/asset-entries/${assetId}/nfc-serial`,
    { nfcSerial },
    signal
  )
}


// ===========================================================================
// Attachments (photo / voice note)
// ===========================================================================

export interface AttachmentDto {
  id: string
  logSheetId?: number | null
  formSubmissionId?: number | null
  assetId?: number | null
  fieldKey: string
  kind: 'IMAGE' | 'AUDIO' | 'VIDEO'
  mimeType: string
  sizeBytes: number
  sha256?: string
  width?: number
  height?: number
  durationMs?: number
  uploadedAt: number
  createdByUserId?: number
}

/**
 * Uploads one attachment.
 *
 * Deliberately its own request rather than part of `POST /api/log-sheets/batch`: a submission
 * has to stay small and atomic, so a dropped connection costs one photo instead of a whole
 * shift's readings. The `id` is minted on the device, which makes a retry idempotent — the
 * server returns the existing row rather than storing the file twice.
 *
 * Owner is XOR: `logSheetServerId` **or** `formSubmissionId` (carrier 3), never both.
 */
export async function uploadAttachment(params: {
  id: string
  logSheetServerId?: string | number
  roundKey?: string
  formSubmissionId?: string | number
  /** Omitted for media answering the round's own question — see `LocalAttachment.assetId`. */
  assetId?: string | number
  fieldKey: string
  lineRowId?: string
  lineColumnKey?: string
  blob: Blob
  width?: number
  height?: number
  durationMs?: number
  signal?: AbortSignal
}): Promise<AttachmentDto> {
  const form = new FormData()
  form.append('id', params.id)
  if (params.formSubmissionId != null) {
    form.append('formSubmissionId', String(params.formSubmissionId))
  } else if (params.logSheetServerId != null) {
    form.append('logSheetId', String(roundNumber(params.logSheetServerId)))
    if (params.roundKey) form.append('roundKey', params.roundKey)
  } else {
    throw new Error('uploadAttachment requires logSheetServerId or formSubmissionId')
  }
  // Left out entirely rather than sent as "undefined": the server reads an absent assetId as
  // "this belongs to the round's own form", and a literal string would fail to parse as a Long.
  if (params.assetId != null) form.append('assetId', String(params.assetId))
  form.append('fieldKey', params.fieldKey)
  if (params.lineRowId) form.append('lineRowId', params.lineRowId)
  if (params.lineColumnKey) form.append('lineColumnKey', params.lineColumnKey)
  if (params.width != null) form.append('width', String(params.width))
  if (params.height != null) form.append('height', String(params.height))
  if (params.durationMs != null) form.append('durationMs', String(Math.round(params.durationMs)))
  form.append('file', params.blob, params.id)

  return apiClient.multipart<AttachmentDto>('/api/attachments', form, params.signal)
}

/** Fetches the bytes — only when the device no longer holds its own copy. */
export async function downloadAttachment(id: string, signal?: AbortSignal): Promise<Blob> {
  return apiClient.fetchBlob(`/api/attachments/${id}`, signal)
}

export async function deleteRemoteAttachment(
  id: string, signal?: AbortSignal, form?: { submissionId: string; fieldKey: string; expectedUpdatedAt?: number }
): Promise<void> {
  const path = form
    ? `/api/attachments/forms/${encodeURIComponent(form.submissionId)}/${encodeURIComponent(id)}?fieldKey=${encodeURIComponent(form.fieldKey)}`
    : `/api/attachments/${encodeURIComponent(id)}`
  const version = form?.expectedUpdatedAt
  await apiClient.delete<void>(version == null ? path : `${path}&expectedUpdatedAt=${version}`, signal)
}

// ===========================================================================
// Log sheets — submitted log sheet push
// ===========================================================================

export interface LogSheetSubmitResult {
  localId: string
  serverId?: number | string
  error?: string | null
  outcome?: 'SUBMITTED' | 'SUPERSEDED' | 'EXPIRED' | 'CANCELLED' | 'DUPLICATE' | 'RETRY_LATER' | 'ERROR'
  /**
   * Backend V25: `true` when the server refused to apply this round but kept it as a void
   * submission for review. `false` (backend V26, issue B-04 §2) when it would normally have kept
   * it and declined — this operator already has five different refusals on the round — which
   * matters because `SUPERSEDED`/`CANCELLED` otherwise imply kept. Absent from an older server,
   * and on every other outcome.
   */
  kept?: boolean | null
}

export interface ApiLogSheetEntry {
  assetId: number
  assetName: string
  subFunctionCode: string
  subFunctionTag: string
  nfcTagId?: string
  /** Echoed back unchanged; server-authoritative and ignored on submit. */
  nfcSerial?: string
  classId: number
  formData: Record<string, unknown>
  createdAt?: number
  updatedAt?: number
  /** True when this entry was filled without an NFC scan (manual / fault-report fallback). */
  manualEntry?: boolean
  /**
   * Which channel captured this reading: `PWA_NFC`, `PWA_QR` or `PWA_MANUAL`.
   *
   * Sent beside `manualEntry` rather than instead of it. A server that predates this field reads
   * the boolean and behaves exactly as before; a current one prefers this, because a boolean
   * cannot tell a QR scan from a tag scan and the two carry different evidence.
   */
  entrySource?: string
}

/** Payload shape expected by POST /api/log-sheets/batch */
export interface LogSheetBatchItem {
  roundKey?: string
  id?: number | string
  serverId?: number | string
  localId: string
  templateId?: number | string
  templateName?: string
  scopeSummary?: string
  operatorName?: string
  status?: string
  syncStatus?: string
  entries?: ApiLogSheetEntry[]
  submittedAt?: number
  createdAt?: number
  updatedAt?: number
  syncedAt?: number | null
  syncError?: string | null
  operationalUnitId?: number | string
  completedAt?: number
  evidenceOnly?: boolean
  /** Sent again because the server was restored: what it still holds is `DUPLICATE`, never a conflict. */
  redelivery?: boolean
  clientActionId?: string
  /** Backend V28: the clock correction that went into `completedAt`. Evidence only. */
  clientClockOffsetMs?: number
  /** Backend V81: how far the tablet was behind its last contact with the server. Evidence only. */
  clientClockBehindMs?: number
  /**
   * Answers to the round's own questions.
   *
   * Omitted entirely when this round asks none, and the server reads an absent key as "this
   * client did not carry them" rather than "clear them" — which is what lets an older build
   * keep submitting without wiping what the web panel stored.
   */
  sheetFormData?: Record<string, unknown>
  /** «پایان ناتمام با دلیل» (backend V79): why work is left. Absent on a normal completion. */
  excuse?: { reasonCode: string; comment?: string }
}

/**
 * POST /api/log-sheets/batch
 *
 * Send one or more submitted LogSheets to the server.
 */
export async function submitLogSheetsBatch(
  logSheets: LogSheetBatchItem[],
  signal?: AbortSignal
): Promise<LogSheetSubmitResult[]> {
  return apiClient.post<LogSheetSubmitResult[]>(
    '/api/log-sheets/batch?itemRetry=true',
    { logSheets },
    signal
  )
}

// ===========================================================================
// Progress — partial values from a round still being walked
// ===========================================================================

/**
 * What the server did with one sheet's partial values.
 *
 * **Its own vocabulary, deliberately not `LogSheetSubmitResult`'s.** A submit result says whether
 * a round was delivered; this says whether a report about an *unfinished* round was accepted, and
 * the device has to act on the two differently. A refused progress push changes nothing about the
 * operator's work and must never touch the row's `status` or `syncStatus` — those belong to the
 * submit path. Sharing one type is how a "the server said no" branch ends up marking real,
 * undelivered work as failed.
 *
 * There is no `DUPLICATE`. Progress carries no `clientActionId` and is meant to be re-sent.
 */
export interface LogSheetProgressResult {
  localId: string
  serverId?: number | string
  error?: string | null
  outcome?:
    | 'SAVED'
    | 'NO_CHANGE'
    | 'SUPERSEDED'
    | 'CANCELLED'
    | 'EXPIRED'
    | 'VALIDATION_ERROR'
    /** A passing fault on the server: it judged nothing, so the same push goes out again. */
    | 'RETRY_LATER'
    | 'ERROR'
  /** Server time the progress was stamped, on an accepted push only — or, with `kept`, kept. */
  savedAt?: number | null
  /**
   * Backend V25: on an `EXPIRED` answer, `true` when the readings were kept for the supervisor
   * (not applied to the round). Absent from an older server.
   */
  kept?: boolean | null
}

/**
 * Payload shape expected by POST /api/log-sheets/progress.
 *
 * **`entries` carries only what changed since the last accepted push**, not the whole sheet —
 * the opposite of a submit, which resends every asset so the delivered round is self-contained.
 * A progress push runs on a timer, so making it proportional to the work actually done rather
 * than to the size of the sheet is what keeps the cost proportional to the plant instead of to
 * the clock.
 */
export interface LogSheetProgressItem {
  roundKey?: string
  serverId: number | string
  localId: string
  operatorName?: string
  entries: ApiLogSheetEntry[]
  /**
   * The round's own answers as they stand on the device — whole, not a delta.
   *
   * One small map per sheet rather than one per asset, so sending it entire costs nothing and
   * removes the question of how a cleared answer would be expressed in a delta. The server
   * keeps what a correction replaces here exactly as it does for the web panel, but does not
   * apply the required check: a round being walked is partial by definition.
   */
  sheetFormData?: Record<string, unknown>
}

/**
 * POST /api/log-sheets/progress
 *
 * Report how far one or more rounds have got, without completing any of them.
 */
/**
 * Backend V25: how many rounds this tablet holds whose readings the server has received in no
 * form, and the oldest. Shown on the panel's «نشست‌های اپ موبایل»; changes nothing else.
 */
export interface SyncBacklogReport {
  inventory?: { rounds: number; archives: number; forms: number; nfc: number; files: number; editors: number }
  undeliveredCount: number
  oldestUndeliveredAt: number | null
  /** This build (backend V52). An older server ignores it. */
  appVersion?: string
}

export async function reportSyncBacklog(
  report: SyncBacklogReport,
  signal?: AbortSignal
): Promise<void> {
  await apiClient.post<unknown>('/api/sync/backlog', report, signal)
}

/** One piece of undelivered work this device removed under the age ceiling (backend V77). */
export interface DataPurgeItem {
  /** Minted here, so a report sent twice is stored once. */
  clientId: string
  kind: 'ROUND' | 'ARCHIVE' | 'FORM' | 'FILE' | 'NFC_FAULT' | 'EDITOR'
  logSheetId?: number
  formSubmissionId?: number
  title?: string
  /** Undelivered photographs, sounds and videos that went with it. */
  fileCount: number
  ownerUserId?: number
  lastActivityAt?: number
  purgedAt: number
}

/** At most 100 items a request. */
export async function reportDataPurges(
  report: { items: DataPurgeItem[]; appVersion?: string },
  signal?: AbortSignal
): Promise<void> {
  await apiClient.post<unknown>('/api/sync/purges', report, signal)
}

export async function pushLogSheetProgressBatch(
  logSheets: LogSheetProgressItem[],
  signal?: AbortSignal
): Promise<LogSheetProgressResult[]> {
  return apiClient.post<LogSheetProgressResult[]>(
    '/api/log-sheets/progress',
    { logSheets },
    signal
  )
}

// ===========================================================================
// Round excuses — «نتوانستم انجام دهم» (backend V79)
// ===========================================================================

export interface RoundExcuseItem {
  roundKey?: string
  logSheetId: number
  reasonCode: string
  comment?: string
  /** When it was said, on the server's clock. */
  deviceAt: number
  clientActionId: string
}

export interface RoundExcuseResult {
  clientActionId: string
  logSheetId?: number | null
  outcome: 'RECORDED' | 'DUPLICATE' | 'REFUSED' | 'RETRY_LATER' | 'ERROR'
  error?: string | null
}

export async function submitRoundExcuses(
  items: RoundExcuseItem[],
  signal?: AbortSignal
): Promise<RoundExcuseResult[]> {
  return apiClient.post<RoundExcuseResult[]>('/api/log-sheets/excuses', { items }, signal)
}

// ===========================================================================
// NFC fault reports — "NFC scan failed" reports push
// ===========================================================================

export interface NfcFaultReportSubmitResult {
  localId: string
  serverId?: number | string
  error?: string | null
  outcome?: 'CREATED' | 'DUPLICATE' | 'ERROR'
}

/** Payload shape expected by POST /api/nfc-fault-reports/batch */
export interface NfcFaultReportBatchItem {
  roundKey?: string
  logSheetId: number
  assetId: number
  reason?: string
  createdAt?: number
  clientActionId?: string
  localId: string
}

/**
 * POST /api/nfc-fault-reports/batch
 *
 * Send one or more locally-filed NFC fault reports to the server.
 */
export async function submitNfcFaultReportsBatch(
  reports: NfcFaultReportBatchItem[],
  signal?: AbortSignal
): Promise<NfcFaultReportSubmitResult[]> {
  return apiClient.post<NfcFaultReportSubmitResult[]>(
    '/api/nfc-fault-reports/batch',
    { reports },
    signal
  )
}

// ===========================================================================
// Ad-hoc field forms (carrier 3) — never touches log_sheets
// ===========================================================================

export interface FormDefinitionDto {
  /** Backend V74, additive: whether a filing needs a supervisor's approval. */
  approvalPolicy?: string
  /** Backend V74, additive: the text field holding the lookup number. */
  verificationNumberField?: string | null
  /** `false`: filed from the panel only (backend V76). Absent from an older server: `true`. */
  tabletFiling?: boolean | null
  /** `true`: a lookup form, started and finally submitted only while the server can be reached (V76). */
  onlineOnly?: boolean | null
  schemaVersionId?: number | string
  id: number | string
  code: string
  title: string
  description?: string | null
  active: boolean
  subjectUnitIds: Array<number | string>
  fields: Array<{
    id?: number | string
    classId?: number | string | null
    key: string
    label: string
    dataType: string
    unit?: string | null
    required?: boolean
    validation?: FieldDefinition['validation']
    order?: number | null
    version?: number | null
  }>
  requiredLookups?: RequiredLookup[]
  /** The form's reference documents (backend V60); bytes at `GET /api/forms/{id}/documents/{documentId}`. */
  referenceDocuments?: ReferenceDocumentDto[] | null
  /** Field references and read-only instructions. Absent when the form has no instruction. */
  layout?: Array<{ type?: string | null; key?: string | null; id?: number | string | null; body?: string | null }> | null
  /** The units its fields of type `unit` may name (backend V92). */
  units?: Array<{ id: number | string; code?: string | null; name?: string | null }> | null
  /** True when the form needs `layout-v1`, `conditional-v1` or `unit-field-v1`, all of which this app sends in `X-Client-Features`. */
  upgradeRequired?: boolean | null
}

export interface FormSubmissionDto {
  id: number | string
  formDefinitionId: number | string
  status: string
  reporterUnitId: number | string
  subjectUnitId: number | string
  formData?: Record<string, unknown>
  fieldDefinitionsSnapshot?: FormDefinitionDto['fields']
  layoutSnapshot?: FormDefinitionDto['layout']
  reportedByUserId?: number | string
  reportedByName?: string
  lastSavedByName?: string | null
  source?: string
  localId?: string
  createdAt?: number
  updatedAt?: number
  submittedAt?: number
  syncedAt?: number
  deviceTimeAt?: number
  /** Backend V74, additive: the policy frozen at final submit; absent on a draft. */
  approvalPolicy?: 'NONE' | 'OPTIONAL' | 'REQUIRED'
  /** Backend V74, additive: the filing's lookup number, when its form has one. */
  verificationNumber?: string
  verificationValidFrom?: number
  verificationValidUntil?: number
  /** Backend V92, additive: what became of the needs the filing raised; absent when it raised none. */
  needs?: unknown
}

export interface FormDraftRequest {
  expectedUpdatedAt?: number
  legacyFields?: FormDefinitionDto['fields']
  schemaVersionId?: number | string
  submissionId?: number | string | null
  formDefinitionId: number | string
  reporterUnitId: number | string
  subjectUnitId: number | string
  localId: string
  clientActionId?: string
  /** Earlier saves of this device that were never answered (backend V79, additive). */
  unansweredActionIds?: string[]
  formData?: Record<string, unknown>
  deviceTimeAt?: number
}

/** Which version of a draft this device believes it is dropping. */
export interface FormDraftVersion {
  expectedUpdatedAt?: number
  draftClientActionId?: string
  unansweredActionIds?: string[]
}

export interface FormSubmitRequest {
  expectedUpdatedAt?: number
  legacyFields?: FormDefinitionDto['fields']
  requireUploadedMedia?: boolean
  schemaVersionId?: number | string
  submissionId?: number | string | null
  formDefinitionId: number | string
  reporterUnitId: number | string
  subjectUnitId: number | string
  localId: string
  clientActionId: string
  formData?: Record<string, unknown>
  deviceTimeAt?: number
  /** As on a round: the clock's correction, and how far it was behind (backend V81). */
  clientClockOffsetMs?: number
  clientClockBehindMs?: number
}

export type FormSubmitOutcome =
  | 'OK'
  | 'DUPLICATE'
  | 'VALIDATION_ERROR'
  | 'DENIED'
  | 'IMMUTABLE'
  | string

export interface FormSubmitResult {
  updatedAt?: number
  submissionId?: number | string | null
  localId?: string | null
  outcome: FormSubmitOutcome
  status?: string | null
  message?: string | null
}

/** GET /api/forms — fillable forms for the signed-in user. */
export async function fetchFillableForms(signal?: AbortSignal): Promise<FormDefinitionDto[]> {
  return apiClient.get<FormDefinitionDto[]>('/api/forms', signal)
}

/** GET /api/forms/{id} */
export async function fetchFillableForm(
  id: string | number,
  signal?: AbortSignal
): Promise<FormDefinitionDto> {
  return apiClient.get<FormDefinitionDto>(`/api/forms/${id}`, signal)
}

/** POST /api/forms/drafts/discard — author-only. Same authority as saving a draft. */
export async function discardFormDraft(
  submissionId: string,
  signal?: AbortSignal,
  version?: FormDraftVersion
): Promise<FormSubmitResult> {
  return apiClient.post<FormSubmitResult>(
    '/api/forms/drafts/discard',
    { submissionId: Number(submissionId), ...version },
    signal
  )
}

/**
 * The same discard, addressed by the tablet's key. Used when a save may have landed
 * and its answer never came back, so this device still has no server id.
 */
export async function discardFormDraftByLocalId(
  localId: string,
  signal?: AbortSignal,
  version?: FormDraftVersion
): Promise<FormSubmitResult> {
  return apiClient.post<FormSubmitResult>(
    '/api/forms/drafts/discard',
    { localId, ...version },
    signal
  )
}

/** POST /api/forms/drafts — partial upsert; required fields do not block. */
export async function upsertFormDraft(
  body: FormDraftRequest,
  signal?: AbortSignal
): Promise<FormSubmitResult> {
  return apiClient.post<FormSubmitResult>('/api/forms/drafts', body, signal)
}

/** POST /api/forms/submit — immutable final; clientActionId required. */
export async function submitFormFinal(
  body: FormSubmitRequest,
  signal?: AbortSignal
): Promise<FormSubmitResult> {
  return apiClient.post<FormSubmitResult>('/api/forms/submit', body, signal)
}

/** One filing by the server's id and the tablet's key. */
export interface FormFilingRef {
  id: number | string
  localId?: string | null
}

export interface FormHistoryPage {
  ownerId: number
  next: number
  through: number
  hasMore: boolean
  items: FormSubmissionDto[]
  /** Filings deleted on the server (backend V85). Absent from an older server. */
  removed?: FormFilingRef[]
  /** Which database the positions belong to; another one after a restored backup. */
  generation?: string
}

export async function fetchFormHistoryPage(
  cursor: { after: number; since: number; through?: number; generation?: string }, signal?: AbortSignal
): Promise<FormHistoryPage> {
  // Always sent, empty when unknown: it also tells the server this build can start the feed again.
  const params = new URLSearchParams({
    after: String(cursor.after), since: String(cursor.since), generation: cursor.generation ?? ''
  })
  if (cursor.through != null) params.set('through', String(cursor.through))
  return apiClient.get<FormHistoryPage>(`/api/form-submissions/changes?${params}`, signal)
}

/** Which of these own filings the server still has; at most 100 ids. */
export async function fetchHeldForms(ids: string[], signal?: AbortSignal): Promise<FormFilingRef[]> {
  return apiClient.get<FormFilingRef[]>(`/api/form-submissions/held?ids=${ids.map(encodeURIComponent).join(',')}`, signal)
}

/** GET /api/form-submissions/{id} */
export async function fetchFormSubmission(
  id: string | number,
  signal?: AbortSignal
): Promise<FormSubmissionDto> {
  return apiClient.get<FormSubmissionDto>(`/api/form-submissions/${id}`, signal)
}
