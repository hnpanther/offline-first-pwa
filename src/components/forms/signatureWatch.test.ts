import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Issue S-04 (backend roadmap §62, live test of 2026-12-12). The signature verdict reads the form's
 * answers through `useWatch`; that watch was switched off unless some field filtered a lookup by its
 * parent, so the fingerprint taken at signing was computed over the values the form opened with.
 * The PWA has no DOM test environment, so this guards the one line that decides it: the watch in
 * `SignatureFieldWithVerdict` depends on `readOnly` and on nothing else. The behaviour it protects is
 * pinned in `utils/signatureVerdict.test.ts`.
 */
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'DynamicClassForm.tsx'), 'utf8')

function bodyOf(name: string): string {
  const start = source.indexOf(`function ${name}(`)
  expect(start, `${name} not found`).toBeGreaterThanOrEqual(0)
  const next = source.indexOf('\nfunction ', start + 1)
  return source.slice(start, next < 0 ? undefined : next)
}

describe('SignatureFieldWithVerdict watches every answer while the form is editable', () => {
  it('switches its watch off only when the form is read-only', () => {
    const body = bodyOf('SignatureFieldWithVerdict')
    const watches = body.match(/useWatch\(\{[^}]*\}\)/g) ?? []
    expect(watches).toEqual(['useWatch({ control, disabled: readOnly })'])
    expect(body).not.toContain('lookupFilterByParent')
  })
})
