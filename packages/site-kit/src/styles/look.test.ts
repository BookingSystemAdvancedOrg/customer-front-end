// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Faults seen on the deployed site with 0.15.0. A site only has the kit's CSS plus its own, so the kit must hold alone.
const css = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const world = css('./world.css')
/** Declarations of every rule whose selector list has exactly this selector. */
const rules = (source: string, selector: string) =>
  [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, s]) => s.split(',').some((one) => one.trim() === selector))
    .map(([, , body]) => body)
    .join('\n')

describe('kit look', () => {
  it('draws a box only around the page\'s own hint, never around a hint in a card', () => {
    expect(rules(world, '.order-hint')).not.toMatch(/border|background/)
    expect(rules(world, '.page > .order-hint')).toMatch(/border: 1\.5px dashed/)
  })

  it('shows the tick of a finished step in dark mode (paper stays light there, as the ink)', () => {
    expect(rules(world, '.flow-step.is-done .flow-no')).toMatch(/color: var\(--surface\)/)
  })

  it('has one gap between the number and the name of the current step on phones, also on the first step', () => {
    // Step one keeps the row's 8 px gap; the others lost it and get a margin instead. Both on step one made 16 px.
    expect(rules(world, '.flow-step + .flow-step')).toMatch(/gap: 0/)
    expect(rules(world, '.flow-step + .flow-step.is-current .flow-no')).toMatch(/margin-inline-end: 8px/)
    expect(rules(world, '.flow-step.is-current .flow-no')).not.toMatch(/margin/)
  })

  it('stops the booking steps under the sticky header when the page glides to them', () => {
    for (const s of ['.page-head', '.booking-step', '.booking-confirm-tables']) {
      expect(rules(world, s), s).toMatch(/scroll-margin-top: calc\(var\(--header-h\) \+ 12px\)/)
    }
  })

  it('keeps a booking error off the edge of its field', () => {
    expect(rules(css('./order-table.css'), '.field-error')).toMatch(/margin: -10px/)
    expect(rules(world, '.booking-cell .field-error')).toMatch(/margin: 0;/)
  })

  it('lets one long word in a legal heading fit at 320 px', () => {
    expect(rules(world, '.page-prose h1')).toMatch(/font-size: clamp\([^;]*8\.2vw/)
  })

  it('wraps the gift card amounts after the width of the form, not of the screen (a site can have a narrow panel)', () => {
    const gift = css('../features/presentkort/presentkort.css')
    expect(rules(gift, '.gift-main')).toMatch(/container-type: inline-size/)
    expect(gift).toMatch(/@container \(max-width: 520px\) \{\s*\.gift-main \.bq-bar--tab\[data-bq-glide='track'\] \{\s*flex-wrap: wrap/)
  })

  it('keeps the catering form and its dish names inside their card at 320 px', () => {
    expect(rules(css('./components.css'), '.catering-details')).toMatch(/grid-template-columns: minmax\(0, 1fr\)/)
    expect(css('./catering.css')).toMatch(/@media \(max-width: 359px\) \{[\s\S]*?> \.plate \{\s*display: none;\s*\}\s*[^{}]*> \.dish-text \{\s*grid-column: 1/)
  })

  it('uses the red that has a dark version for stamps and the hold clock', () => {
    for (const s of ['.booking-status', '.hold-banner.urgent .hold-clock']) {
      expect(rules(world, s), s).toMatch(/color: var\(--danger\)/)
      expect(rules(world, s), s).not.toMatch(/--ink-red/)
    }
  })
})
