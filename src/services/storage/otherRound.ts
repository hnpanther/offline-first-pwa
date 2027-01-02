import { db } from '@/services/storage/db'
import { toIdString } from '@/utils/ids'

/**
 * A server put back from a backup can give an id it has given before to a different round (backend V92,
 * issue S-61). Whatever this device holds of the earlier round then steps aside: it takes an id of its
 * own (`500~1f0c2a9b`), so the two are never merged, and its work is still offered to the server under
 * its own key, which the server answers with «not found» instead of storing it on the later round.
 * Nothing is deleted. A row whose key is unknown, from before V92, is taken for the same round.
 */
export async function setAsideAnotherRound(server: { id: number | string; roundKey?: string | null }): Promise<void> {
  const key = server.roundKey
  if (!key) return
  const serverId = toIdString(server.id)
  const isOther = (held?: string) => held != null && held !== key
  const asideId = (held: string) => `${serverId}~${held.slice(0, 8)}`

  await db.transaction('rw', [db.logSheets, db.logSheetUserArchives, db.attachments, db.nfcFaultReports], async () => {
    const rows = await db.logSheets.where('serverId').equals(serverId).toArray()
    const archives = await db.logSheetUserArchives.where('serverId').equals(serverId).toArray()
    const other = [...rows.map(row => row.roundKey), ...archives.map(row => row.sheet.roundKey)].find(isOther)
    if (!other) return

    for (const row of rows) {
      if (isOther(row.roundKey)) await db.logSheets.update(row.id, { serverId: asideId(row.roundKey!) })
    }
    for (const row of archives) {
      if (!isOther(row.sheet.roundKey)) continue
      const aside = asideId(row.sheet.roundKey!)
      await db.logSheetUserArchives.put({
        ...row, id: `${aside}:${row.userId}`, serverId: aside, sheet: { ...row.sheet, serverId: aside }
      })
      await db.logSheetUserArchives.delete(row.id)
    }
    // Files and fault reports name the round by this id too.
    const present = new Set(rows.filter(row => !isOther(row.roundKey)).map(row => row.localId))
    await db.attachments.where('logSheetServerId').equals(serverId)
      .filter(file => !present.has(file.logSheetLocalId ?? ''))
      .modify({ logSheetServerId: asideId(other) })
    if (present.size === 0) {
      await db.nfcFaultReports.where('logSheetServerId').equals(serverId).modify({ logSheetServerId: asideId(other) })
    }
  })
}
