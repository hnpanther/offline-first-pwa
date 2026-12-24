import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { applyFormDraftSyncResult, applyFormFinalSyncResult, createLocalFormDraft, markFormSubmissionLocallyFinal } from '@/services/storage/formSubmissions'
import { syncManager } from '@/services/sync'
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
