import { afterEach, describe, expect, it, vi } from 'vitest'
import { installRollNumbers, readNumber, roll } from './rollNumbers'

afterEach(() => {
  document.body.innerHTML = ''
})

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('readNumber', () => {
  it('reads the number in a label', () => {
    expect(readNumber('2 personer')).toBe(2)
    expect(readNumber('1 245 kr')).toBe(1245)
    expect(readNumber('Totalt 1 245,50 kr')).toBe(1245.5)
    expect(readNumber('Välj antal')).toBeNull()
  })
})

describe('roll', () => {
  it('rolls up for a higher value, down for a lower, and not on the first read or the same value', () => {
    const el = document.createElement('span')
    el.textContent = '2 personer'
    expect(roll(el)).toBeNull()
    expect(el.dataset.roll).toBeUndefined()
    el.textContent = '3 personer'
    expect(roll(el)).toBe('up')
    expect(el.dataset.roll).toBe('up')
    el.textContent = '1 person'
    expect(roll(el)).toBe('down')
    expect(el.dataset.roll).toBe('down')
    expect(roll(el)).toBeNull()
  })
})

describe('installRollNumbers', () => {
  it('marks the party size when React changes its text, and leaves the text node in place', async () => {
    installRollNumbers()
    document.body.innerHTML = '<div class="party-stepper"><button class="combo"><span class="combo-value">2 personer</span></button></div>'
    await flush()
    const value = document.querySelector<HTMLElement>('.combo-value')!
    const text = value.firstChild!
    expect(value.dataset.roll).toBeUndefined()
    text.nodeValue = '3 personer'
    await flush()
    expect(value.dataset.roll).toBe('up')
    expect(value.firstChild).toBe(text)
    expect(value.textContent).toBe('3 personer')
  })
})

describe('roll restarts without forcing layout', () => {
  it('rewinds a running roll in the same direction instead of reading offsetWidth', () => {
    const el = document.createElement('span')
    const rewound: number[] = []
    const anim = { animationName: 'roll-up', currentTime: 120 as number | null, play: () => rewound.push(anim.currentTime ?? -1) }
    Object.defineProperty(el, 'getAnimations', { value: () => [anim] })
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
    el.textContent = '1'
    roll(el)
    el.textContent = '2'
    expect(roll(el)).toBe('up')
    el.textContent = '3'
    expect(roll(el)).toBe('up')
    expect(el.dataset.roll).toBe('up')
    expect(rewound).toEqual([0])
    expect(offset).not.toHaveBeenCalled()
    offset.mockRestore()
  })
})
