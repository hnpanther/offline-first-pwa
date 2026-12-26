import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import * as storage from '@/services/storage'
import { getLogSheet, saveLogSheet, updateLogSheet } from '@/services/storage'
import { applyLogSheetBundle, ensureLocalLogSheet, mergeInboxIntoLocalSheets } from '@/services/sync/logSheetSync'
import { getOwnPendingRounds } from '@/services/sync/roundQueue'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet } from '@/types'

/**
 * Issue S-24 — a completion waiting for the server belongs to whoever completed it, and nothing
 * read from the server may change it before the server has answered it.
 */

const A = '7'
const B = '8'
const NOW = Date.now()
const HOUR = 3_600_000

const signIn = (userId: string) => db.syncMeta.put({ key: 'sessionUserId', value: Number(userId) })

function round(over: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'r1', localId: 'r1', serverId: '55', templateId: '3', templateName: 'راند روزانه', scopeSummary: '',
    operatorName: 'اپراتور الف', assigneeUserId: A, localOwnerUserId: A, status: 'submitted', syncStatus: 'pending',
    serverStatus: 'IN_PROGRESS', clientActionId: 'done-1', completedAt: NOW - HOUR, dueAt: NOW + HOUR,
    entries: [{ assetId: '1', assetName: 'پمپ', classId: '2', formData: { temp: 70 }, locallyEditedAt: NOW - HOUR }],
    createdAt: NOW - HOUR, updatedAt: NOW - HOUR, ...over
  } as unknown as LogSheet
}

function assignedTo(userId: string): LogSheetBundleDto {
  return {
    sheet: {
      id: 55, templateId: 3, templateName: 'راند روزانه', status: 'ASSIGNED', assigneeUserId: Number(userId),
      operatorName: 'اپراتور ب', dueAt: NOW + 5 * HOUR
    },
    entries: [{ assetId: 1, assetName: 'پمپ', classId: 2, formData: {} }],
    context: { assetClasses: [], assetEntries: [], fieldDefinitions: [] }
  } as unknown as LogSheetBundleDto
}

const untouched = {
  assigneeUserId: A, localOwnerUserId: A, operatorName: 'اپراتور الف', status: 'submitted', syncStatus: 'pending',
  serverStatus: 'IN_PROGRESS', clientActionId: 'done-1', dueAt: NOW + HOUR
}

beforeEach(async () => {
  vi.restoreAllMocks()
  if (!db.isOpen()) await db.open()
  await Promise.all([db.logSheets.clear(), db.logSheetUserArchives.clear(), db.syncMeta.clear(), db.attachments.clear()])
})

describe('a completion still in the queue', () => {
  it('is not changed by a colleague’s inbox, and its owner can still send it', async () => {
    await saveLogSheet(round())
    await signIn(B)
    await mergeInboxIntoLocalSheets([assignedTo(B)])

    const stored = (await getLogSheet('r1'))!
    expect(stored).toMatchObject(untouched)
    expect(stored.entries[0].formData).toEqual({ temp: 70 })
    expect(await getOwnPendingRounds(B)).toHaveLength(0)
    expect((await getOwnPendingRounds(A)).map(sheet => sheet.localId)).toEqual(['r1'])
  })

  it('is not changed by a listing that names somebody else either', async () => {
    await saveLogSheet(round())
    await signIn(B)
    const returned = await ensureLocalLogSheet(assignedTo(B).sheet, { refreshBundleOnline: false })
    expect(returned).toMatchObject(untouched)
  })

  it('that an earlier build left under two names goes out as its owner’s', async () => {
    await saveLogSheet(round({ assigneeUserId: B }))
    expect(await getOwnPendingRounds(B)).toHaveLength(0)
    expect(await getOwnPendingRounds(A)).toHaveLength(1)
  })

  it('takes the server’s version once the server has answered it', async () => {
    await saveLogSheet(round({ syncStatus: 'failed', syncError: 'x', lastSubmitOutcome: 'VALIDATION_ERROR' }))
    await signIn(A)
    await mergeInboxIntoLocalSheets([assignedTo(A)])
    expect(await getLogSheet('r1')).toMatchObject({ dueAt: NOW + 5 * HOUR, operatorName: 'اپراتور ب' })
  })
})

describe('a merge the operator overtakes', () => {
  /** Runs `act` in the gap between the merge's first read of the round and its write. */
  function during(act: () => Promise<void>): void {
    let done = false
    vi.spyOn(storage, 'getLogSheetByServerId').mockImplementation(async serverId => {
      const row = await db.logSheets.where('serverId').equals(String(serverId)).first()
      if (!done) {
        done = true
        await act()
      }
      return row
    })
  }

  it('does not empty a round finished while it was being handed over', async () => {
    await signIn(A)
    await saveLogSheet(round({ status: 'draft', completedAt: undefined, clientActionId: undefined }))
    during(() => updateLogSheet('r1', { status: 'submitted', syncStatus: 'pending', clientActionId: 'done-1', completedAt: NOW }))

    await applyLogSheetBundle(assignedTo(B))

    const stored = (await getLogSheet('r1'))!
    expect(stored).toMatchObject({ status: 'submitted', syncStatus: 'pending', clientActionId: 'done-1', assigneeUserId: A })
    expect(stored.entries[0].formData).toEqual({ temp: 70 })
  })

  it('archives the reading saved a moment before the round is cleared', async () => {
    await signIn(A)
    await saveLogSheet(round({ status: 'draft', completedAt: undefined, clientActionId: undefined }))
    const edited = round().entries.map(entry => ({ ...entry, formData: { temp: 99 }, locallyEditedAt: NOW }))
    during(() => updateLogSheet('r1', { entries: edited }))

    await applyLogSheetBundle(assignedTo(B))

    expect((await db.logSheetUserArchives.get('55:7'))?.sheet.entries[0].formData).toEqual({ temp: 99 })
    expect(await getLogSheet('r1')).toMatchObject({ status: 'draft', assigneeUserId: B })
    expect((await getLogSheet('r1'))!.entries[0].formData).toEqual({})
  })
})
