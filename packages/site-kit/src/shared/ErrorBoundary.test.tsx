import { Suspense, lazy } from 'react'
import type { ComponentType } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

const missing = () => Promise.reject<{ default: ComponentType }>(new TypeError('Failed to fetch dynamically imported module'))

function renderSite(start: string) {
  const Broken = lazy(missing)
  return render(
    <MemoryRouter initialEntries={[start]}>
      <nav><Link to="/trasig">Trasig</Link><Link to="/hel">Hel</Link></nav>
      <ErrorBoundary>
        <Suspense fallback={<p>Hämtar</p>}>
          <Routes>
            <Route path="trasig" element={<Broken />} />
            <Route path="hel" element={<p>Sidan syns</p>} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </MemoryRouter>,
  )
}

const reload = vi.fn()

beforeEach(() => {
  // React skriver det fångade felet i konsolen.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  reload.mockReset()
  vi.stubGlobal('location', { ...window.location, reload })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('a missing chunk: a message for screen readers and a reload button that works from the keyboard', async () => {
    const user = userEvent.setup()
    renderSite('/trasig')
    expect(await screen.findByRole('alert')).toHaveTextContent('Sidan kunde inte visasLadda om sidan och försök igen.')
    expect(screen.getByRole('link', { name: 'Hel' })).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
    await user.tab()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Ladda om' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('shows the next page the guest opens, and catches one that is missing there too', async () => {
    const user = userEvent.setup()
    renderSite('/trasig')
    await screen.findByRole('alert')
    await user.click(screen.getByRole('link', { name: 'Hel' }))
    expect(await screen.findByText('Sidan syns')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByRole('link', { name: 'Trasig' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sidan kunde inte visas')
  })
})
