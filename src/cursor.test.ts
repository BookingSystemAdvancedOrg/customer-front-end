// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The owner 2026-11-27: the pointer is the same arrow everywhere on the guest site.
describe('pointer', () => {
  it('forces the default cursor on every element in the last loaded stylesheet', () => {
    const css = readFileSync(new URL('./booqy-look.css', import.meta.url), 'utf8')
    expect(css).toMatch(/html \*,\s*html \*::before,\s*html \*::after \{\s*cursor: default !important;/)
    const main = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8')
    const imports = main.split('\n').filter((l) => /^import '.*\.css'/.test(l))
    expect(imports.at(-1)).toBe("import './booqy-look.css'")
  })

  it('has no resize grip on textareas (its pointer is the browser\'s, not the css cursor)', () => {
    const css = readFileSync(new URL('./booqy-look.css', import.meta.url), 'utf8')
    expect(css).toMatch(/textarea \{\s*resize: none;/)
    const site = readFileSync(new URL('./site.css', import.meta.url), 'utf8')
    expect(site).not.toMatch(/resize:\s*(vertical|both|horizontal)/)
  })
})
