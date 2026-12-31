import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/services/storage/db'
import { wipeInventory } from '@/services/sync/backlogReport'
import { knownUserNames, peopleWithUnsentWork, totalUnsent, unsentAtSignOut, unsentByOwner } from './unsentByOwner'

const A = '1'
const B = '2'
let next = 0
const id = () => `row-${++next}`
const sheet = (owner: string | undefined, extra = {}) => ({
  id: id(), localId: id(), status: 'submitted', syncStatus: 'pending', entries: [], localOwnerUserId: owner, createdAt: 1, updatedAt: 1, ...extra
})
const round = (owner: string | undefined, extra = {}) => db.logSheets.add(sheet(owner, extra) as never)
const archive = (owner: string, extra = {}) =>
  db.logSheetUserArchives.add({ id: id(), userId: owner, sheet: sheet(owner, extra) } as never)
const form = (owner: string | undefined, extra = {}) => db.formSubmissions.add({
  id: id(), localId: id(), status: 'submitted', syncStatus: 'pending', createdByUserId: owner, formData: {}, ...extra
} as never)
const file = (owner: string | undefined, extra = {}) =>
  db.attachments.add({ id: id(), syncStatus: 'pending', createdByUserId: owner, ...extra } as never)
const nfc = (owner: string | undefined) => db.nfcFaultReports.add({ id: id(), syncStatus: 'pending', createdByUserId: owner } as never)

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all(db.tables.map(table => table.clear()))
})

describe('two people on one tablet', () => {
  it('says nothing to somebody whose own work is delivered, in either direction', async () => {
    await Promise.all([round(A), form(A), file(A), nfc(A)])
    await round(B, { syncStatus: 'synced' })
    expect(await unsentAtSignOut(B)).toBeNull()
    expect(await unsentAtSignOut(A)).toEqual({
      counts: { rounds: 1, archives: 0, forms: 1, files: 1, nfc: 1 }, own: true, othersWaiting: false
    })
    expect(await peopleWithUnsentWork()).toBe(1)
  })

  it('gives each their own counts, and says the other has some', async () => {
    await Promise.all([round(A), round(A), form(B)])
    expect(await unsentAtSignOut(A)).toMatchObject({ counts: { rounds: 2, forms: 0 }, othersWaiting: true })
    expect(await unsentAtSignOut(B)).toMatchObject({ counts: { rounds: 0, forms: 1 }, othersWaiting: true })
    expect(await peopleWithUnsentWork()).toBe(2)
  })

  it('leaves a photograph with whoever took it after the round is handed over', async () => {
    await round(undefined, { assigneeUserId: B, syncStatus: 'synced' })
    await file(A, { logSheetLocalId: 'x' })
    expect(await unsentAtSignOut(B)).toBeNull()
    expect((await unsentAtSignOut(A))?.counts.files).toBe(1)
  })

  it('counts a completion and its archive once for one person, and an archive alone', async () => {
    await round(A, { clientActionId: 'k' })
    await archive(A, { clientActionId: 'k' })
    await archive(B, { clientActionId: 'other' })
    expect((await unsentAtSignOut(A))?.counts).toMatchObject({ rounds: 1, archives: 0 })
    expect((await unsentAtSignOut(B))?.counts).toMatchObject({ rounds: 0, archives: 1 })
  })
})

it('takes work with no owner for the person signing out, and never calls it another user’s', async () => {
  await file(undefined)
  expect(await unsentAtSignOut(B)).toMatchObject({ counts: { files: 1 }, own: true, othersWaiting: false })
  expect(await peopleWithUnsentWork()).toBe(1)
})

it('speaks of the device when nobody knows whose session this is', async () => {
  await Promise.all([round(A), form(B)])
  expect(await unsentAtSignOut(null)).toMatchObject({ counts: { rounds: 1, forms: 1 }, own: false, othersWaiting: false })
})

it('is silent on a tablet with nothing waiting', async () => {
  await round(A, { syncStatus: 'synced' })
  expect(await unsentAtSignOut(A)).toBeNull()
  expect(await unsentAtSignOut(null)).toBeNull()
  expect(await peopleWithUnsentWork()).toBe(0)
})

it('leaves the device’s own total, which the panel and the wipe read, as it was', async () => {
  await Promise.all([round(A), round(B), form(undefined), file(B), nfc(A), archive(B),
    form(A, { syncStatus: 'synced', pendingDiscard: true }), db.syncMeta.put({ key: 'form-editor:x', value: 1 })])
  const inventory = await wipeInventory()
  expect(inventory).toEqual({ rounds: 2, archives: 1, forms: 2, files: 1, nfc: 1, editors: 1 })
  const { editors: _, ...work } = inventory
  const perOwner = [...(await unsentByOwner()).values()].reduce((sum, counts) => sum + totalUnsent(counts), 0)
  expect(perOwner).toBe(totalUnsent(work))
})

it('knows a name only from what is on the device', async () => {
  await round(A, { assigneeUserId: A, operatorName: 'اپراتور یک' })
  await form(B)
  const names = await knownUserNames()
  expect(names.get(A)).toBe('اپراتور یک')
  expect(names.has(B)).toBe(false)
})
