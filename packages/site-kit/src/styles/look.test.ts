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

/** Samma räkning som webbläsarens oklch(from färg max(l, min) c h). */
function liftOklch(hex: string, min: number): string {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = Math.max(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, min)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const x = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const y = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const z = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  return '#' + [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ]
    .map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
    .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0'))
    .join('')
}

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

  it('shows a quiet button by its fill, without an edge', () => {
    const quiet = rules(css('./buttons.css'), '.btn-secondary')
    expect(quiet).toMatch(/background: color-mix\(in srgb, var\(--ink\) 14%, var\(--surface\)\)/)
    expect(quiet).not.toMatch(/border: 1|box-shadow/)
  })

  it('keeps the default dark button at 3:1 against the card and its white label at 4.5:1', () => {
    const theme = css('./theme.css')
    const lum = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
    // Fyllningen räknas ur --accent (sajtens egen accent följer med), aldrig ur en fast färg.
    const lifts = [...theme.matchAll(/--cta: oklch\(from var\(--accent\) max\(l, ([0-9.]+)\) c h\)/g)].map((m) => Number(m[1]))
    expect(lifts).toHaveLength(2)
    expect(theme).not.toMatch(/--cta: var\(--tenant-accent-dark/)
    const accents = [...theme.matchAll(/--accent: var\(--tenant-accent-dark, (#[0-9a-f]{6})\)/g)].map((m) => m[1])
    expect(accents).toHaveLength(2)
    for (const lift of lifts) {
      for (const accent of accents) {
        const fill = liftOklch(accent, lift)
        expect(ratio(fill, '#221a1b')).toBeGreaterThanOrEqual(3)
        expect(ratio(fill, '#ffffff')).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('puts the catering picture left of the dish, not beside "Välj"', () => {
    expect(rules(css('./components.css'), '.catering-dishes .dish > .plate')).toMatch(/grid-column: 1;\s*grid-row: 1;/)
  })

  it('gives the gift card amounts a visible track and starts "Lämna kön" at the text', () => {
    const track = ".presentkort-page .bq-bar--tab[data-bq-glide='track']"
    expect(rules(css('../features/presentkort/presentkort.css'), track)).toMatch(/background: color-mix/)
    expect(rules(css('../features/ko/ko.css'), '.ko-page > .bq-bar--action')).toMatch(/justify-content: flex-start;\s*padding-inline: 0;\s*background: none;\s*box-shadow: none;/)
  })
})
