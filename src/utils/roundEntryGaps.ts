import type { AssetEntry, LogSheetEntryData } from '@/types'
import { toIdString } from '@/utils/ids'

/**
 * A round's entries, with what an older bundle left out taken from the asset as it is now.
 *
 * Only gaps are filled. The class above all: the round was issued with its fields, instructions and
 * documents keyed by the class the asset had **then**. The shared asset row holds whichever bundle came
 * last, so an asset moved to another class used to change the form of a round already being walked
 * (issue S-51).
 */
export function fillGapsFromAssets(
  entries: LogSheetEntryData[],
  assets: ReadonlyArray<Pick<AssetEntry, 'id' | 'classId' | 'nfcTagId' | 'nfcSerial'>>
): { entries: LogSheetEntryData[]; nfcBackfilled: boolean } {
  const byId = new Map(assets.map(asset => [asset.id, asset]))
  let nfcBackfilled = false
  const filled = entries.map(entry => {
    const asset = byId.get(entry.assetId)
    const nfcTagId = (entry.nfcTagId || asset?.nfcTagId)?.trim() || undefined
    if (!entry.nfcTagId?.trim() && nfcTagId) nfcBackfilled = true
    // Same backfill for the chip serial: a bundle taken before the serial was
    // recorded would otherwise leave strict scan mode with nothing to verify.
    const nfcSerial = (entry.nfcSerial || asset?.nfcSerial)?.trim() || undefined
    if (!entry.nfcSerial?.trim() && nfcSerial) nfcBackfilled = true
    return { ...entry, classId: toIdString(entry.classId) || toIdString(asset?.classId), nfcTagId, nfcSerial }
  })
  return { entries: filled, nfcBackfilled }
}
