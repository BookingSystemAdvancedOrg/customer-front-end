import { afterEach, describe, expect, it, vi } from 'vitest'
import { markScrollEnd, revealNextStep } from './flowMotion'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function sized(el: HTMLElement, scrollWidth: number, clientWidth: number, scrollLeft = 0) {
  Object.defineProperty(el, 'scrollWidth', { value: scrollWidth, configurable: true })
  Object.defineProperty(el, 'clientWidth', { value: clientWidth, configurable: true })
  el.scrollLeft = scrollLeft
}

describe('markScrollEnd', () => {
  it('says the date row can scroll on until the last day is in view', () => {
    const row = document.createElement('div')
    sized(row, 900, 400, 0)
    markScrollEnd(row)
    expect(row.dataset.scrollEnd).toBe('false')
    sized(row, 900, 400, 500)
    markScrollEnd(row)
    expect(row.dataset.scrollEnd).toBe('true')
    sized(row, 400, 400, 0)
    markScrollEnd(row)
    expect(row.dataset.scrollEnd).toBe('true')
  })
})

describe('revealNextStep', () => {
  it('scrolls the next receipt into view only when it is below the window', () => {
    document.body.innerHTML = '<form class="booking"><section class="booking-step"><button id="d">14</button></section><p></p><section class="booking-step" id="next"></section></form>'
    const next = document.getElementById('next')!
    const scroll = vi.fn()
    next.scrollIntoView = scroll
    vi.spyOn(next, 'getBoundingClientRect').mockReturnValue({ top: window.innerHeight + 20 } as DOMRect)
    revealNextStep(document.getElementById('d')!)
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' })

    scroll.mockClear()
    vi.spyOn(next, 'getBoundingClientRect').mockReturnValue({ top: 100 } as DOMRect)
    revealNextStep(document.getElementById('d')!)
    expect(scroll).not.toHaveBeenCalled()
  })
})
