import { useAppStore } from '@/store'
import { serverNow } from '@/services/clock/serverClock'

export interface AuthSession {
  /** Local identity for snapshots produced during this login. */
  generation?: string
  accessToken: string
  tokenType: string
  expiresAt: number
  username: string
  fullName: string
  /**
   * Role codes, as the server reports them. Kept because the login response carries them and
   * they are useful to display — but **nothing here decides access from them**. See below.
   */
  roles: string[]
  /**
   * Every authority the user holds: endpoint permissions (`METHOD:/path`) and capabilities
   * (`CAP:…`). The server builds this from the full authority set, so capabilities arrive
   * without any change to the API.
   */
  permissions: string[]
}

export interface LoginRequest {
  username: string
  password: string
  /**
   * Device proof, present only when the server enforces device enrolment. Absent, the login is
   * byte-for-byte what it always was — which is what an older server, or one with enrolment
   * off, expects.
   */
  deviceId?: number
  nonce?: string
  signature?: string
  /** The answer to the server's picture (backend V86), present only when it gave one. */
  captchaId?: string
  captchaAnswer?: string
}

export type CaptchaAnswer = Required<Pick<LoginRequest, 'captchaId' | 'captchaAnswer'>>

/** `POST /api/auth/captcha`: whether tablets are asked for a picture, and the picture as base64 PNG. */
export interface LoginCaptcha {
  required: boolean
  captchaId?: string
  image?: string
  validSeconds?: number
}

export interface LoginResponse {
  username: string
  fullName: string
  roles: string[]
  permissions: string[]
  accessToken: string
  tokenType: string
  expiresAt: number
  /** The server's clock when it answered (backend V28). Absent from an older server. */
  serverTime?: number
}

/**
 * The server's answer to a right password of a person with a one-time code (backend V82): no session
 * yet. Durations, because this tablet's clock may be wrong.
 */
export interface SignInCodeRequired {
  code: 'OTP_REQUIRED'
  challengeId: string
  /** The masked phone number and e-mail address. */
  sentTo: string
  validSeconds: number
  resendSeconds: number
}

export type SignInAnswer = LoginResponse | SignInCodeRequired

export function isCodeRequired(answer: SignInAnswer): answer is SignInCodeRequired {
  return 'code' in answer && answer.code === 'OTP_REQUIRED'
}

/**
 * Whether the stored session may be used. `now` is the server's time (`serverNow()`), because
 * `expiresAt` is: a tablet clock running fast by more than a token's life would otherwise drop a
 * fresh session the moment the server answered — a sign-out loop (PWA roadmap §7).
 */
export function isSessionValid(
  session: AuthSession | null,
  now = serverNow(),
  serverReachable: boolean | null = useAppStore.getState().serverReachable
): boolean {
  if (!session?.accessToken) return false
  if (!navigator.onLine) return true
  // Until server is confirmed reachable, keep local session (offline / host down).
  if (serverReachable !== true) return true
  return now < session.expiresAt - 60_000
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Why there are no role checks in this file any more
 *
 * These used to be `isAdminRole(roles) = roles.includes('ADMIN') || roles.includes('HIGH_USER')`
 * and friends. That made roles un-copyable in exactly the way the server had the same problem:
 * duplicating a role copies its permissions and gives the copy a NEW CODE, so a copy of ADMIN
 * held every permission and still saw no admin menu, could not open the NFC inspector, and got
 * the restricted dashboard. The server would have accepted every one of those calls.
 *
 * Each check below uses a permission whose grant set is **identical** to the role test it
 * replaced, so nothing changes for the five system roles — and a duplicated role now behaves
 * like its original.
 *
 *   isAdminRole      ADMIN, HIGH_USER              → CAP:SCOPE_PLANT_WIDE / nfc-serial write
 *   isSupervisorRole ADMIN, HIGH_USER, SUPERVISOR  → POST:/api/log-sheets/{id}/assign
 *
 * This is UI gating only; the server remains authoritative. Hiding a control the server would
 * allow is a bug of the same family as showing one it would refuse — both mislead the operator.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Sees plant-wide data rather than only their own units. Granted to ADMIN and HIGH_USER. */
export const CAP_SCOPE_PLANT_WIDE = 'CAP:SCOPE_PLANT_WIDE'

/** Binding a physical chip to an asset — the NFC inspector. ADMIN and HIGH_USER. */
const PERM_NFC_SERIAL_WRITE = 'POST:/api/asset-entries/{id}/nfc-serial'

/** Handing work to somebody else. ADMIN, HIGH_USER, SUPERVISOR. */
const PERM_ASSIGN_WORK = 'POST:/api/log-sheets/{id}/assign'

/** Filling a sheet in the browser. ADMIN, HIGH_USER, SUPERVISOR, SENIOR_OPERATOR. */
const PERM_WEB_FILL = 'GET:/log-sheets/{id}/fill'

/** Reporting a tag that would not scan. Every field role. */
export const PERM_NFC_FAULT_REPORT = 'POST:/api/nfc-fault-reports/batch'

/**
 * Reporting how far a round has got, without completing it. Every role that may deliver one.
 *
 * Gated the same way fault reports are: queuing items the server will refuse leaves a pending
 * count that never drains. Its own permission on the server, so a site can stop the live-progress
 * traffic without stopping anybody delivering a round — which means the device has to check it
 * rather than assume it follows from `POST:/api/log-sheets/batch`.
 */
export const PERM_LOG_SHEET_PROGRESS = 'POST:/api/log-sheets/progress'

/** Saying why a round could not be done (backend V79). */
export const PERM_ROUND_EXCUSE = 'POST:/api/log-sheets/excuses'

/** List fillable ad-hoc forms (carrier 3). */
export const PERM_FORMS_LIST = 'GET:/api/forms'
/** Looking an approved filing up by its number (backend V74). */
export const PERM_FORM_VERIFY = 'POST:/api/form-verifications'
/** Recording that a looked-up filing was used (backend V74). */
export const PERM_FORM_VERIFY_USE = 'POST:/api/form-verifications/uses'

/** May open «استعلام فرم / مجوز». */
export function canVerifyForms(session: AuthSession | null): boolean {
  return hasPermission(session, PERM_FORM_VERIFY)
}

/** May record «استفاده شد» on a valid answer. */
export function canRecordFormUse(session: AuthSession | null): boolean {
  return hasPermission(session, PERM_FORM_VERIFY_USE)
}

/** Draft upsert for ad-hoc forms. */
export const PERM_FORMS_DRAFT = 'POST:/api/forms/drafts'

/** Final submit for ad-hoc forms. */
export const PERM_FORMS_SUBMIT = 'POST:/api/forms/submit'

/** Whether the signed-in user may open the forms UI at all. */
export function canFillForms(session: AuthSession | null): boolean {
  return (
    hasPermission(session, PERM_FORMS_LIST) ||
    hasPermission(session, PERM_FORMS_DRAFT) ||
    hasPermission(session, PERM_FORMS_SUBMIT)
  )
}

export function hasPermission(session: AuthSession | null, perm: string): boolean {
  return session?.permissions.includes(perm) ?? false
}

/**
 * Whether this user's view spans the whole plant rather than their own units.
 *
 * Drives the device-wide dashboard totals and the site-wide policy switch in Settings — the
 * places that used to ask `isAdminRole`.
 */
export function hasPlantWideScope(session: AuthSession | null): boolean {
  return hasPermission(session, CAP_SCOPE_PLANT_WIDE)
}

/** May open the NFC inspector and write a chip binding. */
export function canManageNfcSerial(session: AuthSession | null): boolean {
  return hasPermission(session, PERM_NFC_SERIAL_WRITE)
}

/** May assign or reassign a sheet to another operator, and see the team's open work. */
export function canAssignWork(session: AuthSession | null): boolean {
  return hasPermission(session, PERM_ASSIGN_WORK)
}

/**
 * Manual tag entry: the right to fill a sheet without standing at the equipment.
 *
 * **Permission, and nothing else.** Two earlier gates were removed on purpose. A hardcoded
 * `SUPERVISOR || SENIOR_OPERATOR` branch went first: every role holding either also holds
 * `GET:/log-sheets/{id}/fill`, and keying the rule to a role *name* meant a duplicated role
 * did not inherit it. Then the device-level `allowManualEntry` switch went too — it let anyone
 * who could reach a tablet's Settings screen hand every operator on that tablet the ability to
 * type a tag instead of scanning one, which is the entire point of the NFC step. Who may skip
 * a scan is an access-control decision, so access control is what answers it.
 *
 * Unrelated to the NFC-fault fallback, which unlocks one asset after a report is filed and is
 * gated by its own permission.
 */
export function canEnterTagManually(session: AuthSession | null): boolean {
  return hasPermission(session, PERM_WEB_FILL)
}

/**
 * Whether this operator may type a tag id **right now**, on this device.
 *
 * The site policy AND the operator's own permission — both, always. Two independent answers to
 * two different questions, and the conjunction is the whole design:
 *
 * - `canEnterTagManually` asks whether *this person* is trusted with manual entry.
 * - `policyEnabled` (server-owned, delivered by bootstrap) asks whether the *plant* allows it at
 *   all. With it off nobody types a tag, however privileged: the asset is scanned, or it is
 *   opened through an NFC fault report.
 *
 * **It restricts and never grants**, and that direction matters more than it looks. The device
 * switch this replaces did the opposite — it granted manual entry to every caller, so anyone who
 * could open the tablet's Settings screen could let a whole shift type tags instead of walking to
 * the equipment. Kept as its own function rather than a second argument on the permission check,
 * so that check keeps its meaning and its regression test.
 */
export function isManualTagEntryAllowed(
  session: AuthSession | null,
  policyEnabled: boolean
): boolean {
  return policyEnabled && canEnterTagManually(session)
}
