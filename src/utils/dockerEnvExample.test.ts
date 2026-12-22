import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * docker/.env.example is the only list of settings an installer sees. A variable added to the
 * compose file without it is a setting nobody knows exists, so the two are held equal here,
 * defaults included.
 */
const read = (file: string) => readFileSync(resolve(process.cwd(), 'docker', file), 'utf8').split(/\r?\n/)

function usedByCompose(): Record<string, string> {
  const used: Record<string, string> = {}
  for (const line of read('docker-compose.yml')) {
    if (line.trim().startsWith('#')) continue
    for (const [, name, fallback] of line.matchAll(/\$\{([A-Z0-9_]+):-([^}]*)}/g)) used[name] = fallback
    for (const [, name] of line.matchAll(/\$\{([A-Z0-9_]+):\?/g)) used[name] = '(none)'
  }
  return used
}

function documented(): Record<string, string> {
  const defaults: Record<string, string> = {}
  const lines = read('.env.example')
  lines.forEach((line, index) => {
    const name = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1]
    if (name) {
      const mark = /^# Default: (.*)$/.exec(lines[index - 1])?.[1] ?? 'no "# Default:" line above it'
      defaults[name] = mark.startsWith('(none)') ? '(none)' : mark
    }
  })
  return defaults
}

describe('docker/.env.example', () => {
  it('explains every variable of docker-compose.yml with the default it really has', () => {
    expect(Object.keys(usedByCompose()).length).toBeGreaterThan(10)
    expect(documented()).toEqual(usedByCompose())
  })
})
