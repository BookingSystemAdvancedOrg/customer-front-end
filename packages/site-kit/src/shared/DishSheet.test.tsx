import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureSiteKit } from '../config'
import { DishSheet } from './DishSheet'

function Harness({ imageKey = null, withFoot = true }: { imageKey?: string | null; withFoot?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Öppna</button>
      {open && (
        <DishSheet name="Lasagne" description={'Hemlagad\nmed bechamel'} imageKey={imageKey} imageFocus={{ x: 20, y: 80 }}
          allergens={['milk', 'gluten']} dietary={['vegetarian']} priceText="95 kr" onClose={() => setOpen(false)}>
          {withFoot && <button type="button">Klar</button>}
        </DishSheet>
      )}
    </>
  )
}

afterEach(() => configureSiteKit({ menuImageBaseUrl: '' }))

describe('DishSheet', () => {
  it('moves focus in, keeps Tab inside and gives focus back on Escape', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Öppna' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Lasagne' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    const close = screen.getByRole('button', { name: 'Stäng' })
    expect(close).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Klar' })).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Klar' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('locks the page scroll while open and restores it on close', async () => {
    const user = userEvent.setup()
    document.documentElement.style.overflow = 'auto'
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    expect(document.documentElement.style.overflow).toBe('hidden')
    await user.click(screen.getByRole('button', { name: 'Stäng' }))
    expect(document.documentElement.style.overflow).toBe('auto')
    document.documentElement.style.overflow = ''
  })

  it('without an image shows the plate with the first letter, and the whole text', async () => {
    const user = userEvent.setup()
    configureSiteKit({ menuImageBaseUrl: 'https://cdn.test/' })
    render(<Harness withFoot={false} />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('img')).toBeNull()
    expect(dialog.querySelector('.plate-initial')).toHaveTextContent('L')
    expect(dialog).toHaveTextContent('Hemlagad')
    expect(screen.getByText('Vegetarisk')).toBeInTheDocument()
    expect(screen.getByText('Innehåller: Mjölk, Gluten')).toBeInTheDocument()
    expect(screen.getByText('95 kr')).toBeInTheDocument()
    expect(dialog.querySelector('.dish-sheet-foot')).toBeNull()
  })

  it('shows the photo at its focus point when the dish has one', async () => {
    const user = userEvent.setup()
    configureSiteKit({ menuImageBaseUrl: 'https://cdn.test/' })
    render(<Harness imageKey="menu-images/t/l/menu/lasagne.webp" />)
    await user.click(screen.getByRole('button', { name: 'Öppna' }))
    const img = screen.getByRole('img', { name: 'Lasagne' })
    expect(img).toHaveAttribute('src', 'https://cdn.test/menu-images/t/l/menu/lasagne.webp')
    expect(img.style.objectPosition).toBe('20% 80%')
  })
})

describe('DishSheet without a price (catering)', () => {
  it('renders no price line when priceText is left out, and the price as before when given', () => {
    const { unmount } = render(<DishSheet name="Oxfilé" onClose={() => {}} />)
    expect(document.querySelector('.dish-sheet-price')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Oxfilé' })).not.toHaveTextContent(/kr/)
    unmount()
    render(<DishSheet name="Oxfilé" priceText="185 kr" onClose={() => {}} />)
    expect(document.querySelector('.dish-sheet-price')).toHaveTextContent('185 kr')
  })
})

describe('DishSheet exit', () => {
  function Exiting() {
    const [open, setOpen] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setOpen((o) => !o)}>Växla</button>
        <DishSheet open={open} name="Lasagne" onClose={() => setOpen(false)} />
      </>
    )
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('stays as an inert closing sheet until its animation ends, then is removed', () => {
    render(<Exiting />)
    const root = document.querySelector('.dish-sheet-root')!
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    expect(root).toHaveClass('opening-hours-modal-root--closing')
    expect(root).toHaveAttribute('inert')
    fireEvent.animationEnd(screen.getByRole('dialog', { hidden: true }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
  })

  it('is removed after the fallback time when no animation runs', () => {
    vi.useFakeTimers()
    render(<Exiting />)
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    expect(document.querySelector('.dish-sheet-root')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(320) })
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
  })

  it('gives focus back to the opener when the exit starts, and Escape closes once', () => {
    const onClose = vi.fn()
    function Once() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Öppna</button>
          <DishSheet open={open} name="Lasagne" onClose={() => { onClose(); setOpen(false) }} />
        </>
      )
    }
    render(<Once />)
    const opener = screen.getByRole('button', { name: 'Öppna' })
    opener.focus()
    fireEvent.click(opener)
    expect(screen.getByRole('button', { name: 'Stäng' })).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(opener).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('reopening during the exit keeps the sheet still (resumed)', () => {
    render(<Exiting />)
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    fireEvent.click(screen.getByRole('button', { name: 'Växla' }))
    const root = document.querySelector('.dish-sheet-root')!
    expect(root).not.toHaveClass('opening-hours-modal-root--closing')
    expect(root).toHaveClass('opening-hours-modal-root--resumed')
    expect(root).not.toHaveAttribute('inert')
  })

  it('opening again after the exit has finished plays a normal open: not resumed, focus in, Escape closes', () => {
    render(<Exiting />)
    const toggle = screen.getByRole('button', { name: 'Växla' })
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    fireEvent.animationEnd(screen.getByRole('dialog', { hidden: true }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
    toggle.focus()
    fireEvent.click(toggle)
    const root = document.querySelector('.dish-sheet-root')!
    expect(root).not.toHaveClass('opening-hours-modal-root--resumed')
    expect(root).not.toHaveClass('opening-hours-modal-root--closing')
    expect(root).not.toHaveAttribute('inert')
    expect(screen.getByRole('button', { name: 'Stäng' })).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(toggle).toHaveFocus()
    expect(document.querySelector('.dish-sheet-root')).toHaveClass('opening-hours-modal-root--closing')
  })

  it('closes at once with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }))
    render(<Exiting />)
    fireEvent.click(screen.getByRole('button', { name: 'Stäng' }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
  })
})
