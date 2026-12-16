import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Utgångarna (useExit) väntar på att rutans egen animation tar slut. En
// sajts egen animation på panelen eller kortet (lika eller mer specifik och
// laddad senare) skulle annars vinna: ingen ny animation startar, rutan står
// still och tas bort först efter reservtiden. Därför har kitets regler för
// utgången och för "öppnad igen" `!important`.
const css = (file: string) => readFileSync(join(process.cwd(), 'src', 'styles', file), 'utf8')

function rule(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`)
  expect(start, `no rule for ${selector}`).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf('}', start))
}

it('the phone dish sheet slides down on exit with !important', () => {
  const source = css('components.css')
  const start = source.indexOf('@media (max-width: 600px) {\n  .dish-sheet-root.opening-hours-modal-root--closing')
  expect(start).toBeGreaterThan(-1)
  expect(source.slice(start, source.indexOf('}', start + 100))).toMatch(/animation: dish-sheet-down 200ms [^;]*!important;/)
})

describe('exit animations win over site CSS', () => {
  it.each([
    ['world.css', '.opening-hours-modal-root--closing .opening-hours-modal-backdrop', 'modal-fade-out'],
    ['world.css', '.opening-hours-modal-root--closing .opening-hours-modal-panel', 'drop-out'],
    ['offer.css', '.offer-card--closing', 'offer-out'],
    ['components.css', '.dish-sheet-root.opening-hours-modal-root--closing .opening-hours-modal-backdrop', 'modal-fade-out'],
    ['components.css', '.dish-sheet-root.opening-hours-modal-root--closing .opening-hours-modal-panel.dish-sheet', 'modal-fade-out'],
  ])('%s %s plays %s with !important', (file, selector, name) => {
    expect(rule(css(file), selector)).toMatch(new RegExp(`animation: ${name} [^;]*!important;`))
  })

  it.each([
    ['world.css', '.opening-hours-modal-root--resumed .opening-hours-modal-panel'],
    ['offer.css', '.offer-card--resumed'],
  ])('%s %s keeps still with !important', (file, selector) => {
    expect(rule(css(file), selector)).toContain('animation: none !important;')
  })
})
