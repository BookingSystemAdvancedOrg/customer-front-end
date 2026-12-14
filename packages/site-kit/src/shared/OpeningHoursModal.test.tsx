import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpeningHoursModal } from './OpeningHoursModal'
import { WithSite } from '../test/siteFixture'
import { siteConfig } from '../test/siteData'

function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Öppet nu</button>
      <a href="/meny">Meny</a>
      <OpeningHoursModal open={open} onClose={() => setOpen(false)} />
    </>
  )
}

function reduceMotion() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }))
}

afterEach(() => vi.unstubAllGlobals())

describe('OpeningHoursModal', () => {
  it('lists upcoming special days under the weekly hours', () => {
    const config = siteConfig()
    config.locations[0].specialDays = [{ date: '2026-12-24', kind: 'closed', note: 'Julafton' }]
    render(<WithSite config={config}><OpeningHoursModal open onClose={() => {}} /></WithSite>)
    expect(screen.getByRole('heading', { name: 'Avvikande öppettider' })).toBeInTheDocument()
    expect(screen.getByText('Stängt (Julafton)')).toBeInTheDocument()
  })

  it('shows no special section without special days', () => {
    render(<WithSite><OpeningHoursModal open onClose={() => {}} /></WithSite>)
    expect(screen.queryByRole('heading', { name: 'Avvikande öppettider' })).toBeNull()
  })

  it('moves focus into the dialog, keeps Tab inside and returns focus to the opener', async () => {
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    const opener = screen.getByRole('button', { name: 'Öppet nu' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog')
    const close = dialog.querySelector('button')!
    expect(close).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(close).toHaveFocus()
    await user.keyboard('{Escape}')
    // Fokus tillbaka med en gång, medan rutan spelar sin utgång.
    expect(opener).toHaveFocus()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })

  it('plays an exit before it unmounts, and only the panel animation ends it', async () => {
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    await user.click(screen.getByRole('button', { name: 'Öppet nu' }))
    await user.click(screen.getAllByRole('button', { name: 'Stäng öppettider' })[1])
    const root = document.querySelector('.opening-hours-modal-root')!
    expect(root).toHaveClass('opening-hours-modal-root--closing')
    expect(root).toHaveAttribute('inert')
    const panel = screen.getByRole('dialog', { hidden: true })
    fireEvent.animationEnd(panel.querySelector('button')!)
    expect(document.querySelector('.opening-hours-modal-root')).not.toBeNull()
    fireEvent.animationEnd(panel)
    expect(document.querySelector('.opening-hours-modal-root')).toBeNull()
  })

  it('unmounts after the fallback when no animation runs', async () => {
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    await user.click(screen.getByRole('button', { name: 'Öppet nu' }))
    await user.keyboard('{Escape}')
    expect(document.querySelector('.opening-hours-modal-root--closing')).not.toBeNull()
    await waitFor(() => expect(document.querySelector('.opening-hours-modal-root')).toBeNull(), { timeout: 1000 })
  })

  it('closes at once with reduced motion', async () => {
    reduceMotion()
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    const opener = screen.getByRole('button', { name: 'Öppet nu' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(document.querySelector('.opening-hours-modal-root')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('opens again when reopened during the exit', async () => {
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    const opener = screen.getByRole('button', { name: 'Öppet nu' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(document.querySelector('.opening-hours-modal-root--closing')).not.toBeNull()
    await user.click(opener)
    const root = document.querySelector('.opening-hours-modal-root')!
    expect(root).not.toHaveClass('opening-hours-modal-root--closing')
    expect(root).not.toHaveAttribute('inert')
    // Står kvar i stället för att spela öppningen från början.
    expect(root).toHaveClass('opening-hours-modal-root--resumed')
    expect(screen.getByRole('dialog').querySelector('button')).toHaveFocus()
    await new Promise((r) => setTimeout(r, 400))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // Nästa stängning spelar utgången igen, och en ny öppning är vanlig.
    await user.keyboard('{Escape}')
    expect(root).toHaveClass('opening-hours-modal-root--closing')
    expect(root).not.toHaveClass('opening-hours-modal-root--resumed')
    fireEvent.animationEnd(root.querySelector('.opening-hours-modal-panel')!)
    expect(document.querySelector('.opening-hours-modal-root')).toBeNull()
    await user.click(opener)
    expect(document.querySelector('.opening-hours-modal-root')).not.toHaveClass('opening-hours-modal-root--resumed')
  })

  it('a plain open plays the entry (no resumed class)', async () => {
    const user = userEvent.setup()
    render(<WithSite><Harness /></WithSite>)
    await user.click(screen.getByRole('button', { name: 'Öppet nu' }))
    expect(document.querySelector('.opening-hours-modal-root')).not.toHaveClass('opening-hours-modal-root--resumed')
  })
})
