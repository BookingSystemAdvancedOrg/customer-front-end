// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Owner rule: the pointer is the same arrow everywhere.
describe('pointer', () => {
  it('forces the default cursor last in the bundle and sets no other cursor', () => {
    const dir = new URL('./', import.meta.url)
    const index = readFileSync(new URL('index.css', dir), 'utf8')
    expect(index).toMatch(/\*,\s*\*::before,\s*\*::after \{\s*cursor: default !important;\s*\}\s*$/)
    expect(index).toMatch(/textarea \{\s*resize: none;/)
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.css') && n !== 'index.css')) {
      expect(readFileSync(new URL(f, dir), 'utf8'), f).not.toMatch(/cursor:/)
      expect(readFileSync(new URL(f, dir), 'utf8'), f).not.toMatch(/resize:\s*(both|vertical|horizontal)/)
    }
  })
})
