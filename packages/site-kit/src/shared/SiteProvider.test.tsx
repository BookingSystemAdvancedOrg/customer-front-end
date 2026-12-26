import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SiteProvider } from './SiteProvider'
import { useSite } from './SiteContext'
import type { SiteConfig } from './site'
import { json, siteConfig } from '../test/siteData'

function Name() {
  const { config, location } = useSite()
  return <p>{config.tenant.name} / {location.locationId}</p>
}

function renderSite() {
  return render(
    <MemoryRouter>
      <SiteProvider>
        <Name />
      </SiteProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

describe('SiteProvider', () => {
  it('loads the restaurant for ?restaurang= and hands it to the site', async () => {
    window.history.replaceState(null, '', '/?restaurang=testkrogen')
    const fetchMock = vi.fn(async (_url: string) => json(siteConfig()))
    vi.stubGlobal('fetch', fetchMock)

    renderSite()

    expect(await screen.findByText('Testkrogen / loc-1')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.test/site-config?slug=testkrogen')
    expect(document.title).toBe('Testkrogen')
  })

  it('an unknown or suspended restaurant shows a neutral page, nothing else', async () => {
    window.history.replaceState(null, '', '/?restaurang=nobody')
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'not found' }, 404)))

    renderSite()

    expect(await screen.findByRole('heading', { name: 'Sidan är inte tillgänglig' })).toBeInTheDocument()
    expect(screen.queryByText(/Testkrogen/)).not.toBeInTheDocument()
  })

  it('a network error offers a retry instead of another restaurant', async () => {
    window.history.replaceState(null, '', '/?restaurang=testkrogen')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))

    renderSite()

    expect(await screen.findByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
  })
})

describe('SiteProvider and the site language', () => {
  afterEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('lang')
    document.documentElement.removeAttribute('dir')
  })

  it('translates the page after the restaurant is known, keeping its name', async () => {
    window.history.replaceState(null, '', '/?restaurang=testkrogen&lang=en')
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/site-config')) return json(siteConfig())
      const body = JSON.parse(String(init?.body)) as { texts: string[] }
      return json({ lang: 'en', texts: body.texts.map((t) => `EN ${t}`) })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter>
        <SiteProvider>
          <p>Välkommen</p>
        </SiteProvider>
      </MemoryRouter>,
    )
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(await screen.findByText('EN Välkommen')).toBeInTheDocument()
    const calls = fetchMock.mock.calls.map((c) => c[0])
    expect(calls[0]).toContain('/site-config')
    const translate = fetchMock.mock.calls.find((c) => c[0] === 'https://api.test/translate')!
    const body = JSON.parse(String(translate[1]?.body)) as { slug: string; keep: string[] }
    expect(body.slug).toBe('testkrogen')
    expect(body.keep).toContain('Testkrogen')
  })
})

describe('SiteProvider: a title per page and a description', () => {
  afterEach(() => {
    // Unmount first: React removes its own <title> itself.
    cleanup()
    document.head.querySelectorAll('title, meta[name="description"]').forEach((el) => el.remove())
  })

  function open(children: React.ReactNode, config: SiteConfig = siteConfig(), path = '/') {
    window.history.replaceState(null, '', '/?restaurang=testkrogen')
    vi.stubGlobal('fetch', vi.fn(async () => json(config)))
    return render(
      <MemoryRouter initialEntries={[path]}>
        <SiteProvider>{children}</SiteProvider>
      </MemoryRouter>,
    )
  }
  const description = () => document.querySelector('meta[name="description"]')?.getAttribute('content')

  it('names the page in the title and follows the guest around', async () => {
    const user = userEvent.setup()
    open(<><Link to="/presentkort/saldo">saldo</Link><Link to="/">start</Link></>, siteConfig(), '/boka-bord')
    await waitFor(() => expect(document.title).toBe('Boka bord - Testkrogen'))
    await user.click(screen.getByRole('link', { name: 'saldo' }))
    expect(document.title).toBe('Saldo på presentkort - Testkrogen')
    await user.click(screen.getByRole('link', { name: 'start' }))
    expect(document.title).toBe('Testkrogen')
  })

  it('describes the restaurant from its plan, or with its own tagline', async () => {
    const config = siteConfig({ features: { reservations: true, ordering: false } })
    delete config.tenant.branding.tagline
    const first = open(<p>sida</p>, config)
    await waitFor(() => expect(description()).toBe('Se menyn och boka bord hos Testkrogen.'))
    first.unmount()
    document.querySelector('meta[name="description"]')!.remove()
    config.tenant.branding.tagline = 'Vedeldad pizza'
    open(<p>sida</p>, config)
    await waitFor(() => expect(description()).toBe('Testkrogen: Vedeldad pizza'))
  })

  it('gives each page its own description, and the start page the general one', async () => {
    const user = userEvent.setup()
    open(<><Link to="/meny">meny</Link><Link to="/">start</Link></>, siteConfig(), '/boka-bord')
    await waitFor(() => expect(description()).toBe('Välj dag, tid och bord och boka direkt hos Testkrogen.'))
    await user.click(screen.getByRole('link', { name: 'meny' }))
    expect(description()).toBe('Se menyn med rätter, priser och allergener hos Testkrogen.')
    await user.click(screen.getByRole('link', { name: 'start' }))
    expect(description()).toMatch(/Testkrogen/)
    expect(description()).not.toMatch(/allergener/)
    expect(document.querySelectorAll('meta[name="description"]')).toHaveLength(1)
  })

  it('leaves a site with its own SEO effect alone', async () => {
    const user = userEvent.setup()
    function OwnSeo() {
      useEffect(() => {
        document.title = 'Egen titel'
        const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
          ?? document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'description' }))
        meta.content = 'Egen text'
      }, [])
      return <Link to="/boka-bord">boka</Link>
    }
    open(<OwnSeo />)
    await user.click(await screen.findByRole('link', { name: 'boka' }))
    expect(document.title).toBe('Egen titel')
    expect(description()).toBe('Egen text')
    expect(document.querySelectorAll('meta[name="description"]')).toHaveLength(1)
  })

  it('leaves a site that renders its own <title> alone, also on the next page', async () => {
    const user = userEvent.setup()
    open(<><title>Sajtens egen</title><Link to="/meny">meny</Link></>, siteConfig(), '/boka-bord')
    await user.click(await screen.findByRole('link', { name: 'meny' }))
    expect(document.title).toBe('Sajtens egen')
  })
})
