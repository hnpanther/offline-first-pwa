import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { fetchLogSheetInbox, type LogSheetBundleDto } from '@/services/api'
import { clearInboxSnapshot } from '@/services/storage/inboxCache'
import { db } from '@/services/storage/db'
import { pullInbox } from './pullInbox'

/** The tablet half of issue R-68; the server half is `InboxCostIntegrationTest`. */
vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(), fetchLogSheetInbox: vi.fn()
}))

/** Round id → its content; the version is the content, as the digest is on the server. */
let server: Record<string, string>
let now: number
const bundle = (id: string) => ({ version: server[id], sheet: { id, templateName: server[id] }, context: null,
  entries: [{ assetId: 1, assetCard: { asOf: now } }] })
const answer = async (held = '') => {
  const known = new Set(held.split(','))
  return {
    serverTime: now, available: [],
    assigned: Object.keys(server).map(id => known.has(`${id}:${server[id]}`)
      ? { unchangedId: id, version: server[id], sheet: null } : bundle(id)) as unknown as LogSheetBundleDto[]
  }
}
const login = (user: number, token: string) => db.syncMeta.bulkPut([
  { key: 'sessionUserId', value: user }, { key: 'authSession', value: { accessToken: token, generation: token } }
])
const lastHeld = () => vi.mocked(fetchLogSheetInbox).mock.lastCall![0]
const names = async () => (await pullInbox()).assignedSheets.map(sheet => sheet.templateName)
const keptKeys = async () => (await db.syncMeta.where('key').startsWith('inbox-bundle:').primaryKeys()) as string[]

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.syncMeta.clear(), db.settings.clear()])
  await login(1, 'a')
  server = { 1: 'one', 2: 'two' }
  now = 1
  vi.mocked(fetchLogSheetInbox).mockReset().mockImplementation(answer)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

it('gives the same rounds whether or not the server sent them again', async () => {
  const first = await pullInbox()
  expect(lastHeld()).toBe('')
  now = 2
  const second = await pullInbox()
  expect(lastHeld()).toBe('1:one,2:two')
  expect(second.assignedSheets).toEqual(first.assignedSheets)
  // «به‌روز تا» on the asset card is the time of this pull, not of the first one.
  expect(second.assigned[0].entries[0].assetCard?.asOf).toBe(2)
})

it('takes a changed round, a new one and a removed one from the server', async () => {
  await pullInbox()
  server = { 2: 'two, changed', 3: 'three' }
  expect(await names()).toEqual(['two, changed', 'three'])
  expect(await keptKeys()).toEqual(['inbox-bundle:2', 'inbox-bundle:3'])
  server = {}
  expect(await names()).toEqual([])
  expect(await keptKeys()).toEqual([])
})

it('asks for everything when a kept round is not here any more', async () => {
  await pullInbox()
  await db.syncMeta.delete('inbox-bundle:2')
  expect(await names()).toEqual(['one', 'two'])
  expect(lastHeld()).toBe('')
})

it('never offers one person’s rounds in another session, and sign-out removes them', async () => {
  await pullInbox()
  await login(2, 'b')
  await pullInbox()
  expect(vi.mocked(fetchLogSheetInbox).mock.lastCall![0]).toBe('')
  await clearInboxSnapshot()
  expect(await keptKeys()).toEqual([])
  expect(await db.syncMeta.get('inbox-bundles')).toBeUndefined()
})

it('does not keep an answer that arrived after the session changed', async () => {
  vi.mocked(fetchLogSheetInbox).mockImplementationOnce(async () => {
    await login(2, 'b')
    return answer()
  })
  await pullInbox()
  expect(await keptKeys()).toEqual([])
})

it('works with an older server, and when the disk is full', async () => {
  vi.mocked(fetchLogSheetInbox).mockImplementation(async () => {
    const { assigned, ...rest } = await answer()
    return { ...rest, assigned: assigned.map(({ version: _, ...older }) => older) }
  })
  expect(await names()).toEqual(['one', 'two'])
  expect(await keptKeys()).toEqual([])

  vi.mocked(fetchLogSheetInbox).mockImplementation(answer)
  const put = vi.spyOn(db.syncMeta, 'bulkPut').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
  expect(await names()).toEqual(['one', 'two'])
  put.mockRestore()
  expect(await names()).toEqual(['one', 'two'])
})
