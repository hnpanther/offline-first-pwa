import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/**
 * Issue S-32. The password form is only hidden while the one-time code is asked for, so its password
 * has to go before that step opens, or «بازگشت» shows it to whoever holds the tablet next. The PWA has
 * no DOM test environment; this guards the order of the two lines that decide it.
 */
it('the password is forgotten before the one-time code is asked for', () => {
  const source = readFileSync(fileURLToPath(new URL('./LoginPage.tsx', import.meta.url)), 'utf8')
  const branch = source.slice(source.indexOf('} else if (result.codeRequired) {'))
  const forgotten = branch.indexOf("setValue('password', '')")
  expect(forgotten).toBeGreaterThan(0)
  expect(forgotten).toBeLessThan(branch.indexOf('setAwaitedCode(result.codeRequired)'))
  expect(source.match(/setAwaitedCode\(result\.codeRequired\)/g)).toHaveLength(1)
})
