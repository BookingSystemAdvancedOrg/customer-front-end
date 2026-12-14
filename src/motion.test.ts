// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Motion on the guest site moves transform and opacity only: transitions on
// layout (width, height, top, left, margin) make the browser lay the page out
// on every frame, which drops frames on an older iPad. `transition: all` hides
// such a property. Fails on either anywhere in src CSS.
// Paths from the repo root (vitest runs there).
const HERE = process.cwd()
const SKIP = new Set(['node_modules', 'dist', 'coverage', '.git'])
const LAYOUT = /(^|[\s,])(width|height|top|left|right|bottom|inset|margin(-[a-z-]+)?|padding(-[a-z-]+)?|min-width|max-width|min-height|max-height)(\s|,|$)/
// The glide pill (::before of [data-glide], shared/glide.ts) is an absolutely
// placed pseudo element: its width and height change nothing around it.
const ALLOWED = /\[data-glide\][^{]*::before/

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return cssFiles(path)
    return extname(name) === '.css' ? [path] : []
  })
}

/** Property names in a transition value ("opacity 120ms ease, transform 0.2s" -> [opacity, transform]). */
function transitioned(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((part) => part.trim().split(/\s+/)[0]).filter(Boolean)
}

function problems(selector: string, body: string): string[] {
  const found: string[] = []
  for (const decl of body.split(';')) {
    const m = /^\s*(transition|transition-property)\s*:\s*([\s\S]+)$/.exec(decl)
    if (!m) continue
    for (const prop of transitioned(m[2].replace(/!important/, ''))) {
      if (prop === 'all') found.push('transition: all')
      else if (LAYOUT.test(` ${prop} `) && !ALLOWED.test(selector)) found.push(`transitions ${prop}`)
    }
  }
  return found
}

describe('motion moves transform and opacity only', () => {
  it('parses a transition list', () => {
    expect(transitioned('opacity 120ms var(--ease), transform 200ms cubic-bezier(0.1, 0, 0.2, 1)')).toEqual(['opacity', 'transform'])
    expect(problems('.x', 'transition: width 200ms ease')).toEqual(['transitions width'])
    expect(problems('.x', 'transition: all 200ms')).toEqual(['transition: all'])
    expect(problems('.x', 'transition: margin-top 1s, opacity 1s')).toEqual(['transitions margin-top'])
    expect(problems('.x', 'transition: background-color 1s, visibility 0s linear 1s')).toEqual([])
  })

  it('finds no transition on layout and no transition: all in src CSS', () => {
    const hits: string[] = []
    for (const file of cssFiles(join(HERE, 'src'))) {
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      const rule = /([^{}]+)\{([^{}]*)\}/g
      let m: RegExpExecArray | null
      while ((m = rule.exec(text))) {
        const line = text.slice(0, m.index + m[1].length).split('\n').length
        for (const p of problems(m[1].trim(), m[2])) hits.push(`${relative(HERE, file)}:${line} ${m[1].trim().slice(0, 60)} -> ${p}`)
      }
    }
    expect(hits).toEqual([])
  })
})

// A @keyframes name in src that site-kit or brand also defines silently
// replaces theirs everywhere (the last definition wins): site-kit's drop,
// page-in and thunk would then move with the site's curves.
describe('keyframes in src do not override site-kit or brand', () => {
  const names = (dir: string) =>
    new Set(cssFiles(dir).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1])))

  it('uses its own keyframe names', () => {
    const kit = new Set([...names(join(HERE, 'packages', 'site-kit', 'src')), ...names(join(HERE, 'packages', 'brand', 'src'))])
    expect(kit.has('drop')).toBe(true)
    const clashes = [...names(join(HERE, 'src'))].filter((n) => kit.has(n))
    expect(clashes).toEqual([])
  })
})
