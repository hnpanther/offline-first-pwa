import { db } from '@/services/storage/db'
import { getSettings } from '@/services/storage'
import { attachmentIdsOf } from '@/services/storage/attachments'
import {
  getAllFormSubmissions
} from '@/services/storage/formSubmissions'
import { resolveRetentionWindows, type RetentionWindows } from '@/services/sync/deviceRetention'
import { holdsUndeliveredFile } from '@/services/sync/undelivered'
import {
  isCompletedFormServerStatus,
  type LocalFormSubmission
} from '@/types'

function syncedRetentionAnchor(row: LocalFormSubmission): number {
  return row.syncedAt ?? row.submittedAt ?? row.updatedAt ?? row.createdAt
}

/**
 * Whether one local form submission may be deleted under the given windows.
 *
 * Only an acknowledged final ages out. A failed final has no receipt under any policy.
 */
export function isEligibleForFormLocalPurge(
  row: LocalFormSubmission,
  now: number,
  windows: RetentionWindows
): boolean {
  // Open draft — never, whatever the settings.
  if (row.status === 'draft' || row.syncConflict || row.pendingDiscard) return false

  // Final still waiting to sync — never.
  if (row.syncStatus === 'pending' || row.syncStatus === 'syncing') return false

  if (row.syncStatus === 'synced') {
    // APPROVED is delivered the same way SUBMITTED is; VOIDED that already synced
    // follows the synced window too (server holds the record).
    if (
      row.serverStatus == null ||
      !isCompletedFormServerStatus(row.serverStatus) &&
      row.serverStatus !== 'VOIDED'
    ) {
      // Unknown / DRAFT-on-a-synced-row: keep until we understand it.
      return false
    }
    return now - syncedRetentionAnchor(row) > windows.syncedMs
  }

  // Failed finals have no durable delivery receipt.
  return false
}

/** Purge local form submissions the device no longer needs. Same windows as rounds. */
export async function cleanupLocalFormSubmissions(now = Date.now()): Promise<number> {
  const all = await getAllFormSubmissions()
  const survivors = await purgeLocalFormSubmissions(all, now)
  return all.length - survivors.length
}

export async function purgeLocalFormSubmissions(
  rows: LocalFormSubmission[],
  now = Date.now()
): Promise<LocalFormSubmission[]> {
  let windows: RetentionWindows
  try {
    windows = resolveRetentionWindows((await getSettings()).deviceRetention)
  } catch {
    return rows
  }

  const survivors: LocalFormSubmission[] = []
  for (const row of rows) {
    if (!isEligibleForFormLocalPurge(row, now, windows)) {
      survivors.push(row)
      continue
    }
    const remaining = await db.transaction('rw', db.formSubmissions, db.attachments, db.settings, async () => {
      const current = await db.formSubmissions.where('localId').equals(row.localId).first()
      if (!current) return undefined
      const policy = resolveRetentionWindows((await getSettings()).deviceRetention)
      if (!isEligibleForFormLocalPurge(current, now, policy)) return current
      const files = db.attachments.where('formSubmissionLocalId').equals(current.localId)
      // A capture no answer of the delivered form names is never sent, so it holds nothing back: the
      // final submit removes them, and these are left from before it did (issue S-58).
      if (await files.clone().filter(file => holdsUndeliveredFile(file) &&
        (!!file.pendingDelete || attachmentIdsOf(current.formData?.[file.fieldKey]).includes(file.id))).count()) return current
      await files.delete()
      await db.formSubmissions.delete(current.id!)
      return undefined
    })
    if (remaining) survivors.push(remaining)
  }
  return survivors
}
