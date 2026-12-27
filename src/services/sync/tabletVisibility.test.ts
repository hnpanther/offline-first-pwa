import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, DEFAULT_SETTINGS } from '@/services/storage/db'
import { getSettings } from '@/services/storage'
import { pullBootstrap } from '@/services/sync/pullBootstrap'
import { useAppStore } from '@/store'
import { cardWithoutHistory, tabletVisibility } from '@/utils/tabletVisibility'
import { offersMoreHistory } from '@/utils/assetCard'
import type { AssetCard, LogSheet } from '@/types'
import type { AuthSession } from '@/types/auth'

const fetchBootstrap = vi.fn()
vi.mock('@/services/api', () => ({ fetchBootstrap: (...args: unknown[]) => fetchBootstrap(...args) }))

const payload = (userId: number, tabletVisibility?: unknown) => ({
  serverTime: 1_700_000_000_000, userId, operationalUnits: [], accessibleUnitIds: [],
  supervisorScopeUnitIds: [], primaryUnitId: null, tabletVisibility
})

const card: AssetCard = {
  alarmLevel: 'DANGER',
  criticality: 'CRITICAL',
  alarms: [{ fieldKey: 'temp', severity: 'DANGER', restricted: false }] as AssetCard['alarms'],
  recentRounds: [{ logSheetId: 1, acceptedAt: 1, values: { temp: '40' } }] as unknown as AssetCard['recentRounds'],
  recentFilings: [{ submissionId: 2 }] as unknown as AssetCard['recentFilings'],
  historyMaxRounds: 10
}

function round(localId: string, owner: string): LogSheet {
  return {
    id: localId, localId, serverId: localId, templateId: '1', templateName: 't', scopeSummary: '',
    operatorName: 'o', status: 'draft', syncStatus: 'pending', assigneeUserId: owner, localOwnerUserId: owner,
    referenceDocuments: [{ id: '9', title: 'راهنما', ownerType: 'TEMPLATE', ownerId: '1' }] as unknown as LogSheet['referenceDocuments'],
    entries: [{
      assetId: '5', classId: '1', assetName: 'P-1', formData: { temp: 71 }, locallyEditedAt: 123,
      previousReadings: { temp: '40' }, assetCard: card
    }] as unknown as LogSheet['entries'],
    createdAt: 1, updatedAt: 77
  } as LogSheet
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.settings.clear(), db.syncMeta.clear(), db.logSheets.clear(), db.logSheetUserArchives.clear()])
  fetchBootstrap.mockReset()
  useAppStore.getState().setSettings({ ...DEFAULT_SETTINGS })
})

const session = (...permissions: string[]) => ({ permissions } as unknown as AuthSession)

describe('what the tablet shows (backend V83)', () => {
  it('shows both until a server that knows the rule answers', async () => {
    fetchBootstrap.mockResolvedValue(payload(7))
    await db.logSheets.put(round('a', '7'))
    await pullBootstrap()
    expect(tabletVisibility(await getSettings(), session(), '7')).toEqual({ assetHistory: true, documents: true })
    expect((await db.logSheets.get('a'))?.entries[0].assetCard?.recentRounds).toHaveLength(1)
  })

  it('removes the stored copy of what is hidden and nothing the operator recorded', async () => {
    await db.logSheets.bulkPut([round('a', '7'), round('b', '8')])
    await db.logSheetUserArchives.put({ id: 'a:7', serverId: 'a', userId: '7', sheet: round('a', '7'), archivedAt: 1 })
    fetchBootstrap.mockResolvedValue(payload(7, { assetHistory: false, documents: false }))

    expect((await pullBootstrap()).success).toBe(true)

    const mine = (await db.logSheets.get('a'))!
    expect(mine.referenceDocuments).toEqual([])
    expect(mine.entries[0].previousReadings).toBeUndefined()
    expect(mine.entries[0].assetCard).toEqual({
      alarmLevel: 'DANGER', criticality: 'CRITICAL', alarms: card.alarms, historyMaxRounds: 0
    })
    expect(mine.entries[0]).toMatchObject({ formData: { temp: 71 }, locallyEditedAt: 123 })
    expect(mine).toMatchObject({ status: 'draft', syncStatus: 'pending', updatedAt: 77 })
    expect((await db.logSheetUserArchives.get('a:7'))?.sheet.entries[0].assetCard?.recentRounds).toBeUndefined()
    // Another operator's round on the same tablet follows that operator's own answer.
    expect(await db.logSheets.get('b')).toEqual(round('b', '8'))
  })

  it('hides one without the other', async () => {
    await db.logSheets.put(round('a', '7'))
    fetchBootstrap.mockResolvedValue(payload(7, { assetHistory: true, documents: false }))
    await pullBootstrap()
    const mine = (await db.logSheets.get('a'))!
    expect(mine.referenceDocuments).toEqual([])
    expect(mine.entries[0].assetCard).toEqual(card)
    expect(mine.entries[0].previousReadings).toEqual({ temp: '40' })
  })

  it('never applies one user\'s answer to the next on a shared tablet', async () => {
    fetchBootstrap.mockResolvedValue(payload(7, { assetHistory: true, documents: true }))
    await pullBootstrap()
    const stored = await getSettings()
    expect(tabletVisibility(stored, session(), '7')).toMatchObject({ assetHistory: true, documents: true })
    expect(tabletVisibility(stored, session(), '8')).toEqual({ assetHistory: false, documents: false })
    expect(tabletVisibility(stored, session('CAP:TABLET_DOCUMENTS'), null))
      .toEqual({ assetHistory: false, documents: true })
  })

  it('reaches the page that is open, and an unreadable answer changes nothing', async () => {
    fetchBootstrap.mockResolvedValue(payload(7, { assetHistory: false, documents: true }))
    await pullBootstrap()
    expect(tabletVisibility(useAppStore.getState().settings, session(), '7').assetHistory).toBe(false)
    fetchBootstrap.mockResolvedValue(payload(7, { assetHistory: 'yes' }))
    await pullBootstrap()
    expect(tabletVisibility(await getSettings(), session(), '7')).toMatchObject({ assetHistory: false, documents: true })
  })

  it('leaves no «سوابق بیشتر» on a card without history', () => {
    for (const source of ['ROUND', 'FORM', 'ALL'] as const) {
      expect(offersMoreHistory(cardWithoutHistory(card), source)).toBe(false)
    }
  })
})
