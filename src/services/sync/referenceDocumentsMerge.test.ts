import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheetByServerId, saveLogSheet } from '@/services/storage'
import { applyLogSheetBundle, toBatchPayload } from '@/services/sync/logSheetSync'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import type { LogSheetBundleDto, ReferenceDocumentDto } from '@/services/api'

/**
 * The reference-document listing a bundle carries (backend V60) on its way into the stored round:
 * server-authoritative and replaced whole, except that a payload which does not carry the list at
 * all — an older server, a metadata-only refresh — says nothing and must not blank it.
 */

const SESSION_USER_ID = '7'
const SERVER_ID = '81'
const NOW = 1_700_000_000_000

function bundle(referenceDocuments?: ReferenceDocumentDto[] | null): LogSheetBundleDto {
  return {
    sheet: {
      id: Number(SERVER_ID),
      templateId: 3,
      templateName: 'راند روزانه',
      scopeSummary: 'سالن ۱',
      status: 'IN_PROGRESS',
      assigneeUserId: Number(SESSION_USER_ID),
      dueAt: NOW + 3_600_000,
      createdAt: NOW - 60_000,
      updatedAt: NOW
    },
    entries: [{
      assetId: 7,
      assetName: 'پمپ ۱',
      subFunctionCode: 'SF-1',
      subFunctionTag: 'TAG-1',
      classId: 2,
      formData: {},
      createdAt: NOW - 10_000,
      updatedAt: NOW - 5_000
    }],
    context: null,
    ...(referenceDocuments !== undefined ? { referenceDocuments } : {})
  } as LogSheetBundleDto
}

const manual: ReferenceDocumentDto = {
  id: 5, title: 'دفترچه پمپ', fileName: 'pump.pdf', sizeBytes: 1024, revision: 2, ownerType: 'ASSET_CLASS', ownerId: 2
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.logSheets.clear()
  await db.syncMeta.clear()
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(SESSION_USER_ID) })
})

describe('reference documents on a stored round', () => {
  it('are stored with a new round, refreshed by a later bundle, and cleared when all are withdrawn', async () => {
    await applyLogSheetBundle(bundle([manual]))
    expect((await getLogSheetByServerId(SERVER_ID))?.referenceDocuments).toEqual([{
      id: '5', title: 'دفترچه پمپ', fileName: 'pump.pdf', mimeType: 'application/pdf', sizeBytes: 1024, revision: 2, ownerType: 'ASSET_CLASS', ownerId: '2'
    }])

    await applyLogSheetBundle(bundle([{ ...manual, id: 6, revision: 3 }]))
    expect((await getLogSheetByServerId(SERVER_ID))?.referenceDocuments?.map(d => d.id)).toEqual(['6'])

    await applyLogSheetBundle(bundle([]))
    expect((await getLogSheetByServerId(SERVER_ID))?.referenceDocuments).toEqual([])
  })

  it('are kept when a payload does not carry the list at all', async () => {
    await applyLogSheetBundle(bundle([manual]))

    await applyLogSheetBundle(bundle(undefined))
    await applyLogSheetBundle(bundle(null))

    expect((await getLogSheetByServerId(SERVER_ID))?.referenceDocuments?.map(d => d.id)).toEqual(['5'])
  })

  it('a refreshed list never takes an unsynced reading with it', async () => {
    // The data-loss question: a bundle arriving while the operator has a reading the server does
    // not hold yet. The list is the server's; the reading is the operator's and must survive.
    await applyLogSheetBundle(bundle([manual]))
    const held = (await getLogSheetByServerId(SERVER_ID))!
    await saveLogSheet({
      ...held,
      syncStatus: 'pending',
      entries: held.entries.map(e => applyOperatorEntrySave(e, { pressure: 4.2 }, 'manual', NOW + 1_000))
    })

    await applyLogSheetBundle(bundle([{ ...manual, id: 6, revision: 3 }]))

    const after = (await getLogSheetByServerId(SERVER_ID))!
    expect(after.entries[0].formData).toEqual({ pressure: 4.2 })
    expect(typeof after.entries[0].locallyEditedAt).toBe('number')
    expect(after.syncStatus).toBe('pending')
    expect(after.referenceDocuments?.map(d => d.id)).toEqual(['6'])
  })

  it('is never sent back to the server', async () => {
    await applyLogSheetBundle(bundle([manual]))
    const held = (await getLogSheetByServerId(SERVER_ID))!

    const payload = toBatchPayload({ ...held, status: 'submitted', syncStatus: 'pending' })

    expect(payload).not.toHaveProperty('referenceDocuments')
  })
})
