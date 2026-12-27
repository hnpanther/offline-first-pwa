import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { apiClient, UPLOAD_TIMEOUT_MS } from './client'
import { isClientTimeout, stopsThePass } from '@/services/sync/failureClassifier'

vi.mock('@/services/storage', () => ({ getSettings: async () => ({ serverUrl: '' }) }))
vi.mock('@/services/auth', () => ({ getAccessToken: async () => 'token', clearAuthSession: async () => undefined }))

/**
 * An upload that runs out of time says so (issue S-35). It used to be reported exactly like a dead
 * link, so the queue could not tell a file too heavy for the link from a tablet out of range.
 */
describe('an upload that is given up on', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const hangsUntilAborted = (reject: (signal: AbortSignal) => unknown) =>
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, fail) => {
        init.signal.addEventListener('abort', () => fail(reject(init.signal)))
      })))

  const upload = (signal?: AbortSignal) =>
    apiClient.multipart('/api/attachments', new FormData(), signal).catch((error: unknown) => error)

  it.each([
    ['the timeout itself', (signal: AbortSignal) => signal.reason],
    ['a plain AbortError, as an older WebView does', () => new DOMException('aborted', 'AbortError')]
  ])('is a client timeout when fetch rejects with %s', async (_name, reject) => {
    hangsUntilAborted(reject)
    const outcome = upload(new AbortController().signal)
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS)

    const error = await outcome
    expect(error).toMatchObject({ status: 0, code: 'CLIENT_TIMEOUT', message: 'ارسال فایل در زمان مجاز کامل نشد.' })
    expect(isClientTimeout(error)).toBe(true)
    expect(stopsThePass(error)).toBe(true)
  })

  it('is not one when the pass was cancelled', async () => {
    hangsUntilAborted(signal => signal.reason)
    const caller = new AbortController()
    const outcome = upload(caller.signal)
    await vi.advanceTimersByTimeAsync(1_000)
    caller.abort()

    const error = await outcome
    expect(error).toMatchObject({ status: 0 })
    expect(isClientTimeout(error)).toBe(false)
  })

  it('is not one when there is no link', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(isClientTimeout(await upload())).toBe(false)
  })
})
