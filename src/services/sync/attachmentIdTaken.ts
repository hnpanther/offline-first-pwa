/**
 * An upload whose id the server already holds for somebody else's file (backend B-10, issue P-06).
 *
 * The id is minted on this device and written into the round's answers before the bytes go up —
 * and the answers reach the server first, where anyone who may read the round can read them. A
 * colleague could therefore upload their own file under the id first. The server used to answer
 * the owner's upload `403`, which the queue retries for ever (a 403 on a shared tablet usually
 * means the wrong person is signed in), so the photograph never landed.
 *
 * It now answers `409 ATTACHMENT_ID_TAKEN`, and the device's answer is to give the file a fresh id
 * and point the round's answer at it — once. A second collision is parked with its reason, and so
 * is a first one on a round that can no longer carry a new reference to the server (delivered, or
 * refused and kept): re-minting there would upload a file nothing on the server names.
 */

import { v4 as uuidv4 } from 'uuid'
import { ApiError } from '@/services/api/client'
import { db } from '@/services/storage/db'
import { nextEditMarker } from '@/services/sync/undelivered'
import { replaceAttachmentReference, type AttachmentCellLocator } from '@/utils/attachmentReference'
import { isArchivedSessionSnapshot } from '@/utils/logSheetStatus'
import { toIdString } from '@/utils/ids'
import type { LocalAttachment, LocalFormSubmission, LogSheet, LogSheetEntryData } from '@/types'

/** The stable code the server sends; never reworded. */
export const ATTACHMENT_ID_TAKEN = 'ATTACHMENT_ID_TAKEN'

/** Shown on a parked row — the bytes stay on this device, with the manual retry. */
export const ATTACHMENT_ID_TAKEN_MESSAGE =
  'شناسه‌ی این فایل روی سرور پیش‌تر برای فایل دیگری ثبت شده است و این راند دیگر نمی‌تواند شناسه‌ی تازه را به سرور برساند. فایل روی همین دستگاه نگه داشته شده است.'

/**
 * Shown on a parked row whose answer no longer names the file: the operator removed or replaced
 * it, or the answer changed shape. Re-minting would upload a file nothing names (issue R-25).
 */
export const ATTACHMENT_REFERENCE_NOT_FOUND_MESSAGE =
  'شناسه‌ی این فایل روی سرور پیش‌تر برای فایل دیگری ثبت شده است و پاسخی که این فایل به آن تعلق دارد دیگر آن را نام نمی‌برد. فایل روی همین دستگاه نگه داشته شده است.'

/** What answering a taken id did: a fresh row to upload, or the reason the file is parked. */
export type RemintOutcome =
  | { kind: 'reminted'; attachment: LocalAttachment }
  | { kind: 'parked'; reason: string }

export function isAttachmentIdTaken(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.code === ATTACHMENT_ID_TAKEN
}

/**
 * Whether this round can still carry a changed reference to the server: a draft (its next progress
 * push, or late-progress push, carries the answer), or a completion not yet sent (its submit
 * carries it). A delivered or refused round cannot — the server's copy of its answers is final.
 */
export function canStillCarryNewReference(
  sheet: Pick<LogSheet, 'localId' | 'status' | 'syncStatus'> | undefined
): boolean {
  if (!sheet || isArchivedSessionSnapshot(sheet)) return false
  if (sheet.status === 'draft') return true
  return sheet.syncStatus !== 'synced' && sheet.syncStatus !== 'failed'
}

/**
 * A form can still point its answers at a new file id while the server copy is a draft
 * (or not yet accepted). A submitted, approved or voided filing cannot — re-minting there
 * would orphan the drawing the operator already signed, which is how a retry marked a
 * signature lost.
 */
export function formCanStillCarryAttachmentReference(
  form: Pick<LocalFormSubmission, 'serverStatus' | 'syncStatus'> | undefined
): boolean {
  if (!form) return false
  if (form.serverStatus === 'SUBMITTED' || form.serverStatus === 'APPROVED' || form.serverStatus === 'VOIDED') {
    return false
  }
  if (form.syncStatus === 'synced') return false
  return true
}


function locatorOf(attachment: LocalAttachment): AttachmentCellLocator {
  return { lineRowId: attachment.lineRowId, lineColumnKey: attachment.lineColumnKey }
}

/** The new row: the same bytes and owner under a fresh id, queued again. */
function remintedCopy(attachment: LocalAttachment, newId: string): LocalAttachment {
  return {
    ...attachment,
    id: newId,
    idRemintedFrom: attachment.id,
    syncStatus: 'pending',
    syncError: undefined,
    permanentFailure: undefined,
    failedStatus: undefined,
    failedUploads: undefined
  }
}

/**
 * The round's rows with this file's reference pointed at `newId`, marked as this device's edit so
 * the next progress push carries it and later merges keep it. `null` when no answer names the file.
 */
function roundWithReferenceRewritten(
  sheet: LogSheet,
  attachment: LocalAttachment,
  newId: string,
  now: number
): Partial<LogSheet> | null {
  const marker = nextEditMarker(sheet, now)
  if (attachment.assetId == null) {
    const result = replaceAttachmentReference(
      sheet.sheetFormData?.[attachment.fieldKey], attachment.id, newId, locatorOf(attachment))
    if (!result.replaced) return null
    return {
      sheetFormData: { ...sheet.sheetFormData, [attachment.fieldKey]: result.value },
      sheetFormLocallyEditedAt: marker
    }
  }
  const assetId = toIdString(attachment.assetId)
  let replaced = false
  const entries = (sheet.entries ?? []).map((entry: LogSheetEntryData) => {
    if (toIdString(entry.assetId) !== assetId) return entry
    const result = replaceAttachmentReference(
      entry.formData?.[attachment.fieldKey], attachment.id, newId, locatorOf(attachment))
    if (!result.replaced) return entry
    replaced = true
    return { ...entry, formData: { ...entry.formData, [attachment.fieldKey]: result.value }, locallyEditedAt: marker }
  })
  return replaced ? { entries } : null
}

/** The filing's answers with this file's reference pointed at `newId`, or `null` when none names it. */
function formWithReferenceRewritten(
  form: LocalFormSubmission,
  attachment: LocalAttachment,
  newId: string,
  now: number
): Partial<LocalFormSubmission> | null {
  const result = replaceAttachmentReference(
    form.formData?.[attachment.fieldKey], attachment.id, newId, locatorOf(attachment))
  if (!result.replaced) return null
  return {
    formData: { ...(form.formData ?? {}), [attachment.fieldKey]: result.value },
    updatedAt: now,
    locallyEditedAt: now
  }
}

/**
 * Gives a file whose id was taken a fresh one, and points its owner's answer at it — in one
 * transaction that re-reads the owner, so a crash or a concurrent edit can never leave an answer
 * naming an id no row holds, and the bytes are never dropped.
 *
 * Parked instead, with the reason, when the file was re-minted once already, when its round or
 * filing can no longer carry a new reference to the server, or when no answer names the file any
 * more. The shape of the answer is kept: a signature keeps its signer, a repeating group keeps its
 * other rows and cells (issue R-25).
 */
export async function remintTakenAttachment(
  attachment: LocalAttachment,
  now = Date.now()
): Promise<RemintOutcome> {
  const cannotCarry: RemintOutcome = { kind: 'parked', reason: ATTACHMENT_ID_TAKEN_MESSAGE }
  const notNamed: RemintOutcome = { kind: 'parked', reason: ATTACHMENT_REFERENCE_NOT_FOUND_MESSAGE }
  if (attachment.idRemintedFrom != null) return cannotCarry

  if (attachment.formSubmissionLocalId) {
    return db.transaction('rw', db.attachments, db.formSubmissions, async (): Promise<RemintOutcome> => {
      const form = await db.formSubmissions.where('localId').equals(attachment.formSubmissionLocalId!).first()
      if (!form || !formCanStillCarryAttachmentReference(form)) return cannotCarry
      const newId = uuidv4()
      const patch = formWithReferenceRewritten(form, attachment, newId, now)
      if (!patch) return notNamed
      const reminted = remintedCopy(attachment, newId)
      await db.formSubmissions.update(form.id, patch)
      await db.attachments.add(reminted)
      await db.attachments.delete(attachment.id)
      return { kind: 'reminted', attachment: reminted }
    })
  }

  if (!attachment.logSheetLocalId) return cannotCarry

  return db.transaction('rw', db.attachments, db.logSheets, async (): Promise<RemintOutcome> => {
    const sheet = await db.logSheets.where('localId').equals(attachment.logSheetLocalId!).first()
    if (!sheet || !canStillCarryNewReference(sheet)) return cannotCarry
    const newId = uuidv4()
    const patch = roundWithReferenceRewritten(sheet, attachment, newId, now)
    if (!patch) return notNamed
    const reminted = remintedCopy(attachment, newId)
    await db.logSheets.update(sheet.id, patch)
    await db.attachments.add(reminted)
    await db.attachments.delete(attachment.id)
    return { kind: 'reminted', attachment: reminted }
  })
}
