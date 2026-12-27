import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { db } from '@/services/storage/db'
import { createLocalFormDraft, getFormSubmission } from '@/services/storage/formSubmissions'
import { syncManager } from '@/services/sync'
import { PERM_FORMS_DRAFT } from '@/types/auth'

const upsertFormDraft = vi.fn()
const uploadAttachment = vi.fn()
vi.mock('@/services/api', () => ({
  upsertFormDraft: (...a: unknown[]) => upsertFormDraft(...a),
  uploadAttachment: (...a: unknown[]) => uploadAttachment(...a),
  reportSyncBacklog: vi.fn(),
  fetchBootstrap: vi.fn()
}))

/**
 * A tablet changes hands while a pass is on a slow link (issue S-36).
 *
 * Every request takes the token that is stored when it leaves. A pass that outlives its operator's
 * sign-in would send the rest of their queue under the next operator's name.
 */

const FIRST = '7'
const SECOND = '8'

async function signIn(userId: string): Promise<void> {
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(userId) })
  await db.syncMeta.put({
    key: 'authSession',
    value: {
      generation: `session-${userId}`,
      accessToken: `token-${userId}`,
      tokenType: 'Bearer',
      expiresAt: Date.now() + 86_400_000,
      username: `op${userId}`,
      fullName: 'اپراتور',
      roles: ['OPERATOR'],
      permissions: [PERM_FORMS_DRAFT]
    }
  })
}

const tokenNow = async () =>
  ((await db.syncMeta.get('authSession'))?.value as { accessToken: string } | undefined)?.accessToken

const draft = (note: string) => createLocalFormDraft({
  formDefinitionId: '10', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: [], formData: { note }
})

/** Holds a request open until `answer` is called, and fails it as `client.ts` does when it is aborted. */
function heldRequest() {
  let answer!: (value: unknown) => void
  let begin!: () => void
  const started = new Promise<void>(resolve => { begin = resolve })
  const request = (signal?: AbortSignal) => new Promise((resolve, reject) => {
    answer = resolve
    signal?.addEventListener('abort', () => reject(new ApiError(0, 'aborted')))
    begin()
  })
  return { started, request, answer: (value: unknown) => answer(value) }
}

beforeEach(async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('navigator', { onLine: true })
  if (!db.isOpen()) await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
  upsertFormDraft.mockReset()
  uploadAttachment.mockReset()
  await signIn(FIRST)
})
afterEach(() => {
  syncManager.stop()
  vi.unstubAllGlobals()
})

describe('a pass whose operator signs out', () => {
  it('sends none of the first operator\'s other drafts under the second one\'s token', async () => {
    const rows = [await draft('one'), await draft('two')]
    const held = heldRequest()
    const tokens: (string | undefined)[] = []
    upsertFormDraft.mockImplementation(async (_body: unknown, signal?: AbortSignal) => {
      tokens.push(await tokenNow())
      if (tokens.length === 1) return held.request(signal)
      return { outcome: 'OK', submissionId: 90 + tokens.length, status: 'DRAFT', updatedAt: 200 }
    })

    syncManager.start(3_600_000)
    await held.started
    syncManager.stop()
    await signIn(SECOND)
    held.answer({ outcome: 'OK', submissionId: 90, status: 'DRAFT', updatedAt: 100 })
    syncManager.start(3_600_000)
    await vi.waitFor(() => expect(tokens.length).toBeGreaterThan(0))
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(tokens).toEqual([`token-${FIRST}`])
    const kept = await Promise.all(rows.map(row => getFormSubmission(row.localId)))
    expect(kept.map(row => row?.formData.note)).toEqual(['one', 'two'])
    expect(kept.every(row => row?.createdByUserId === FIRST && !row.syncConflict)).toBe(true)
  })
})
