import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { applyFormDraftSyncResult, applyFormFinalSyncResult, createLocalFormDraft, markFormSubmissionLocallyFinal } from '@/services/storage/formSubmissions'
import { syncManager } from '@/services/sync'
import { PERM_FORMS_SUBMIT, PERM_NFC_FAULT_REPORT, PERM_ROUND_EXCUSE } from '@/types/auth'
import type { LogSheet } from '@/types'

let sessionUser: string | null = 'user-1'
vi.mock('@/services/auth/sessionContext', async original => ({
  ...(await original<object>()), getSessionUserId: vi.fn(async () => sessionUser)
}))

const form = () => createLocalFormDraft({
  formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData: { note: 'x' }
})
const round = (localId: string, extra: Partial<LogSheet>): LogSheet => ({
  id: localId, localId, serverId: localId, templateId: '1', templateName: 't', scopeSummary: '', status: 'submitted',
  syncStatus: 'failed', entries: [], createdAt: 1, updatedAt: 1, localOwnerUserId: 'user-1', ...extra
} as LogSheet)

beforeEach(async () => {
  sessionUser = 'user-1'
  if (!db.isOpen()) await db.open()
  await Promise.all([db.formSubmissions.clear(), db.logSheets.clear()])
})

/** The header said «همگام‌سازی شد» over a filing the server had refused (found live, 2026-12-24). */
it('counts what this operator finished and the server refused, and nobody else’s', async () => {
  const refused = await form()
  await markFormSubmissionLocallyFinal(refused.localId, { note: 'x' })
  expect(await syncManager.getRefusedCount()).toBe(0)
  await applyFormFinalSyncResult(refused.localId, { outcome: 'VALIDATION_ERROR', message: 'no' })
  expect(await syncManager.getRefusedCount()).toBe(1)

  const overwritten = await form()
  await applyFormDraftSyncResult(overwritten.localId, { outcome: 'CONFLICT', message: 'stale' })
  expect(await syncManager.getRefusedCount()).toBe(2)

  const draft = await form()
  await applyFormDraftSyncResult(draft.localId, { outcome: 'VALIDATION_ERROR', message: 'later' })
  expect(await syncManager.getRefusedCount()).toBe(2)

  await db.logSheets.bulkPut([
    round('refused', { lastSubmitOutcome: 'VALIDATION_ERROR' }),
    round('kept', { lastSubmitOutcome: 'SUPERSEDED' }),
    round('other', { lastSubmitOutcome: 'VALIDATION_ERROR', localOwnerUserId: 'user-2' })
  ])
  expect(await syncManager.getRefusedCount()).toBe(3)

  sessionUser = 'user-2'
  expect(await syncManager.getRefusedCount()).toBe(1)
  sessionUser = null
  expect(await syncManager.getRefusedCount()).toBe(0)
})

/** Issue S-25: with the permission gone, queued work was in neither number and the header said «synced». */
describe('work this account may no longer send', () => {
  const signedInWith = (...permissions: string[]) => db.syncMeta.put({
    key: 'authSession',
    value: { accessToken: 't', username: 'u', expiresAt: Date.now() + 3_600_000, permissions, roles: [] }
  })
  const all = [PERM_FORMS_SUBMIT, PERM_NFC_FAULT_REPORT, PERM_ROUND_EXCUSE]

  beforeEach(async () => {
    await Promise.all([db.nfcFaultReports.clear(), db.syncMeta.clear(), db.attachments.clear()])
    const filing = await form()
    await markFormSubmissionLocallyFinal(filing.localId, { note: 'x' })
    await db.nfcFaultReports.put({
      id: 'n1', logSheetServerId: '1', assetId: '1', source: 'MOBILE', createdAt: 1, syncStatus: 'pending',
      clientActionId: 'n1', createdByUserId: 'user-1'
    })
    await db.logSheets.put(round('excused', {
      status: 'draft', syncStatus: 'pending',
      excuseRequest: { userId: 'user-1', reasonCode: 'W', reasonLabel: 'w', saidAt: 1, clientActionId: 'e1', state: 'pending' }
    }))
  })

  it('is counted as blocked, not as sent', async () => {
    await signedInWith(...all)
    expect(await syncManager.getOwnWorkCounts()).toEqual({ waiting: 3, refused: 0, blocked: 0 })
    await signedInWith(PERM_NFC_FAULT_REPORT)
    expect(await syncManager.getOwnWorkCounts()).toEqual({ waiting: 1, refused: 0, blocked: 2 })
    await signedInWith()
    expect(await syncManager.getOwnWorkCounts()).toEqual({ waiting: 0, refused: 0, blocked: 3 })
  })

  it('is nobody else’s to see', async () => {
    await signedInWith()
    sessionUser = 'user-2'
    expect(await syncManager.getOwnWorkCounts()).toEqual({ waiting: 0, refused: 0, blocked: 0 })
  })

  it('counts a refused filing once, and a refused reason too', async () => {
    await signedInWith(...all)
    const row = (await db.formSubmissions.toArray())[0]
    await applyFormFinalSyncResult(row.localId, { outcome: 'DENIED', message: 'no' })
    await db.logSheets.update('excused', { 'excuseRequest.state': 'refused' } as never)
    expect(await syncManager.getOwnWorkCounts()).toEqual({ waiting: 1, refused: 2, blocked: 0 })
  })
})
