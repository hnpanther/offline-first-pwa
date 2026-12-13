import { isRevokedAssignment, isSupersededSyncError } from '@/utils/logSheetStatus'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'
import { attachmentIdsOf, isAttachmentOwnedByUser } from '@/services/storage/attachments'
import { toIdString } from '@/utils/ids'
import type { LocalAttachment, LogSheet } from '@/types'

/**
 * Whether the signed-in operator may send an attachment belonging to this log sheet.
 *
 * **Tablets are shared, and captured media is not.** The log-sheet queue has always filtered by
 * owner (`isLogSheetOutboundOwnedByUser`); the attachment queue did not, and that asymmetry was
 * a live defect. The sequence: operator 1 works offline, photographs the equipment, signs out
 * still offline — a sign-out only removes the session key, so their rows stay on the device by
 * design. Operator 2, from a different unit, signs in and comes online. The attachment pass
 * picked up *every* pending row on the device, operator 1's included, and pushed them under
 * operator 2's token. The server refused each one with **403** ("دسترسی به این لاگ شیت مجاز
 * نیست") — correctly, since operator 2 has no access to that unit's sheets.
 *
 * The refusal was then read as a permanent one, so operator 1's photographs, voice notes and
 * video were **parked for good**: when they signed back in, the queue no longer returned them.
 * Evidence of work that cannot be repeated was lost to somebody else picking up the tablet.
 *
 * Three things make this predicate the right shape:
 *
 * - **Unprovable ownership is a refusal.** No sheet row, or a sheet nobody owns, returns false.
 *   Uploading on a guess is what caused the bug; declining costs a delay until the owner signs
 *   in, and the file stays on the device meanwhile.
 * - **A synced sheet is not exempt.** `isolateSheetsNotOwnedBy` blocks another user's *unsynced*
 *   sheets on login but deliberately leaves synced ones alone — and a synced sheet whose photos
 *   are still queued is exactly the case that leaked. Ownership has to be judged here, not
 *   inferred from the sheet's sync state.
 * - **A sheet the operator has lost is excluded.** Once a sheet is revoked or superseded the
 *   server will refuse its files however long the queue retries, so a row that would loop
 *   forever is left alone instead.
 *
 * <p><b>The row's own owner decides, and the sheet only says whether the server will take it.</b>
 * `resolveLocalWorkOwner(sheet)` used to be the whole test, which is wrong the moment a
 * supervisor reassigns: the local sheet row is reused, so its owner becomes the *new* operator
 * while the media on it is still the previous one's — and the queue would then upload somebody
 * else's photographs under this operator's token. `createdByUserId` on the row is the fact;
 * the sheet is context. See `LocalAttachment.createdByUserId`.
 */
export function isAttachmentUploadableByUser(
  sheet: LogSheet | undefined,
  userId: string | null,
  attachment?: Pick<LocalAttachment, 'createdByUserId'>
): boolean {
  if (!userId || !sheet) return false

  // Checked first: a row this operator did not capture is not theirs to send, whatever the
  // sheet now says about who owns it.
  if (attachment && !isAttachmentOwnedByUser(attachment, userId)) return false

  const owner = resolveLocalWorkOwner(sheet)
  if (!owner || owner !== userId) return false

  // A round the server VOIDED for this operator — taken over, reassigned, released or cancelled
  // after they finished it — still has a home for its files: the server keeps the void, and since
  // backend V15 it accepts the photographs that void names as its evidence. Checked before the two
  // refusals below because a void is exactly what they describe, and they used to strand these
  // files here: either never sent, or sent into a 403 forever (PWA roadmap §16, backend §35).
  if (isVoidedSubmission(sheet)) return true

  // Ownership says whose work it is; these two say whether the server will still take it.
  if (isRevokedAssignment(sheet)) return false
  if (isSupersededSyncError(sheet)) return false

  return true
}

/**
 * Whether a parked attachment should be given back to the queue when its owner signs in.
 *
 * Mirrors `reviveOwnedSubmittedQueueOnLogin` for log sheets: a device-side block is not a server
 * decision, and it must not outlive the situation that caused it.
 *
 * Which parked rows qualify is decided by the **status the server actually answered with**:
 *
 * - **403** — "the session that asked may not touch this sheet". That is a statement about who
 *   was holding the tablet, not about the file, and it stops being true the moment the owner
 *   returns. Exactly the reasoning that already excludes 409 ("this field is full") from being
 *   permanent.
 * - **no recorded status** — a row parked by a build that predates this field. Every tablet in
 *   the field has some, and they are precisely the rows this defect stranded, so they are given
 *   one more chance. A file the server genuinely rejects is re-parked on the next pass at a cost
 *   of one request.
 * - **anything else** (400, 404, 422 …) — the server examined the file and refused it. Retrying
 *   identical bytes earns an identical refusal, so the row stays parked with its reason on
 *   screen and the manual retry button as the way back.
 */
export function shouldReviveParkedAttachment(failedStatus: number | undefined): boolean {
  if (failedStatus === undefined) return true
  return failedStatus === 403
}

/**
 * A submission this device made and the server answered with a void — `SUPERSEDED` (taken over,
 * reassigned, released, or completed by somebody else) or `CANCELLED`.
 *
 * Read from `lastSubmitOutcome`, the outcome as the server stated it, and never from `syncError`:
 * that is the server's own translated sentence, and matching it against this client's constants is
 * how an ownership void slipped past both `isRevokedAssignment` and `isSupersededSyncError`.
 */
export function isVoidedSubmission(
  sheet: Pick<LogSheet, 'status' | 'syncStatus' | 'lastSubmitOutcome'> | undefined
): boolean {
  if (!sheet || sheet.status !== 'submitted' || sheet.syncStatus !== 'failed') return false
  return sheet.lastSubmitOutcome === 'SUPERSEDED' || sheet.lastSubmitOutcome === 'CANCELLED'
}

/**
 * Whether this operator's **archived** copy of a round is a void that names this file — the case
 * the live-row check above cannot see.
 *
 * When the round reaches the device as completed by the person it was reassigned to, the merge
 * moves this operator's work into `logSheetUserArchives` and releases the live row
 * (`localOwnerUserId` cleared), so `resolveLocalWorkOwner(live)` is the new assignee. The void is
 * on the archive (`lastSubmitOutcome` SUPERSEDED / CANCELLED once the server answered), and its
 * photographs used to stay on the device for ever: counted as pending — «در صف ارسال» — and never
 * offered to the upload, while the panel's void review said «با سینک بعدی دستگاه اپراتور ارسال
 * می‌شود» (found on sheet 408, 2026-12-13).
 *
 * The file must be this operator's and named by the archive under the same asset (or the round's
 * own answers when it has no asset) and field — the server checks exactly that before it accepts
 * the file as the void's evidence (backend V15, `AttachmentService.voidNaming`), so a file this
 * predicate lets through is one the server can take.
 */
export function isArchivedVoidEvidence(
  archived: LogSheet | undefined,
  userId: string | null,
  attachment: Pick<LocalAttachment, 'id' | 'assetId' | 'fieldKey' | 'createdByUserId'>
): boolean {
  if (!userId || !archived || !isVoidedSubmission(archived)) return false
  if (!isAttachmentOwnedByUser(attachment, userId)) return false
  if (resolveLocalWorkOwner(archived) !== userId) return false
  const answers = attachment.assetId == null || attachment.assetId === ''
    ? archived.sheetFormData
    : archived.entries?.find(e => toIdString(e.assetId) === toIdString(attachment.assetId))?.formData
  return attachmentIdsOf(answers?.[attachment.fieldKey]).includes(attachment.id)
}
