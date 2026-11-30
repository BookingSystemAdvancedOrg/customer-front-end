import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Owner 2026-11-30: buttons are flat. No light, glow or soft shadow under or
// around a button, no lift on hover. A button-like selector may only carry
// zero-blur shadows (1px inset hairlines, focus rings) and must not use the
// shared soft-shadow tokens. Card, dialog and glass-panel shadows stay.
// Paths from the package folder (vitest runs there).
const HERE = process.cwd()
const SKIP = new Set(['node_modules', 'dist', 'coverage', '.git', 'generated'])
const SELF = join(HERE, 'src', 'noButtonGlow.test.ts')
// What counts as a button here: the selector names a button-like control.
const BUTTONISH = /(btn|button|chip|pill|date-tile|action--|offer-submit|offer-tab|offer-peek|offer-close|checkout-next|order-mobile-bar|f3d-table-(top|body)|floor-svg-table|floor-legend-swatch|segmented|glide|\[data-glass=['"]?control)/i
// Selectors that look button-like but are not a control surface.
const EXEMPT = /(label-wrap|:focus|focus-visible|::picker|busy|--tab\[data-bq-glide='track'\]|data-glide='track')/i
const SOFT_TOKEN = /var\(--(bq-shadow-(sm|md|lg|pill|drop)|shadow(-lg)?|plate-shadow|card-shadow(-hi)?|lg-shadow|rail-shadow)\b/

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return []
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return cssFiles(path)
    return extname(name) === '.css' ? [path] : []
  })
}

/** Lengths of one shadow layer, in order, as numbers ("0 4px 10px -6px" -> [0, 4, 10, -6]). */
function lengths(layer: string): number[] {
  return (layer.replace(/(rgba?|hsla?|color-mix|var)\((?:[^()]|\([^()]*\))*\)/g, ' ').match(/-?\d*\.?\d+(?:px|rem|em)?(?=\s|$)/g) ?? []).map((n) => parseFloat(n))
}

function layers(value: string): string[] {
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
  return [...out, cur].map((s) => s.trim()).filter(Boolean)
}

function problems(selector: string, body: string): string[] {
  const found: string[] = []
  for (const decl of body.split(';')) {
    const m = /^\s*(box-shadow|filter|translate|transform)\s*:\s*([\s\S]+)$/.exec(decl)
    if (!m) continue
    const [, prop, rawValue] = m
    const value = rawValue.replace(/!important/, '').trim()
    if (prop === 'box-shadow') {
      if (SOFT_TOKEN.test(value)) found.push(`soft shadow token: ${value}`)
      for (const layer of layers(value)) {
        const [x = 0, y = 0, blur = 0] = lengths(layer)
        if (/^var\(/.test(layer)) continue
        if (blur !== 0 || (!/\binset\b/.test(layer) && (x !== 0 || y !== 0))) found.push(`glow or offset: ${layer}`)
      }
    } else if (prop === 'filter') {
      if (/drop-shadow\(/.test(value)) found.push(`drop-shadow: ${value}`)
    } else if (/:hover/.test(selector) && /(translateY\(\s*-|^\s*0\s+-\d)/.test(value)) {
      found.push(`lift on hover: ${prop}: ${value}`)
    }
  }
  return found
}

describe('buttons have no glow', () => {
  it('finds no soft shadow, drop-shadow or hover lift on a button selector', () => {
    const hits: string[] = []
    for (const file of cssFiles(join(HERE, 'src'))) {
      if (file === SELF) continue
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
      const rule = /([^{}]+)\{([^{}]*)\}/g
      let m: RegExpExecArray | null
      while ((m = rule.exec(text))) {
        const selectors = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' '))
        const hit = selectors.filter((s) => BUTTONISH.test(s) && !EXEMPT.test(s))
        if (!hit.length) continue
        const line = text.slice(0, m.index + m[1].length).split('\n').length
        for (const p of problems(hit.join(', '), m[2])) hits.push(`${relative(HERE, file)}:${line} ${hit[0]} -> ${p}`)
      }
    }
    expect(hits).toEqual([])
  })
})
