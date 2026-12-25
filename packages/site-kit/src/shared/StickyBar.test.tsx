import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StickyBar } from './StickyBar'

const phone = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches, addEventListener() {}, removeEventListener() {} }))
afterEach(() => vi.unstubAllGlobals())

describe('StickyBar', () => {
  it('shows on a narrow screen only while none of its targets is in view', () => {
    let tell: (seen: boolean) => void = () => {}
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: (e: { target: Element; isIntersecting: boolean }[]) => void) {
        tell = (seen) => cb([{ target, isIntersecting: seen }])
      }
      observe() {}
      disconnect() {}
    })
    phone(true)
    const target = document.createElement('div')
    render(<StickyBar targets={[target]}><button type="button">Nästa</button></StickyBar>)
    expect(screen.queryByRole('button', { name: 'Nästa' })).toBeNull()
    act(() => tell(false))
    expect(screen.getByRole('button', { name: 'Nästa' })).toBeInTheDocument()
    act(() => tell(true))
    expect(screen.queryByRole('button', { name: 'Nästa' })).toBeNull()
  })

  it('never shows on a wide screen', () => {
    phone(false)
    render(<StickyBar targets={[document.createElement('div')]}><button type="button">Nästa</button></StickyBar>)
    expect(screen.queryByRole('button', { name: 'Nästa' })).toBeNull()
  })
})
