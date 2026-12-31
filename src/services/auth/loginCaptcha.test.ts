import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/services/api/client'
import { login } from '@/services/api'
import { loginWithDevice } from '@/services/device/deviceAuth'
import { isCaptchaStale, loadLoginCaptcha } from './loginCaptcha'

const PICTURE = { required: true, captchaId: 'p-1', image: 'iVBORw0KGgo=', validSeconds: 300 }

function answerWith(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const bodyOf = (fetchMock: ReturnType<typeof answerWith>) => JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1].body))

afterEach(() => vi.unstubAllGlobals())

describe('the picture before the password', () => {
  it('is asked for without a session and shown as it came', async () => {
    const fetchMock = answerWith(200, PICTURE)
    expect(await loadLoginCaptcha()).toEqual(PICTURE)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/auth\/captcha$/)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it('is not asked where the setting is off, nor by a server older than it', async () => {
    answerWith(200, { required: false })
    expect(await loadLoginCaptcha()).toBeNull()
    for (const status of [404, 405]) {
      expect(await loadLoginCaptcha(() => Promise.reject(new ApiError(status, 'x')))).toBeNull()
    }
  })

  it('that did not come is an error, not «none is asked»', async () => {
    answerWith(500, { message: 'x' })
    await expect(loadLoginCaptcha()).rejects.toBeInstanceOf(ApiError)
    await expect(loadLoginCaptcha(() => Promise.reject(new TypeError('offline')))).rejects.toBeInstanceOf(TypeError)
  })

  it('goes with the password, and a sign-in without one is what it always was', async () => {
    const fetchMock = answerWith(200, { username: 'op', accessToken: 't', expiresAt: 1 })
    await loginWithDevice('op', 'pw', { captchaId: 'p-1', captchaAnswer: '۰۴۲۱۷' })
    expect(bodyOf(fetchMock)).toEqual({ username: 'op', password: 'pw', captchaId: 'p-1', captchaAnswer: '۰۴۲۱۷' })
    await loginWithDevice('op', 'pw')
    expect(bodyOf(fetchMock)).toEqual({ username: 'op', password: 'pw' })
  })

  it('a refused picture is not a wrong password: the code says so', async () => {
    answerWith(400, { message: 'رقم‌های تصویر درست نیست.', code: 'CAPTCHA_WRONG' })
    const refused = await login({ username: 'op', password: 'pw' }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ApiError)
    expect((refused as ApiError).status).toBe(400)
    expect((refused as ApiError).code).toBe('CAPTCHA_WRONG')
  })

  it('is renewed a little before the server forgets it', () => {
    expect(isCaptchaStale(PICTURE, 1_000, 1_000 + 284_000)).toBe(false)
    expect(isCaptchaStale(PICTURE, 1_000, 1_000 + 286_000)).toBe(true)
  })

})
