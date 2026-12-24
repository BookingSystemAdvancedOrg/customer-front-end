import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

// The strip at the top is always in the page: a wave that keeps moving while nothing runs costs battery.
beforeEach(() => {
  const style = document.createElement('style')
  style.textContent = readFileSync(join(process.cwd(), 'src/styles/bar.css'), 'utf8')
  document.head.append(style)
})

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
})

function waveAnimation(phase: string): string {
  document.body.innerHTML = `<div class="bq-bar bq-bar--busy bq-bar--is-${phase}"><i class="bq-bar__fill"><i class="bq-bar__wave"></i></i></div>`
  // jsdom keeps the shorthand and does not split it into animation-name.
  return getComputedStyle(document.querySelector('.bq-bar__wave')!).animation
}

it('the wave stands still while the bar is idle and moves while it is busy or done', () => {
  expect(waveAnimation('idle')).toBe('none')
  expect(waveAnimation('busy')).toContain('bq-busy-wave')
  expect(waveAnimation('done')).toContain('bq-busy-wave')
})
