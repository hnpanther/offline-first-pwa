import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { pullAndMergeInbox, pullDirectoriesInBackground } from './useInboxSync'
import { readPullScope } from '@/services/sync/pullScope'
import { pullInbox, type InboxPullResult } from '@/services/sync/pullInbox'
import { loadInboxSnapshot } from '@/services/storage/inboxCache'

vi.mock('@/services/sync/pullInbox', () => ({ pullInbox: vi.fn() }))
vi.mock('@/services/sync/logSheetSync', () => ({ mergeInboxIntoLocalSheets: vi.fn() }))
vi.mock('@/services/sync/pullBootstrap', () => ({ pullBootstrapIfStale: vi.fn(), waitForBootstrapInFlight: vi.fn() }))
vi.mock('@/services/sync/formCatalogSync', () => ({ pullFillableForms: vi.fn() }))
vi.mock('@/services/sync/formHistorySync', () => ({ pullOwnFormHistory: vi.fn() }))
vi.mock('@/services/lookups/lookupSync', () => ({ requiredFromBundles: () => [], syncRequiredLookups: vi.fn() }))

const result: InboxPullResult = { assigned: [], assignedSheets: [], available: [], teamOpen: [], serverTime: 11 }
async function login(user: number, token: string) {
  await db.syncMeta.bulkPut([{ key: 'sessionUserId', value: user },
    { key: 'authSession', value: { accessToken: token, expiresAt: 15, generation: token + '-login' } }])
}

beforeEach(async () => {
  vi.clearAllMocks()
  await db.syncMeta.clear()
  await db.settings.clear()
  await login(1, 'first')
})

it.each(['different user', 'same user', 'different site'])('discards a late inbox response after %s', async change => {
  let release!: (response: InboxPullResult) => void
  vi.mocked(pullInbox).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  const publish = vi.fn()
  const pending = pullAndMergeInbox(publish)
  await vi.waitFor(() => expect(release).toBeDefined())
  if (change === 'different site') {
    const { DEFAULT_SETTINGS } = await import('@/services/storage/db')
    await db.settings.put({ ...DEFAULT_SETTINGS, key: 'app', serverUrl: 'https://plant-two' })
  } else await login(change === 'same user' ? 1 : 2, 'second')
  release(result)
  await expect(pending).rejects.toThrow(/session changed/)
  expect(publish).not.toHaveBeenCalled()
  expect(await loadInboxSnapshot()).toBeNull()
})

it('shares concurrent refreshes and persists an owner-bound offline snapshot', async () => {
  vi.mocked(pullInbox).mockResolvedValue(result)
  const publish = vi.fn()
  await Promise.all([pullAndMergeInbox(publish), pullAndMergeInbox(publish)])
  expect(pullInbox).toHaveBeenCalledTimes(1)
  expect((await loadInboxSnapshot())?.ownerId).toBe('1')
  await login(1, 'second')
  expect(await loadInboxSnapshot()).toBeNull()
  await login(2, 'third')
  expect(await loadInboxSnapshot()).toBeNull()
})

it('publishes the inbox without waiting for the form asset directories (issue P-16)', async () => {
  vi.mocked(pullInbox).mockResolvedValue(result)
  let finish!: () => void
  const directories = await import('@/services/forms/formAssetDirectory')
  const pull = vi.spyOn(directories, 'pullAssetDirectories')
    .mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
  const publish = vi.fn()
  await pullAndMergeInbox(publish)
  expect(publish).toHaveBeenCalledTimes(1)
  expect(pull).toHaveBeenCalledTimes(1)
  // A second start for the same session while the download runs joins it.
  const scope = await readPullScope()
  const joined = pullDirectoriesInBackground(scope)
  expect(pull).toHaveBeenCalledTimes(1)
  finish()
  await joined
  // Once it has finished, the next start downloads again (the revision check makes it cheap).
  void pullDirectoriesInBackground(scope)
  expect(pull).toHaveBeenCalledTimes(2)
  finish()
  pull.mockRestore()
})
