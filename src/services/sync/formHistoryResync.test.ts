import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { fetchFormHistoryPage, fetchHeldForms, type FormHistoryPage, type FormSubmissionDto } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { getPendingFormDrafts, getPendingFormFinals, saveLocalFormDraft } from '@/services/storage/formSubmissions'
import { continueRemovedForm } from '@/services/storage/removedForms'
import { formHistoryIsStale, pullOwnFormHistory } from '@/services/sync/formHistorySync'
import { isEligibleForFormLocalPurge } from '@/services/sync/cleanupFormSubmissions'
import { LOCAL_WORK } from '@/services/sync/localWork'
import type { LocalAttachment, LocalFormSubmission } from '@/types'

/**
 * The history feed against a server that behaves like the real one: positions, removals (issue R-67)
 * and a restored backup (issue R-66). The backend half is `FormHistoryFeedIntegrationTest`.
 */
vi.mock('@/services/api', async original => ({
  ...await original<typeof import('@/services/api')>(), fetchFormHistoryPage: vi.fn(), fetchHeldForms: vi.fn()
}))

const ME = '7'
const CHECKPOINT = `form-history:${ME}`

class FakeServer {
  generation = 'gen-1'
  head = 0
  nextId = 100
  pageSize = 50
  offline = false
  rows = new Map<number, { position: number; dto: FormSubmissionDto }>()
  removals: Array<{ position: number; id: number; localId: string }> = []

  save(localId: string, status: string, answer: string, updatedAt = Date.now()): number {
    const id = [...this.rows.values()].find(row => row.dto.localId === localId)?.dto.id as number ?? this.nextId++
    this.rows.set(id, { position: ++this.head, dto: {
      id, localId, status, formDefinitionId: 1, reporterUnitId: 1, subjectUnitId: 1, reportedByUserId: Number(ME),
      formData: { a: answer }, updatedAt, syncedAt: updatedAt
    } })
    return id
  }

  discard(id: number): void {
    const { dto } = this.rows.get(id)!
    this.rows.delete(id)
    this.removals.push({ position: ++this.head, id, localId: dto.localId! })
  }

  backup() {
    const copy = structuredClone({ head: this.head, nextId: this.nextId, rows: this.rows, removals: this.removals })
    return () => Object.assign(this, structuredClone(copy), { generation: `${this.generation}+` })
  }

  page = async (cursor: { after: number; through?: number; generation?: string }): Promise<FormHistoryPage> => {
    if (this.offline) throw new ApiError(0, 'offline')
    if (cursor.after > 0 && (cursor.after > this.head || (cursor.generation ?? '') !== this.generation)) {
      throw new ApiError(409, 'restored', { code: 'HISTORY_RESYNC' })
    }
    const through = Math.min(this.head, cursor.through ?? this.head)
    const inPage = <T extends { position: number }>(row: T) => row.position > cursor.after && row.position <= through
    const changes = [
      ...[...this.rows.values()].filter(inPage), ...this.removals.filter(inPage)
    ].sort((x, y) => x.position - y.position)
    const part = changes.slice(0, this.pageSize)
    const hasMore = changes.length > part.length
    return structuredClone({
      ownerId: Number(ME), next: hasMore ? part.at(-1)!.position : through, through, hasMore, generation: this.generation,
      items: part.flatMap(change => ('dto' in change ? [change.dto] : [])),
      removed: part.flatMap(change => ('dto' in change ? [] : [{ id: change.id, localId: change.localId }]))
    })
  }

  held = async (ids: string[]) => {
    if (this.offline) throw new ApiError(0, 'offline')
    return ids.flatMap(id => this.rows.get(Number(id)) ?? []).map(({ dto }) => ({ id: dto.id, localId: dto.localId }))
  }
}

let server: FakeServer
const row = async (localId: string) => (await db.formSubmissions.where('localId').equals(localId).first())!
const type = async (localId: string, answer: string) =>
  saveLocalFormDraft(localId, { a: answer }, '1', undefined, undefined, await row(localId))
const photo = (localId: string, id: string, extra: Partial<LocalAttachment> = {}) => db.attachments.add({
  id, fieldKey: 'photo', kind: 'IMAGE', formSubmissionLocalId: localId, formSubmissionId: '100', createdByUserId: ME,
  createdAt: 1, syncStatus: 'synced', sizeBytes: 1, mimeType: 'image/webp', blob: new Blob(['x']), ...extra
} as LocalAttachment)

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await Promise.all([db.formSubmissions.clear(), db.attachments.clear(), db.syncMeta.clear()])
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(ME) })
  server = new FakeServer()
  vi.mocked(fetchFormHistoryPage).mockReset().mockImplementation(server.page)
  vi.mocked(fetchHeldForms).mockReset().mockImplementation(server.held)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('a draft discarded on another tablet (R-67)', () => {
  it('disappears here when this copy is clean, with its delivered files', async () => {
    const id = server.save('x', 'DRAFT', '1')
    server.save('other', 'DRAFT', '1')
    await pullOwnFormHistory()
    await photo('x', 'f1')
    server.discard(id)
    server.offline = true
    await pullOwnFormHistory()
    expect(await row('x')).toBeDefined()
    server.offline = false
    await pullOwnFormHistory()
    await pullOwnFormHistory()
    expect(await row('x')).toBeUndefined()
    expect(await db.attachments.count()).toBe(0)
    expect(await row('other')).toBeDefined()
  })

  it('stays when answers, a file or typed input has not been sent, and nothing sends it', async () => {
    const ids = ['edited', 'photo', 'typed'].map(key => server.save(key, 'DRAFT', '1'))
    await pullOwnFormHistory()
    await type('edited', 'mine')
    await photo('photo', 'f1', { syncStatus: 'pending' })
    await db.syncMeta.put({ key: `form-editor:${JSON.stringify(['site', ME, 'edit', 'typed', ''])}`, value: { values: {} } })
    ids.forEach(id => server.discard(id))
    await pullOwnFormHistory()
    for (const key of ['edited', 'photo', 'typed']) {
      expect(await row(key)).toMatchObject({ serverRemoved: true, syncConflict: true, serverId: undefined })
    }
    expect((await row('edited')).formData).toEqual({ a: 'mine' })
    expect(await getPendingFormDrafts(ME)).toHaveLength(0)
    expect(await LOCAL_WORK.forms.count(ME)).toEqual({ waiting: 0, refused: 3 })
  })

  it('finishes a cancel this device had also queued', async () => {
    const id = server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    await db.formSubmissions.update('x', { pendingDiscard: true })
    server.discard(id)
    await pullOwnFormHistory()
    expect(await row('x')).toBeUndefined()
  })

  it('does not touch the same form filed again, nor another author’s copy', async () => {
    const id = server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    server.discard(id)
    server.save('x', 'DRAFT', 'again')
    await db.formSubmissions.add({ ...(await row('x')), id: 'c', localId: 'c', createdByUserId: '8' })
    await pullOwnFormHistory()
    expect(await row('x')).toMatchObject({ serverId: '101', formData: { a: 'again' } })
    expect(await row('c')).toBeDefined()
  })

  it('survives paging and a page that is delivered twice', async () => {
    server.pageSize = 2
    const ids = ['a', 'b', 'c', 'd', 'e'].map(key => server.save(key, 'DRAFT', '1'))
    await pullOwnFormHistory()
    const before = await db.syncMeta.get(CHECKPOINT)
    ids.slice(0, 4).forEach(id => server.discard(id))
    await pullOwnFormHistory()
    await db.syncMeta.put(before!)
    await pullOwnFormHistory()
    expect((await db.formSubmissions.toArray()).map(r => r.localId)).toEqual(['e'])
  })
})

describe('answers kept from a filing the server no longer has', () => {
  it('become a new draft with its own key, and its files go up again', async () => {
    const id = server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    await type('x', 'mine')
    await photo('x', 'here')
    await photo('x', 'gone', { blob: undefined })
    server.discard(id)
    await pullOwnFormHistory()

    const { draft, missingFiles } = await continueRemovedForm('x', { a: 'mine, checked' }, '1', 5)
    expect(missingFiles).toBe(1)
    expect(draft.localId).not.toBe('x')
    expect(await row('x')).toBeUndefined()
    expect(await getPendingFormDrafts(ME)).toMatchObject([{ localId: draft.localId, formData: { a: 'mine, checked' }, syncConflict: false }])
    expect(draft).toMatchObject({ status: 'draft', serverId: undefined, clientActionId: undefined })
    expect(await db.attachments.get('here')).toMatchObject({
      formSubmissionLocalId: draft.localId, formSubmissionId: undefined, syncStatus: 'pending'
    })
    await expect(continueRemovedForm('x', {}, '1', 5)).rejects.toThrow()
  })

  it('is offered to the author only', async () => {
    const id = server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    await type('x', 'mine')
    server.discard(id)
    await pullOwnFormHistory()
    await db.syncMeta.put({ key: 'sessionUserId', value: 8 })
    await expect(continueRemovedForm('x', {}, '1', 5)).rejects.toThrow()
  })
})

describe('a server restored from an older backup (R-66)', () => {
  const settled = async () => expect((await db.syncMeta.get(CHECKPOINT))?.value)
    .toEqual({ after: server.head, since: 0, generation: server.generation })

  it.each([['the head is lower', 0], ['the head has caught up with reused positions', 5]])('%s', async (_, laterSaves) => {
    server.save('old', 'SUBMITTED', 'old')
    const restore = server.backup()
    server.save('after-backup', 'SUBMITTED', 'only here')
    server.save('draft-after-backup', 'DRAFT', 'only here too')
    await pullOwnFormHistory()
    restore()
    for (let i = 0; i < laterSaves; i++) server.save(`new-${i}`, 'DRAFT', 'new')

    await pullOwnFormHistory()

    await settled()
    expect(await db.formSubmissions.where('localId').startsWith('new-').count()).toBe(laterSaves)
    expect(await row('old')).toMatchObject({ serverId: '100', formData: { a: 'old' } })
    expect((await row('old')).serverRemoved).toBeUndefined()
    // The only copies left are these; they are kept, counted and never purged.
    for (const key of ['after-backup', 'draft-after-backup']) {
      expect(await row(key)).toMatchObject({ serverRemoved: true, serverId: undefined })
    }
    expect((await row('after-backup')).formData).toEqual({ a: 'only here' })
    expect(isEligibleForFormLocalPurge(await row('after-backup'), Date.now() * 2, { syncedMs: 1 } as never)).toBe(false)
    expect(await LOCAL_WORK.forms.count(ME)).toEqual({ waiting: 0, refused: 2 })
  })

  it('keeps newer answers of this device for its author to compare', async () => {
    server.save('same', 'DRAFT', '1', 100)
    server.save('newer', 'DRAFT', 'before', 100)
    server.save('finished', 'DRAFT', '1', 100)
    const restore = server.backup()
    server.save('same', 'DRAFT', '1', 200)
    server.save('newer', 'DRAFT', 'after', 200)
    server.save('finished', 'SUBMITTED', '1', Date.now())
    await pullOwnFormHistory()
    restore()
    await pullOwnFormHistory()
    expect(await row('same')).toMatchObject({ serverUpdatedAt: 100, serverStatus: 'DRAFT' })
    expect((await row('same')).syncConflict).toBeFalsy()
    expect(await row('newer')).toMatchObject({ syncConflict: true, serverId: '101', formData: { a: 'after' } })
    expect(await row('finished')).toMatchObject({ syncConflict: true, status: 'submitted' })
  })

  it('leaves queued finals and unsent edits as they are, with their action ids', async () => {
    server.save('queued', 'DRAFT', '1', 100)
    server.save('edited', 'DRAFT', '1', 100)
    const restore = server.backup()
    await pullOwnFormHistory()
    await db.formSubmissions.update('queued', { status: 'submitted', syncStatus: 'pending', clientActionId: 'KEY' })
    await type('edited', 'mine')
    restore()
    await pullOwnFormHistory()
    expect(await getPendingFormFinals(ME)).toMatchObject([{ localId: 'queued', clientActionId: 'KEY' }])
    expect(await getPendingFormDrafts(ME)).toMatchObject([{ localId: 'edited', formData: { a: 'mine' } }])
  })

  it('sends the files of a filing the server still has again, whether its answers wait or not (S-63)', async () => {
    for (const key of ['queued', 'settled', 'named-by-nobody', 'voided']) server.save(key, 'DRAFT', '1', 100)
    await pullOwnFormHistory()
    await db.formSubmissions.update('queued', { status: 'submitted', syncStatus: 'pending', clientActionId: 'KEY' })
    for (const key of ['queued', 'settled', 'voided']) await photo(key, `of-${key}`)
    await photo('queued', 'bytes-gone', { blob: undefined })
    server.save('voided', 'VOIDED', '1', 200)
    const restore = server.backup()
    server.save('lost', 'DRAFT', '1')
    await pullOwnFormHistory()
    await photo('lost', 'of-lost')
    restore()
    await pullOwnFormHistory()
    expect(Object.fromEntries((await db.attachments.toArray()).map(file => [file.id, file.syncStatus]))).toEqual({
      'of-queued': 'pending', 'of-settled': 'pending', 'bytes-gone': 'synced', 'of-voided': 'synced',
      // Its author decides first; continuing it queues its file.
      'of-lost': 'synced'
    })
    expect(await getPendingFormFinals(ME)).toMatchObject([{ localId: 'queued', clientActionId: 'KEY' }])
  })

  it('does not take another filing for this one when an id is given out again', async () => {
    const restore = server.backup()
    server.save('mine', 'DRAFT', 'mine')
    await pullOwnFormHistory()
    restore()
    expect(server.save('somebody-else’s-form', 'DRAFT', 'other')).toBe(100)
    await pullOwnFormHistory()
    expect(await row('mine')).toMatchObject({ serverRemoved: true, formData: { a: 'mine' } })
    expect(await row('somebody-else’s-form')).toMatchObject({ serverId: '100', formData: { a: 'other' } })
  })

  it('carries on after an outage in the middle, and does it once', async () => {
    server.pageSize = 1
    ;['a', 'b', 'c'].forEach(key => server.save(key, 'DRAFT', '1'))
    const restore = server.backup()
    server.save('lost', 'DRAFT', '1')
    await pullOwnFormHistory()
    restore()
    let calls = 0
    vi.mocked(fetchFormHistoryPage).mockImplementation(async cursor => {
      if (++calls === 3) throw new ApiError(0, 'offline')
      return server.page(cursor)
    })
    await pullOwnFormHistory()
    expect((await db.syncMeta.get(CHECKPOINT))?.value).toMatchObject({ after: 1, rescan: expect.any(Number) })
    expect((await row('lost')).serverRemoved).toBeUndefined()

    vi.mocked(fetchHeldForms).mockRejectedValueOnce(new ApiError(0, 'offline'))
    await pullOwnFormHistory()
    expect((await db.syncMeta.get(CHECKPOINT))?.value).toMatchObject({ after: 3, rescan: expect.any(Number) })
    await pullOwnFormHistory()
    expect(await row('lost')).toMatchObject({ serverRemoved: true })
    await settled()

    vi.mocked(fetchHeldForms).mockClear()
    await pullOwnFormHistory()
    expect(fetchHeldForms).not.toHaveBeenCalled()
  })

  it('reads the feed once more for a position saved before generations existed', async () => {
    server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    await db.syncMeta.put({ key: CHECKPOINT, value: { after: 1, since: 0 } })
    await pullOwnFormHistory()
    await settled()
    expect((await row('x')).serverRemoved).toBeUndefined()
  })

  it('works with an older server that sends neither removals nor a generation', async () => {
    vi.mocked(fetchFormHistoryPage).mockImplementation(async cursor => {
      const { removed: _, generation: __, ...page } = await server.page({ ...cursor, generation: server.generation })
      return page
    })
    server.save('x', 'DRAFT', '1')
    await pullOwnFormHistory()
    server.save('x', 'DRAFT', '2')
    await pullOwnFormHistory()
    expect(await row('x')).toMatchObject({ formData: { a: '2' } })
  })

  it('says so when the feed fails for another reason than the link', async () => {
    server.offline = true
    await pullOwnFormHistory()
    expect(await formHistoryIsStale(ME)).toBe(false)
    vi.mocked(fetchFormHistoryPage).mockRejectedValueOnce(new ApiError(500, 'fault'))
    await pullOwnFormHistory()
    expect(await formHistoryIsStale(ME)).toBe(true)
    server.offline = false
    await pullOwnFormHistory()
    expect(await formHistoryIsStale(ME)).toBe(false)
  })
})

it('a filing delivered while the rescan ran is not mistaken for a lost one', async () => {
  server.save('x', 'DRAFT', '1')
  const restore = server.backup()
  await pullOwnFormHistory()
  await db.formSubmissions.add({ ...(await row('x')), id: 'late', localId: 'late', serverId: '555' } as LocalFormSubmission)
  restore()
  vi.mocked(fetchHeldForms).mockImplementationOnce(async () => {
    await db.formSubmissions.update('late', { serverId: '556' })
    return []
  })
  await pullOwnFormHistory()
  expect((await row('late')).serverRemoved).toBeUndefined()
})
