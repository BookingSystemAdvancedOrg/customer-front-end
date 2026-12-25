// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GLASS_REGISTRY } from './shared/glass'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const look = read('./booqy-look.css')
const rules = [...look.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector, body }))

/** Every selector in the glass registry, as one text. */
const registered = JSON.stringify(GLASS_REGISTRY)

describe('white paper is never glass', () => {
  it.each(['.offer-ticket', '.booking-confirmation', '.hold-banner', '.contact-hours'])('%s has no lens and no glass background', (name) => {
    expect(registered).not.toContain(name)
    const glass = rules.filter((r) => r.selector.includes(name) && /background(-color)?:[^;]*--glass/.test(r.body))
    expect(glass).toEqual([])
  })
})

describe('text is read on nearly solid surfaces', () => {
  const READING = ['.menu', '.order-menu', '.order-cart', '.booking-step', '.catering-details', '.catering-request > section', '.page-prose', '.contact-card', '.checkout', '.site-footer']

  it.each([['light', '', '0.95'], ['dark', ":root[data-theme='dark'] ", '0.94']])('%s: centre veil and tone before the lens', (_, prefix, alpha) => {
    const covers = (selector: string) => selector.trim().startsWith(`${prefix}.site :is(`) && READING.every((name) => selector.includes(name))
    // [data-glass] in the selector: it has to beat the variant's own [data-glass='panel'] value.
    const veil = rules.find((r) => covers(r.selector) && r.selector.trim().endsWith('[data-glass]'))
    expect(veil?.body).toContain(`--lg-veil-center: ${alpha};`)
    const tone = rules.find((r) => covers(r.selector) && !r.selector.includes('[data-glass]'))
    expect(tone?.body).toMatch(new RegExp(`--glass-text-bg: rgb\\([^;]* / ${alpha}\\);`))
  })

  it('cards with their own text use the solid surface and one line', () => {
    for (const name of ['.evenemang-item', '.evenemang-date', '.evenemang-type', '.catering-offer', '.booking-summary']) {
      const own = rules.filter((r) => r.selector.split(',').some((part) => part.trim() === `.site ${name}`))
      expect(own.some((r) => r.body.includes('background: var(--surface)') && r.body.includes('border: 1px solid var(--line)')), name).toBe(true)
      expect(own.some((r) => r.body.includes('--glass-fill')), name).toBe(false)
    }
  })
})

describe('focus and error state', () => {
  it('rings in ink everywhere, with no light override for header, hero or footer', () => {
    const ring = rules.find((r) => r.selector.includes(':root :focus-visible:not('))
    expect(ring?.body).toContain('outline: 2px solid var(--ink)')
    for (const css of [look, read('./site.css')]) expect(css).not.toMatch(/\.site-(header|footer) :focus-visible|\.home-hero :focus-visible/)
  })

  it('a faulty field stays red while it has focus', () => {
    const focus = rules.findIndex((r) => r.selector.includes('textarea):focus') && r.body.includes('--field-ring'))
    const faulty = rules.findIndex((r) => r.selector.includes("textarea)[aria-invalid='true']:focus"))
    expect(focus).toBeGreaterThan(-1)
    expect(faulty).toBeGreaterThan(focus)
    expect(rules[faulty].body).toContain('border-color: var(--danger)')
    expect(rules[faulty].body).toMatch(/0 0 0 3px color-mix\(in srgb, var\(--danger\) 25%/)
  })
})
