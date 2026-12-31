import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { getLogSheet, resetLogSheetToOpenDraft, saveLogSheet } from '@/services/storage'
import { applyLogSheetBundle } from '@/services/sync/logSheetSync'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import { rejectedReading, rejectionText } from '@/utils/readingRejection'
import type { LogSheetBundleDto } from '@/services/api'
import type { LogSheet, LogSheetEntryData } from '@/types'

vi.mock('@/services/api', () => ({
  submitLogSheetsBatch: vi.fn(),
  submitNfcFaultReportsBatch: vi.fn(),
  uploadAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
  fetchBootstrap: vi.fn()
}))

/**
 * A supervisor replaced one reading and rejected another, then opened the round again (backend V87).
 * Whoever continues it must see what the supervisor decided, never what the tablet held before.
 */
const NOW = 1_700_000_000_000
const REZA = '7'
const MINA = '9'

function row(assetId: string, formData: Record<string, unknown>): LogSheetEntryData {
  return {
    assetId,
    assetName: `پمپ ${assetId}`,
    subFunctionCode: '',
    subFunctionTag: '',
    classId: '2',
    formData,
    createdAt: NOW - 10_000,
    updatedAt: NOW - 5_000
  }
}

function sheet(owner: string, entries: LogSheetEntryData[], overrides: Partial<LogSheet> = {}): LogSheet {
  return {
    id: 'local-1',
    localId: 'local-1',
    serverId: '55',
    templateId: '3',
    templateName: 'راند روزانه',
    scopeSummary: 'سالن ۱',
    assigneeUserId: owner,
    localOwnerUserId: owner,
    status: 'completed',
    syncStatus: 'synced',
    serverStatus: 'SUBMITTED',
    dueAt: NOW + 3_600_000,
    entries,
    createdAt: NOW - 60_000,
    updatedAt: NOW,
    ...overrides
  } as LogSheet
}

/** Asset 1 now holds Ali's reading; asset 2 was rejected. */
function decided(assignee: string): LogSheetBundleDto {
  const base = { subFunctionCode: '', subFunctionTag: '', classId: 2 }
  return {
    sheet: {
      id: 55,
      templateId: 3,
      templateName: 'راند روزانه',
      scopeSummary: 'سالن ۱',
      status: 'IN_PROGRESS',
      assigneeUserId: Number(assignee),
      dueAt: NOW + 7_200_000,
      createdAt: NOW - 60_000,
      updatedAt: NOW + 1_000
    },
    entries: [
      { ...base, assetId: 1, assetName: 'پمپ 1', formData: { temp: 85 }, filledByName: 'علی', updatedAt: NOW - 90_000 },
      {
        ...base,
        assetId: 2,
        assetName: 'پمپ 2',
        formData: {},
        rejection: { at: NOW, byName: 'سارا', reason: 'تجهیز اشتباه خوانده شده' }
      }
    ],
    context: null
  } as unknown as LogSheetBundleDto
}

async function shown(): Promise<LogSheetEntryData[]> {
  return (await db.logSheets.toArray())[0].entries
}

function expectDecision(entries: LogSheetEntryData[]) {
  expect(entries[0].formData).toEqual({ temp: 85 })
  expect(entries[0].filledByName).toBe('علی')
  expect(entries[1].formData).toEqual({})
  expect(rejectedReading(entries[1])?.reason).toBe('تجهیز اشتباه خوانده شده')
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.logSheets.clear()
})

describe('what a supervisor decided reaches the tablet that continues the round', () => {
  it('a different operator whose tablet never held the round', async () => {
    await applyLogSheetBundle(decided(MINA))
    expectDecision(await shown())
  })

  it('the operator who had finished it, on the same tablet', async () => {
    await saveLogSheet(sheet(REZA, [row('1', { temp: 31 }), row('2', { temp: 32 })]))
    await applyLogSheetBundle(decided(REZA))
    await resetLogSheetToOpenDraft('local-1')
    await applyLogSheetBundle(decided(REZA))
    expectDecision(await shown())
    expect((await getLogSheet('local-1'))?.entries).toHaveLength(2)
  })

  it('the note goes once the operator records the asset again', async () => {
    await applyLogSheetBundle(decided(MINA))
    const rejected = (await shown())[1]
    expect(rejectedReading(applyOperatorEntrySave(rejected, { temp: 40 }, 'nfc', NOW + 5_000))).toBeNull()
  })

  it('says who, when and why, and stays readable when the server sent only part of it', () => {
    expect(rejectionText({ at: NOW, byName: 'سارا', reason: 'اشتباه' })).toMatch(/رد شد؛ دوباره ثبت کنید\. دلیل: اشتباه \(سارا، .+\)$/)
    expect(rejectionText({})).toBe('ثبت قبلی این تجهیز رد شد؛ دوباره ثبت کنید.')
  })
})
