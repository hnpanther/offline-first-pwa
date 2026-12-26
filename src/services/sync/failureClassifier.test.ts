import { describe, expect, it } from 'vitest'
import { ApiError } from '@/services/api/client'
import {
  classifyDeliveryFailure,
  isPayloadRefusal,
  isRetriedUnchanged,
  type DeliveryFailure
} from '@/services/sync/failureClassifier'
import { classifySubmitFailure } from '@/services/sync/submitChunks'

/** Issue SA-04: one meaning per answer, whichever queue met it. */
describe('what a failed delivery means', () => {
  it.each<[number, DeliveryFailure]>([
    [0, 'unreachable'], [408, 'unreachable'], [425, 'unreachable'], [429, 'unreachable'],
    [502, 'unreachable'], [503, 'unreachable'], [504, 'unreachable'],
    [500, 'server-fault'], [501, 'server-fault'], [507, 'server-fault'],
    [401, 'session'], [413, 'too-large'], [400, 'payload'], [422, 'payload'],
    [403, 'forbidden'], [404, 'missing'], [410, 'missing'], [409, 'conflict'],
    [405, 'refused'], [415, 'refused'], [451, 'refused']
  ])('%i is %s', (status, kind) => {
    expect(classifyDeliveryFailure(new ApiError(status, 'x'))).toBe(kind)
  })

  it('tells an outdated app from a conflict by the server’s token, not by its sentence', () => {
    expect(classifyDeliveryFailure(new ApiError(409, 'هر متنی', { code: 'CLIENT_UPGRADE_REQUIRED' }))).toBe('upgrade')
    expect(classifyDeliveryFailure(new ApiError(409, 'CLIENT_UPGRADE_REQUIRED'))).toBe('conflict')
  })

  it.each([new Error('x'), new DOMException('stopped', 'AbortError'), 'text', undefined])(
    'something that is not an answer is unknown', err => {
      expect(classifyDeliveryFailure(err)).toBe('unknown')
      expect(isRetriedUnchanged(err)).toBe(false)
      expect(isPayloadRefusal(err)).toBe(false)
    })

  it('keeps the batch lane’s own rule: a 500 repeats for one round and must not stop the others', () => {
    expect(classifySubmitFailure(new ApiError(500, 'x'))).toBe('refused')
    expect(isRetriedUnchanged(new ApiError(500, 'x'))).toBe(true)
    expect(classifySubmitFailure(new ApiError(413, 'x'))).toBe('too-large')
    expect(classifySubmitFailure(new Error('x'))).toBe('transient')
    expect(classifySubmitFailure(new ApiError(429, 'x'))).toBe('transient')
  })
})
