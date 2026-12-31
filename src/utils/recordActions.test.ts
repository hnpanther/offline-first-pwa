import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { fetchRecordActions, pressRecordAction, type ActionRequestDto } from '@/services/api/recordActions'
import { answerProblems, pressOnce } from './recordActions'

vi.mock('@/services/api/recordActions', () => ({ fetchRecordActions: vi.fn(), pressRecordAction: vi.fn() }))

const press = vi.mocked(pressRecordAction)
const read = vi.mocked(fetchRecordActions)
const request = (id: string) => ({ id, state: 'QUEUED' }) as ActionRequestDto
const sentId = (call: number) => press.mock.calls[call][2].requestId
let path = 0
const fresh = () => `/api/log-sheets/${++path}/actions`

beforeEach(() => {
  press.mockReset()
  read.mockReset()
})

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

it('asks for what is required and says when a text is too long', () => {
  const questions = [
    { key: 'why', label: 'علت', kind: 'SHORT_TEXT' as const, required: true, maxLength: 3 },
    { key: 'note', label: 'شرح', kind: 'LONG_TEXT' as const, required: false }
  ]
  expect(Object.keys(answerProblems(questions, { why: '  ' }))).toEqual(['why'])
  expect(answerProblems(questions, { why: 'abcd' }).why).toContain('3')
  expect(answerProblems(questions, { why: 'abc' })).toEqual({})
})
