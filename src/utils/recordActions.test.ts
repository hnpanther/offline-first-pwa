import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { fetchRecordActions, pressRecordAction, type ActionRequestDto } from '@/services/api/recordActions'
import { setSessionUserId } from '@/services/auth/sessionContext'
import { db } from '@/services/storage/db'
import { answerProblems, pressOnce, readRecordActions, settlePresses } from './recordActions'

vi.mock('@/services/api/recordActions', () => ({ fetchRecordActions: vi.fn(), pressRecordAction: vi.fn() }))

const press = vi.mocked(pressRecordAction)
const read = vi.mocked(fetchRecordActions)
const request = (id: string) => ({ id, state: 'QUEUED' }) as ActionRequestDto
const sentId = (call: number) => press.mock.calls[call][2].requestId
let path = 0
const fresh = () => `/api/log-sheets/${++path}/actions`

beforeEach(async () => {
  press.mockReset()
  read.mockReset()
  await db.syncMeta.clear()
  await setSessionUserId(1)
})

/** The app is closed and opened again: nothing in memory survives, the database does. */
async function afterRestart() {
  vi.resetModules()
  return import('./recordActions')
}

describe('one press is one request', () => {
  it('sends a new id each time once the server has answered', async () => {
    const p = fresh()
    press.mockImplementation(async (_p, _a, body) => request(body.requestId))
    await pressOnce(p, 1, {})
    await pressOnce(p, 1, {})
    expect(sentId(0)).not.toBe(sentId(1))
    expect(read).not.toHaveBeenCalled()
  })

  it('finds the request an unanswered press made instead of making a second', async () => {
    const p = fresh()
    press.mockRejectedValueOnce(new ApiError(0, 'ارتباط با سرور برقرار نشد.'))
    await expect(pressOnce(p, 1, { why: 'a' })).rejects.toThrow()
    const made = sentId(0)
    read.mockResolvedValue({ recordId: 1, buttons: [], requests: [request(made)] })
    const outcome = await pressOnce(p, 1, { why: 'b' })
    expect(outcome).toEqual({ request: request(made), alreadyMade: true })
    expect(press).toHaveBeenCalledTimes(1)
  })

  it.each([new ApiError(0, 'x'), new ApiError(500, 'x'), new DOMException('gone', 'AbortError')])(
    'repeats the same id when it is not known whether the request was made (%s)', async failure => {
      const p = fresh()
      press.mockRejectedValueOnce(failure)
      await expect(pressOnce(p, 1, {})).rejects.toBe(failure)
      read.mockResolvedValue({ recordId: 1, buttons: [], requests: [] })
      press.mockImplementation(async (_p, _a, body) => request(body.requestId))
      await pressOnce(p, 1, {})
      expect(sentId(1)).toBe(sentId(0))
    })

  it('starts again after a refusal, and never shares an id between records or buttons', async () => {
    const p = fresh()
    press.mockRejectedValueOnce(new ApiError(409, 'درخواست باز دیگری هست.'))
    await expect(pressOnce(p, 1, {})).rejects.toThrow()
    press.mockRejectedValue(new ApiError(0, 'x'))
    await expect(pressOnce(p, 1, {})).rejects.toThrow()
    await expect(pressOnce(p, 2, {})).rejects.toThrow()
    await expect(pressOnce(fresh(), 1, {})).rejects.toThrow()
    expect(new Set([0, 1, 2, 3].map(sentId)).size).toBe(4)
  })
})

describe('a press the tablet was closed on', () => {
  const view = (...ids: string[]) => ({ recordId: 1, buttons: [], requests: ids.map(request) })
  const lost = new ApiError(0, 'ارتباط با سرور برقرار نشد.')

  it('is found again after a restart, even when somebody else used the tablet in between', async () => {
    const p = fresh()
    press.mockRejectedValueOnce(lost)
    await expect(pressOnce(p, 1, { why: 'a' })).rejects.toThrow()
    const first = sentId(0)

    await setSessionUserId(2)
    let app = await afterRestart()
    press.mockImplementation(async (_p, _a, body) => request(body.requestId))
    await app.pressOnce(p, 1, {})
    expect(sentId(1)).not.toBe(first)

    await setSessionUserId(1)
    app = await afterRestart()
    read.mockResolvedValue(view(first))
    expect(await app.pressOnce(p, 1, { why: 'b' })).toEqual({ request: request(first), alreadyMade: true })
    expect(press).toHaveBeenCalledTimes(2)
  })

  it('is written down before it is sent, and sent under the same id when it never arrived', async () => {
    const p = fresh()
    press.mockImplementationOnce(async (_p, _a, body) => {
      const rows = await db.syncMeta.where('key').startsWith('pending-press:').toArray()
      expect(rows.map(r => (r.value as { requestId: string }).requestId)).toEqual([body.requestId])
      expect(JSON.stringify(rows)).not.toContain('خیلی محرمانه')
      throw lost
    })
    await expect(pressOnce(p, 1, { why: 'خیلی محرمانه' })).rejects.toBe(lost)
    const app = await afterRestart()
    read.mockResolvedValue(view())
    expect(await app.settlePresses(p, view())).toEqual({ made: [], unsent: ['1'] })
    press.mockImplementation(async (_p, _a, body) => request(body.requestId))
    await app.pressOnce(p, 1, {})
    expect(sentId(1)).toBe(sentId(0))
    expect(await app.settlePresses(p, view())).toEqual({ made: [], unsent: [] })
  })

  it('is told once when the page is opened, and the next press is a new request', async () => {
    const p = fresh()
    press.mockRejectedValueOnce(lost)
    await expect(pressOnce(p, 7, {})).rejects.toThrow()
    const first = sentId(0)
    expect((await settlePresses(p, view(first))).made).toEqual([request(first)])
    expect(await settlePresses(p, view(first))).toEqual({ made: [], unsent: [] })
    press.mockImplementation(async (_p, _a, body) => request(body.requestId))
    await pressOnce(p, 7, {})
    expect(sentId(1)).not.toBe(first)
  })

  it('has one id in two tabs pressed together, and is sent nowhere when it cannot be written down', async () => {
    const p = fresh()
    read.mockResolvedValue(view())
    press.mockImplementation(async (_p, _a, body) => request(body.requestId))
    await Promise.all([pressOnce(p, 1, {}), pressOnce(p, 1, {})])
    expect(new Set(press.mock.calls.map(call => call[2].requestId)).size).toBe(1)

    press.mockClear()
    const full = vi.spyOn(db.syncMeta, 'put').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    await expect(pressOnce(fresh(), 1, {})).rejects.toThrow()
    full.mockRestore()
    expect(press).not.toHaveBeenCalled()
  })

  it('belongs to one site, and is dropped after a month', async () => {
    const p = fresh()
    press.mockRejectedValue(lost)
    await expect(pressOnce(p, 1, {})).rejects.toThrow()
    const row = (await db.syncMeta.where('key').startsWith('pending-press:').toArray())[0]
    await db.syncMeta.put({ ...row, value: { ...(row.value as object), at: Date.now() - 31 * 24 * 60 * 60 * 1000 } })
    await expect(pressOnce(fresh(), 1, {})).rejects.toThrow()
    expect(await db.syncMeta.get(row.key)).toBeUndefined()
  })
})

it('asks for what is required and says when a text is too long', () => {
  const questions = [
    { key: 'why', label: 'علت', kind: 'SHORT_TEXT' as const, required: true, maxLength: 3 },
    { key: 'note', label: 'شرح', kind: 'LONG_TEXT' as const, required: false }
  ]
  expect(Object.keys(answerProblems(questions, { why: '  ' }))).toEqual(['why'])
  expect(answerProblems(questions, { why: 'abcd' }).why).toContain('3')
  expect(answerProblems(questions, { why: 'abc' })).toEqual({})
})

it('names the presses it has no answer for, so an old one is found behind a long history (backend R-83)', async () => {
  const p = fresh()
  press.mockRejectedValueOnce(new ApiError(0, 'x'))
  await expect(pressOnce(p, 1, {})).rejects.toThrow()
  const waiting = sentId(0)
  read.mockResolvedValue({ recordId: 1, buttons: [], requests: [request(waiting)] })
  await readRecordActions(p)
  expect(read).toHaveBeenLastCalledWith(p, undefined, [waiting])
  await pressOnce(p, 1, {})
  expect(read).toHaveBeenLastCalledWith(p, undefined, [waiting])
  await readRecordActions(p)
  expect(read).toHaveBeenLastCalledWith(p, undefined, [])
})
