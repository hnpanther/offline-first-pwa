import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Issue S-34: the image limited the calls that need no session, and the two configurations an
 * installation without Docker copies out of docs/deployment.md limited nothing. A path added to one
 * has to be in the others.
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')

const limitedByTheImage = [
  ...read('docker/nginx/templates/default.conf.template').matchAll(/location (=|\^~) (\/api\/\S+) \{\s+limit_req /g)
].map(([, , path]) => path)

const inTheGuide = [...read('docs/deployment.md').matchAll(/location ~ (\S+) \{\s+limit_req zone=pwa_auth /g)].map(
  ([, pattern]) => new RegExp(pattern)
)

describe('the sign-in limit of an installation without Docker', () => {
  it('covers every call the image limits, on Linux and on Windows', () => {
    expect(limitedByTheImage).toContain('/api/auth/otp')
    expect(limitedByTheImage).toContain('/api/auth/captcha')
    expect(limitedByTheImage.length).toBeGreaterThanOrEqual(4)
    expect(inTheGuide).toHaveLength(2)
    for (const limited of inTheGuide) {
      for (const path of [...limitedByTheImage, '/api/auth/otp/resend', '/api/devices/enrollment-requests/7/confirm']) {
        expect(limited.test(path), path).toBe(true)
      }
      for (const path of ['/api/bootstrap', '/api/log-sheets/submit', '/api/attachments']) {
        expect(limited.test(path), path).toBe(false)
      }
    }
  })
})
