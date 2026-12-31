import { describe, expect, it } from 'vitest'
import { fillGapsFromAssets } from '@/utils/roundEntryGaps'
import { sheetFieldDefinitions } from '@/utils/sheetFieldDefinitions'
import type { AssetEntry, LogSheet, LogSheetEntryData } from '@/types'

/** Issue S-51: an asset moved to another class must not change a round already issued. */
const entry = (extra: Partial<LogSheetEntryData> = {}) =>
  ({ assetId: '10', classId: '3', formData: {}, ...extra }) as LogSheetEntryData
const assetNow = { id: '10', classId: '4', nfcTagId: 'TAG', nfcSerial: 'SER' } as AssetEntry
const field = (classId: string, key: string) => ({ id: key, classId, key, dataType: 'number', order: 1 })

describe('fillGapsFromAssets', () => {
  it('keeps the class the round was issued with', () => {
    expect(fillGapsFromAssets([entry()], [assetNow]).entries[0].classId).toBe('3')
  })

  it('shows the frozen fields of that class, not of the new one', () => {
    const sheet = { fieldDefinitions: [field('3', 'pressure'), field('4', 'current')] } as unknown as LogSheet
    const [shown] = fillGapsFromAssets([entry()], [assetNow]).entries
    expect(sheetFieldDefinitions(sheet, shown.classId, [], shown.assetId).map(f => f.key)).toEqual(['pressure'])
  })

  it.each([undefined, ''])('fills a class the bundle left out (%o)', classId => {
    expect(fillGapsFromAssets([entry({ classId: classId as string })], [assetNow]).entries[0].classId).toBe('4')
  })

  it('fills a missing tag and serial, and keeps the ones the round has', () => {
    expect(fillGapsFromAssets([entry()], [assetNow]))
      .toMatchObject({ nfcBackfilled: true, entries: [{ nfcTagId: 'TAG', nfcSerial: 'SER' }] })
    expect(fillGapsFromAssets([entry({ nfcTagId: 'MINE', nfcSerial: 'OWN' })], [assetNow]))
      .toMatchObject({ nfcBackfilled: false, entries: [{ nfcTagId: 'MINE', nfcSerial: 'OWN' }] })
  })

  it('leaves an asset the tablet does not hold as it was issued', () => {
    expect(fillGapsFromAssets([entry()], []).entries[0]).toMatchObject({ assetId: '10', classId: '3' })
  })
})
