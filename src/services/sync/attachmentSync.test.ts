import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { db } from '@/services/storage/db'
import {
  getAttachment,
  retryFailedAttachment,
  saveAttachment
} from '@/services/storage/attachments'
import { saveLogSheet } from '@/services/storage'
import { syncPendingAttachments } from '@/services/sync/attachmentSync'
import type { LocalAttachment, LogSheet } from '@/types'

const uploadAttachment = vi.fn()
vi.mock('@/services/api', () => ({
  uploadAttachment: (...args: unknown[]) => uploadAttachment(...args)
}))

/**
 * The upload queue's job is to decide, for each failure, whether to keep trying.
 *
 * Getting that wrong is expensive in both directions: retrying a request the server has
 * definitively refused burns a field tablet's battery and data forever, while parking a row
 * after a passing network blip silently loses the operator's photo. These tests pin down every
 * branch of that decision.
 */

const NOW = 1_700_000_000_000
const SESSION_USER_ID = '7'

/**
 * The sheet these files belong to, owned by whoever is signed in.
 *
 * Required, not decoration: the queue only sends attachments belonging to the current
 * operator's own work, because a shared tablet keeps a previous user's rows after they sign
 * out. Without a sheet to prove ownership, nothing is uploadable at all — see
 * `attachmentOwnership.test.ts` for that rule on its own.
 */
async function seedOwningSheet(overrides: Partial<LogSheet> = {}): Promise<void> {
  await saveLogSheet({
    localId: 'sheet-local-1',
    serverId: '55',
    templateId: '3',
    templateName: 'راند روزانه',
    scopeSummary: '',
    assigneeUserId: SESSION_USER_ID,
    localOwnerUserId: SESSION_USER_ID,
    status: 'draft',
    syncStatus: 'pending',
    entries: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  } as LogSheet)
}

function attachment(overrides: Partial<LocalAttachment> = {}): LocalAttachment {
  return {
    id: 'att-1',
    logSheetLocalId: 'sheet-local-1',
    logSheetServerId: '55',
    assetId: '7',
    fieldKey: 'pump_photo',
    kind: 'IMAGE',
    mimeType: 'image/webp',
    sizeBytes: 1234,
    blob: new Blob(['x'], { type: 'image/webp' }),
    syncStatus: 'pending',
    createdAt: NOW,
    ...overrides
  }
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.attachments.clear()
  await db.logSheets.clear()
  await db.logSheetUserArchives.clear()
  await db.syncMeta.clear()
  await db.syncMeta.put({ key: 'sessionUserId', value: Number(SESSION_USER_ID) })
  await seedOwningSheet()
  uploadAttachment.mockReset()
  uploadAttachment.mockResolvedValue({ id: 'att-1' })
})

describe('syncPendingAttachments', () => {
  it('uploads a queued file and marks it synced', async () => {
    await saveAttachment(attachment())

    const result = await syncPendingAttachments()

    expect(result).toEqual({ uploaded: 1, failed: 0, deleted: 0, remaining: 0 })
    expect((await getAttachment('att-1'))?.syncStatus).toBe('synced')
  })

  it('sends the metadata the server needs to place the file', async () => {
    await saveAttachment(attachment({ width: 1600, height: 1200 }))
    await syncPendingAttachments()

    expect(uploadAttachment).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'att-1',
        logSheetServerId: '55',
        assetId: '7',
        fieldKey: 'pump_photo',
        width: 1600,
        height: 1200
      })
    )
  })

  it('uploads media answering the round’s own question with no asset id', async () => {
    await saveAttachment(attachment({ assetId: undefined }))
    await syncPendingAttachments()

    // The server reads an ABSENT assetId as "this belongs to the round's own form". Sending the
    // string "undefined" instead would fail to parse as a Long and the file would be parked as
    // a permanent failure — the operator's evidence, refused for a client bug.
    const payload = uploadAttachment.mock.calls[0][0] as Record<string, unknown>
    expect(payload.assetId).toBeUndefined()
    expect(payload.logSheetServerId).toBe('55')
    expect(payload.fieldKey).toBe('pump_photo')
  })

  it('uploads one file at a time rather than in parallel', async () => {
    // Sequential is a deliberate choice for weak field links: three concurrent uploads there
    // are slower than one and far likelier to time out.
    let inFlight = 0
    let maxInFlight = 0
    uploadAttachment.mockImplementation(async () => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise(resolve => setTimeout(resolve, 1))
      inFlight--
    })

    await saveAttachment(attachment({ id: 'a' }))
    await saveAttachment(attachment({ id: 'b' }))
    await saveAttachment(attachment({ id: 'c' }))

    await syncPendingAttachments()
    expect(maxInFlight).toBe(1)
  })

  it('does nothing when the queue is empty', async () => {
    expect(await syncPendingAttachments()).toEqual({ uploaded: 0, failed: 0, deleted: 0, remaining: 0 })
    expect(uploadAttachment).not.toHaveBeenCalled()
  })

  it('leaves a row untouched when the server is unreachable, so the next pass retries it', async () => {
    // ApiError status 0 is the client's own "transport died" signal. Marking this failed would
    // make a tunnel or a dropped Wi-Fi look like the server rejecting the photo.
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(0, 'خطا در ارتباط با سرور'))

    const result = await syncPendingAttachments()

    expect(result.uploaded).toBe(0)
    const row = await getAttachment('att-1')
    expect(row?.syncStatus).toBe('pending')
    expect(row?.syncError).toBeUndefined()
    expect(result.remaining).toBe(1)
  })

  it('stops the whole pass on a dead transport instead of hammering it', async () => {
    await saveAttachment(attachment({ id: 'a' }))
    await saveAttachment(attachment({ id: 'b' }))
    await saveAttachment(attachment({ id: 'c' }))
    uploadAttachment.mockRejectedValue(new ApiError(0, 'offline'))

    await syncPendingAttachments()
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
  })

  // Issue S-33: only a dead link stopped it, so a restarting server was sent every photograph in turn.
  it.each([408, 425, 429, 502, 503, 504])('stops the pass at %i, says why on that file and leaves the rest', async status => {
    await saveAttachment(attachment({ id: 'a' }))
    await saveAttachment(attachment({ id: 'b' }))
    uploadAttachment.mockRejectedValue(new ApiError(status, 'بعداً'))

    expect(await syncPendingAttachments()).toMatchObject({ uploaded: 0, failed: 1, remaining: 2 })
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(await getAttachment('a')).toMatchObject({ syncError: 'بعداً' })
    expect((await getAttachment('a'))?.permanentFailure).toBeUndefined()
    expect(await getAttachment('b')).toMatchObject({ syncStatus: 'pending' })
    expect((await getAttachment('b'))?.syncError).toBeUndefined()
  })

  it('stops the pass when the session ended, with no file marked', async () => {
    await saveAttachment(attachment({ id: 'a' }))
    await saveAttachment(attachment({ id: 'b' }))
    uploadAttachment.mockRejectedValue(new ApiError(401, 'نشست پایان یافت'))

    expect(await syncPendingAttachments()).toMatchObject({ failed: 0, remaining: 2 })
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(await getAttachment('a')).toMatchObject({ syncStatus: 'pending' })
  })

  it('goes on after a 500, which may belong to that file alone', async () => {
    await saveAttachment(attachment({ id: 'bad' }))
    await saveAttachment(attachment({ id: 'good' }))
    uploadAttachment.mockImplementation(async (args: { id: string }) => {
      if (args.id === 'bad') throw new ApiError(500, 'خطای داخلی')
    })
    expect(await syncPendingAttachments()).toMatchObject({ uploaded: 1, failed: 1 })
  })

  it('a file that always times out does not keep the others on the tablet', async () => {
    // Two of them already failed once while the server was down; nothing in the queue is new.
    await saveAttachment(attachment({ id: 'a-heavy' }))
    await saveAttachment(attachment({ id: 'b' }))
    await saveAttachment(attachment({ id: 'c' }))
    uploadAttachment.mockRejectedValue(new ApiError(503, 'سرویس در دسترس نیست'))
    for (let pass = 0; pass < 3; pass++) await syncPendingAttachments()

    uploadAttachment.mockImplementation(async (args: { id: string }) => {
      if (args.id === 'a-heavy') throw new ApiError(504, 'timeout')
    })
    await syncPendingAttachments()
    await syncPendingAttachments()

    expect((await getAttachment('b'))?.syncStatus).toBe('synced')
    expect((await getAttachment('c'))?.syncStatus).toBe('synced')
    const heavy = await getAttachment('a-heavy')
    expect(heavy).toMatchObject({ syncStatus: 'failed' })
    expect(heavy?.blob).toBeInstanceOf(Blob)
  })

  // Issue S-35: the tablet's own 120 s limit is status 0 too, and used to leave the file first in the queue.
  it('a file this tablet gives up on is counted, and the next pass starts with another', async () => {
    await saveAttachment(attachment({ id: 'a-heavy' }))
    await saveAttachment(attachment({ id: 'b' }))
    await saveAttachment(attachment({ id: 'c' }))
    uploadAttachment.mockImplementation(async (args: { id: string }) => {
      if (args.id === 'a-heavy') throw new ApiError(0, 'زمان', { code: 'CLIENT_TIMEOUT' })
    })

    expect(await syncPendingAttachments()).toMatchObject({ uploaded: 0, failed: 1, remaining: 3 })
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(await syncPendingAttachments()).toMatchObject({ uploaded: 2, failed: 1, remaining: 1 })

    const heavy = await getAttachment('a-heavy')
    expect(heavy).toMatchObject({ syncStatus: 'failed', syncError: 'زمان', failedUploads: 2 })
    expect(heavy?.permanentFailure).toBeUndefined()
    expect(heavy?.blob).toBeInstanceOf(Blob)

    uploadAttachment.mockResolvedValue(undefined)
    expect(await syncPendingAttachments()).toMatchObject({ uploaded: 1, remaining: 0 })
  })

  it('records a 4xx rejection as failed — identical bytes get an identical refusal', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(400, 'این فیلد پیوست نمی‌پذیرد'))

    const result = await syncPendingAttachments()

    expect(result.failed).toBe(1)
    const row = await getAttachment('att-1')
    expect(row?.syncStatus).toBe('failed')
    expect(row?.syncError).toBe('این فیلد پیوست نمی‌پذیرد')
  })

  it('keeps a 5xx retryable while still recording why it did not go', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(503, 'سرویس در دسترس نیست'))

    const result = await syncPendingAttachments()

    // 'failed' is a retryable state here: getPendingAttachments picks failed rows back up.
    expect(result.failed).toBe(1)
    expect(result.remaining).toBe(1)
    expect((await getAttachment('att-1'))?.syncError).toBe('سرویس در دسترس نیست')
  })

  it('keeps a 401 retryable — an expired session is not a bad payload', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(401, 'unauthorized'))

    const result = await syncPendingAttachments()
    expect(result.remaining).toBe(1)
  })

  it('stops retrying a file the server permanently refused', async () => {
    // The bug this pins down: classifying a failure as permanent is pointless unless the row
    // is actually taken out of the queue. Before this, a 400 was re-sent on every pass forever.
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(400, 'این فیلد پیوست نمی‌پذیرد'))

    const first = await syncPendingAttachments()
    expect(first.failed).toBe(1)
    expect(first.remaining).toBe(0) // parked — no longer counted as waiting

    const row = await getAttachment('att-1')
    expect(row?.permanentFailure).toBe(true)
    // The bytes are kept: the operator can still see the photo and decide what to do.
    expect(row?.blob).toBeInstanceOf(Blob)

    uploadAttachment.mockClear()
    const second = await syncPendingAttachments()
    expect(uploadAttachment).not.toHaveBeenCalled()
    expect(second).toEqual({ uploaded: 0, failed: 0, deleted: 0, remaining: 0 })
  })

  it('keeps re-attempting a file that failed for a reason that might pass later', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(503, 'سرویس در دسترس نیست'))

    await syncPendingAttachments()
    expect((await getAttachment('att-1'))?.permanentFailure).toBeUndefined()

    // Server recovers — the very next pass sends it, with no manual intervention.
    uploadAttachment.mockResolvedValue({ id: 'att-1' })
    expect(await syncPendingAttachments()).toEqual({ uploaded: 1, failed: 0, deleted: 0, remaining: 0 })
  })

  it('re-queues a parked file once someone asks it to retry', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(400, 'فیلد ناشناخته'))
    await syncPendingAttachments()

    // The escape hatch: the refusal was about server state (a field added after this tablet
    // last synced), not about the file, so re-queueing must actually work.
    await retryFailedAttachment('att-1')
    uploadAttachment.mockResolvedValue({ id: 'att-1' })

    expect(await syncPendingAttachments()).toEqual({ uploaded: 1, failed: 0, deleted: 0, remaining: 0 })
    expect((await getAttachment('att-1'))?.syncStatus).toBe('synced')
  })

  it('clears the parked flag when an upload eventually succeeds', async () => {
    await saveAttachment(attachment({ permanentFailure: true, syncStatus: 'failed' }))
    await retryFailedAttachment('att-1')
    await syncPendingAttachments()

    const row = await getAttachment('att-1')
    expect(row?.syncStatus).toBe('synced')
    expect(row?.permanentFailure).toBeUndefined()
    expect(row?.syncError).toBeUndefined()
  })

  it('carries on after one file is rejected', async () => {
    await saveAttachment(attachment({ id: 'bad' }))
    await saveAttachment(attachment({ id: 'good' }))
    uploadAttachment.mockImplementation(async (args: { id: string }) => {
      if (args.id === 'bad') throw new ApiError(415, 'نوع فایل پشتیبانی نمی‌شود')
    })

    const result = await syncPendingAttachments()

    expect(result.uploaded).toBe(1)
    expect(result.failed).toBe(1)
    expect((await getAttachment('good'))?.syncStatus).toBe('synced')
  })

  it('does not attempt a file whose sheet has not synced yet', async () => {
    await saveAttachment(attachment({ logSheetServerId: undefined }))
    const result = await syncPendingAttachments()

    expect(uploadAttachment).not.toHaveBeenCalled()
    // Not counted as failed either — it is simply not this pass's work.
    expect(result).toEqual({ uploaded: 0, failed: 0, deleted: 0, remaining: 0 })
  })

  it('stops immediately when the caller aborts', async () => {
    await saveAttachment(attachment({ id: 'a' }))
    await saveAttachment(attachment({ id: 'b' }))
    const controller = new AbortController()
    controller.abort()

    await syncPendingAttachments(controller.signal)
    expect(uploadAttachment).not.toHaveBeenCalled()
  })
})

/**
 * A round the server voided for this operator (PWA roadmap §16, backend §35).
 *
 * The ownership void stored the server's translated sentence as `syncError` and left
 * `serverStatus` alone, so neither "revoked" nor "superseded" recognised it: every pass uploaded
 * each photo into a 403, the 403 was retryable by design, and the badge read «n رکورد در انتظار»
 * for ever. Decided now from `lastSubmitOutcome`.
 */
describe('a voided round', () => {
  const voided = {
    status: 'submitted' as const,
    syncStatus: 'failed' as const,
    lastSubmitOutcome: 'SUPERSEDED',
    syncError: 'این لاگ‌شیت دیگر به شما تخصیص ندارد.'
  }

  it('sends its photographs as the void’s evidence', async () => {
    await seedOwningSheet(voided)
    await saveAttachment(attachment())

    const result = await syncPendingAttachments()

    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(result.remaining).toBe(0)
    expect((await getAttachment('att-1'))?.syncStatus).toBe('synced')
  })

  it('parks a photograph the server refuses, keeps its bytes, and stops counting it', async () => {
    await seedOwningSheet(voided)
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(403, 'این لاگ‌شیت مال شما نیست.'))

    const first = await syncPendingAttachments()
    const second = await syncPendingAttachments()

    const row = await getAttachment('att-1')
    expect(row?.permanentFailure).toBe(true)
    expect(row?.blob).toBeTruthy()
    expect(first.remaining).toBe(0)
    // Not offered again on the next pass — this is what held the badge up.
    expect(second.uploaded + second.failed).toBe(0)
    expect(uploadAttachment).toHaveBeenCalledTimes(1)
  })

  it('still retries a 403 on a round the operator holds — the shared-tablet case', async () => {
    await saveAttachment(attachment())
    uploadAttachment.mockRejectedValue(new ApiError(403, 'forbidden'))

    await syncPendingAttachments()

    expect((await getAttachment('att-1'))?.permanentFailure).toBeFalsy()
  })
})

/**
 * The void lives in the archive (sheet 408, 2026-12-13). Operator 7 finished the round offline;
 * a supervisor reassigned it and the new assignee (9) completed it. When 7 came back online the
 * merge archived 7's work and released the live row to 9, so the live-row check said «not yours».
 * The server recorded the void and said the photo would arrive «با سینک بعدی» — it never did.
 */
describe('a void the merge moved into the archive', () => {
  async function seedReleasedLiveRowAndArchive(archiveOverrides: Partial<LogSheet> = {}, archiveUser = SESSION_USER_ID) {
    await seedOwningSheet({
      assigneeUserId: '9', localOwnerUserId: undefined,
      status: 'submitted', syncStatus: 'synced', serverStatus: 'SUBMITTED'
    })
    const archived = {
      localId: 'sheet-local-1', serverId: '55', templateId: '3', templateName: 'راند روزانه',
      scopeSummary: '', assigneeUserId: SESSION_USER_ID, localOwnerUserId: archiveUser,
      status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: 'SUPERSEDED',
      syncError: 'این لاگ‌شیت دیگر به شما تخصیص ندارد.', syncedAt: NOW,
      entries: [{ assetId: '7', formData: { pump_photo: ['att-1'] } }],
      createdAt: NOW, updatedAt: NOW, ...archiveOverrides
    } as unknown as LogSheet
    await db.logSheetUserArchives.put({
      id: `55:${archiveUser}`, serverId: '55', userId: archiveUser, sheet: archived, archivedAt: NOW
    })
  }

  it('sends the photo the archived void names, as its evidence', async () => {
    await seedReleasedLiveRowAndArchive()
    await saveAttachment(attachment({ createdByUserId: SESSION_USER_ID }))

    const result = await syncPendingAttachments()

    expect(uploadAttachment).toHaveBeenCalledTimes(1)
    expect(uploadAttachment.mock.calls[0][0]).toMatchObject({ id: 'att-1', logSheetServerId: '55', assetId: '7', fieldKey: 'pump_photo' })
    expect(result.remaining).toBe(0)
    expect((await getAttachment('att-1'))?.syncStatus).toBe('synced')
  })

  it('sends a round-level answer’s file named by the archive’s own answers', async () => {
    await seedReleasedLiveRowAndArchive({ entries: [], sheetFormData: { round_photo: ['att-1'] } } as Partial<LogSheet>)
    await saveAttachment(attachment({ assetId: undefined, fieldKey: 'round_photo', createdByUserId: SESSION_USER_ID }))

    await syncPendingAttachments()

    expect(uploadAttachment).toHaveBeenCalledTimes(1)
  })

  it('leaves alone a file the archive does not name, or another field’s', async () => {
    await seedReleasedLiveRowAndArchive()
    await saveAttachment(attachment({ id: 'att-other', createdByUserId: SESSION_USER_ID }))
    await saveAttachment(attachment({ id: 'att-1', fieldKey: 'other_field', createdByUserId: SESSION_USER_ID }))

    const result = await syncPendingAttachments()

    expect(uploadAttachment).not.toHaveBeenCalled()
    expect(result.remaining).toBe(0)
  })

  it('never sends another operator’s archived evidence under this session', async () => {
    await seedReleasedLiveRowAndArchive({}, '8')
    await saveAttachment(attachment({ createdByUserId: '8' }))

    await syncPendingAttachments()

    expect(uploadAttachment).not.toHaveBeenCalled()
  })

  it('waits while the archive has no server answer yet', async () => {
    await seedReleasedLiveRowAndArchive({ lastSubmitOutcome: undefined, syncStatus: 'pending', syncedAt: undefined } as Partial<LogSheet>)
    await saveAttachment(attachment({ createdByUserId: SESSION_USER_ID }))

    await syncPendingAttachments()

    expect(uploadAttachment).not.toHaveBeenCalled()
  })

  it('parks the photo when the server refuses it as the void’s evidence', async () => {
    await seedReleasedLiveRowAndArchive()
    await saveAttachment(attachment({ createdByUserId: SESSION_USER_ID }))
    uploadAttachment.mockRejectedValue(new ApiError(403, 'forbidden'))

    await syncPendingAttachments()
    const second = await syncPendingAttachments()

    const row = await getAttachment('att-1')
    expect(row?.permanentFailure).toBe(true)
    expect(row?.blob).toBeTruthy()
    expect(second.uploaded + second.failed).toBe(0)
  })
})
