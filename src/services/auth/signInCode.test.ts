import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { login, resendSignInCode, signInWithCode } from '@/services/api'
import { isCodeRequired } from '@/types/auth'
import { countdown, readSignInCode, secondsLeft, signInCodeEnded } from './signInCode'

const AWAITED = {
  code: 'OTP_REQUIRED',
  challengeId: 'c-1',
  sentTo: '0912•••4567',
  validSeconds: 119,
  resendSeconds: 60
}

function answerWith(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('the one-time code of a sign-in', () => {
  it('is read from any keyboard and only when it is six digits', () => {
    expect(readSignInCode('۱۲۳۴۵۶')).toBe('123456')
    expect(readSignInCode('٠١٢ ٣٤٥')).toBe('012345')
    expect(readSignInCode('123-456')).toBe('123456')
    for (const typed of ['', '12345', '1234567', '12345a']) expect(readSignInCode(typed)).toBeNull()
  })

  it('counts down without going below zero', () => {
    expect(secondsLeft(5_000, 3_999)).toBe(2)
    expect(secondsLeft(5_000, 9_000)).toBe(0)
    expect(countdown(65)).toBe('۱:۰۵')
  })

  it('is not mistaken for a session, and the app says it can ask for it', async () => {
    const fetchMock = answerWith(202, AWAITED)
    const answer = await login({ username: 'op', password: 'pw' })
    expect(isCodeRequired(answer)).toBe(true)
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers['X-Client-Features'].split(',')).toEqual(['layout-v1', 'conditional-v1', 'unit-field-v1', 'otp-v1', 'captcha-v1'])
  })

  it('sends the code with the sign-in it belongs to', async () => {
    const fetchMock = answerWith(200, { username: 'op', accessToken: 't', expiresAt: 1 })
    expect(isCodeRequired(await signInWithCode('c-1', '123456'))).toBe(false)
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/auth\/otp$/)
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ challengeId: 'c-1', otpCode: '123456' })
  })

  it('tells a wrong code from a sign-in that is over', async () => {
    answerWith(401, { message: 'کد واردشده درست نیست.', code: 'OTP_WRONG_CODE' })
    const wrong = await signInWithCode('c-1', '000000').catch((e: unknown) => e)
    expect(wrong).toBeInstanceOf(ApiError)
    expect(signInCodeEnded(wrong)).toBe(false)

    answerWith(401, { message: 'اعتبار این کد تمام شده است. دوباره وارد شوید.', code: 'OTP_ENDED' })
    expect(signInCodeEnded(await resendSignInCode('c-1').catch((e: unknown) => e))).toBe(true)
    expect(signInCodeEnded(new ApiError(0, 'ارتباط با سرور برقرار نشد.'))).toBe(false)
  })
})
