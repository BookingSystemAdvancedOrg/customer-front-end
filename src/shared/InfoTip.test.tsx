import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InfoTip } from './InfoTip'

describe('InfoTip', () => {
  it('opens on a tap and closes on a tap outside it (iOS does not focus the button, so blur never comes)', () => {
    render(
      <>
        <InfoTip label="Varför?">Förklaringen</InfoTip>
        <textarea aria-label="Meddelande" />
      </>,
    )
    const btn = screen.getByRole('button', { name: 'Varför?' })
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    // ett tryck i tipset självt stänger inte
    fireEvent.pointerDown(screen.getByRole('tooltip'))
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Meddelande' }))
    expect(btn).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Esc and on a second tap', () => {
    render(<InfoTip>Förklaringen</InfoTip>)
    const btn = screen.getByRole('button', { name: 'Mer information' })
    fireEvent.click(btn)
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'false')
  })
})
