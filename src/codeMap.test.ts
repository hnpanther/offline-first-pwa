import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** docs/architecture.md «Where to look for a matter» names files; a renamed one must be renamed there too. */
describe('the map in docs/architecture.md', () => {
  it('names only files that exist', () => {
    const doc = readFileSync('docs/architecture.md', 'utf8')
    const map = doc.slice(doc.indexOf('## Where to look for a matter'), doc.indexOf('## Follow a reading'))
    const named = [...map.matchAll(/`([\w-]+(?:\.[\w-]+)*\.(?:tsx?|json))`/g)].map(match => match[1])
    const existing = new Set(filesUnder('src'))

    expect(named.length).toBeGreaterThan(80)
    expect([...new Set(named)].filter(name => !existing.has(name))).toEqual([])
  })
})

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(item =>
    item.isDirectory() ? filesUnder(join(folder, item.name)) : [item.name])
}
