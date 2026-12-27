import { db } from '@/services/storage/db'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'
import { withoutHidden, type StoredTabletVisibility } from '@/utils/tabletVisibility'

/**
 * Removes from this user's stored rounds what the server no longer shows them (backend V83): an
 * asset's past readings and the documents list. Another operator's rounds on a shared tablet are
 * left alone; theirs follow their own answer. No answer, marker or timestamp changes, so a round
 * waiting to be sent goes out exactly as it was. Runs inside the caller's transaction.
 */
export async function removeHiddenTabletData(visible: StoredTabletVisibility): Promise<void> {
  if (visible.assetHistory && visible.documents) return
  await db.logSheets
    .filter(sheet => resolveLocalWorkOwner(sheet) === visible.userId || sheet.assigneeUserId === visible.userId)
    .modify((sheet, ref) => {
      const next = withoutHidden(sheet, visible)
      if (next) ref.value = next
    })
  await db.logSheetUserArchives.where('userId').equals(visible.userId).modify((archive, ref) => {
    const next = withoutHidden(archive.sheet, visible)
    if (next) ref.value = { ...archive, sheet: next }
  })
}
