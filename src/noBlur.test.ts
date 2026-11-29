import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Owner 2026-11-29: real glass everywhere, no CSS blur. Fails on a blur
// filter (CSS or inline style), a Tailwind blur class or an SVG Gaussian
// primitive anywhere in the guest site (src, public, index.html) and its
// packages (brand, site-kit). Soft shadows (box-shadow,
// drop-shadow) are shadows, not blur, and stay. element.blur() is fine.
// Paths from the repo root (vitest runs there).
const ROOTS = ['src', 'public', 'scripts', 'index.html', 'packages']
const HERE = process.cwd()
const EXTS = new Set(['.css', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.html', '.svg'])
const SKIP = new Set(['node_modules', 'dist', 'coverage', '.git'])
const SELF = join(HERE, 'src', 'noBlur.test.ts')
const BL = 'bl' + 'ur'
const RULES: Array<[string, RegExp]> = [
  ['blur filter', new RegExp(`(^|[^.\\w])${BL}\\s*\\(`, 'i')],
  ['inline backdrop style', new RegExp(`backdrop${'Filter'}[^\\n]*${BL}`, 'i')],
  ['Tailwind blur class', new RegExp(`backdrop-${BL}|(^|[\\s"'\`:])${BL}-(none|sm|md|lg|xl|2xl|3xl|\\[)`)],
  ['Tailwind blur class', new RegExp(`class(Name)?=[{"'\`][^"'\`]*\\b${BL}\\b`)],
  ['Gaussian primitive', new RegExp(`fe${'Gaussian'}${BL[0].toUpperCase()}${BL.slice(1)}`, 'i')],
]

function files(dir: string): string[] {
  if (!existsSync(dir)) return []
  if (!statSync(dir).isDirectory()) return [dir]
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return EXTS.has(extname(name)) && path !== SELF ? [path] : []
  })
}

describe('no blur anywhere', () => {
  it('finds no blur filter, blur class or Gaussian primitive', () => {
    const hits: string[] = []
    for (const root of ROOTS) {
      for (const file of files(join(HERE, root))) {
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, i) => {
            for (const [rule, re] of RULES) if (re.test(line)) hits.push(`${relative(HERE, file)}:${i + 1} ${rule}: ${line.trim().slice(0, 120)}`)
          })
      }
    }
    expect(hits).toEqual([])
  })
})
