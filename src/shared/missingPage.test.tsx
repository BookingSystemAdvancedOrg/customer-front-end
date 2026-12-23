import { lazy } from 'react'
import type { ComponentType } from 'react'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { SiteProvider } from '@booqy/site-kit'
import { json, siteConfig } from '@booqy/site-kit/testing'
import { CustomerLayout } from './CustomerLayout'

const Missing = lazy(() => Promise.reject<{ default: ComponentType }>(new TypeError('Failed to fetch dynamically imported module')))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('a page that cannot be fetched after a new version shows a message inside the layout, not a blank site', async () => {
  // React skriver det fångade felet i konsolen.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  window.history.replaceState(null, '', '/?restaurang=testkrogen')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/site-config') ? json(siteConfig()) : json({ items: [] }))))
  render(
    <MemoryRouter>
      <SiteProvider>
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route index element={<Missing />} />
          </Route>
        </Routes>
      </SiteProvider>
    </MemoryRouter>,
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('Sidan kunde inte visasLadda om sidan och försök igen.')
  expect(screen.getByRole('button', { name: 'Ladda om' })).toBeInTheDocument()
  expect(screen.getByRole('contentinfo')).toBeInTheDocument()
})
