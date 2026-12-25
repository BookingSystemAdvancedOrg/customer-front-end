import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { siteConfig, WithSite } from '@booqy/site-kit/testing'
import KontaktPage from './KontaktPage'

type Change = { location?: object; features?: object; contactPhone?: null; contactEmail?: null }

function show({ location, features, ...legal }: Change = {}) {
  const base = siteConfig()
  const config = {
    ...base,
    tenant: { ...base.tenant, features: { ...base.tenant.features, ...features } },
    legal: { ...base.legal, ...legal },
    locations: [{ ...base.locations[0], ...location }],
  }
  return render(<WithSite config={config as typeof base}><KontaktPage /></WithSite>)
}

function clipboard(writeText: (() => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: writeText && { writeText }, configurable: true })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('KontaktPage', () => {
  it('calls, mails and finds the way with one press each, and has no form', () => {
    show({ location: { phoneNumber: '+46812345678', email: 'city@testkrogen.se', address: 'Gatan 1, 111 22 Stockholm' } })
    expect(screen.getByRole('heading', { level: 1, name: 'Kontakt' })).toBeInTheDocument()
    expect(document.querySelector('form')).toBeNull()

    const call = screen.getByRole('link', { name: /^Ring/ })
    expect(call).toHaveAttribute('href', 'tel:+46812345678')
    expect(call).toHaveClass('action--primary')
    const mail = screen.getByRole('link', { name: /^Mejla/ })
    expect(mail).toHaveAttribute('href', `mailto:city@testkrogen.se?subject=${encodeURIComponent('Fråga till Testkrogen')}`)
    expect(mail).not.toHaveClass('action--primary')
    const way = screen.getByRole('link', { name: /^Hitta hit/ })
    expect(way).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Gatan 1, 111 22 Stockholm')}`)
    expect(way).toHaveAttribute('target', '_blank')
    expect(way).toHaveAttribute('rel', 'noopener')
  })

  it('leaves out what is missing and fills the mail button when there is no phone', () => {
    show({ location: { phoneNumber: undefined, email: 'city@testkrogen.se', address: undefined }, contactPhone: null, features: { reservations: false } })
    expect(screen.queryByRole('link', { name: /^Ring/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /^Hitta hit/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Boka bord' })).toBeNull()
    expect(screen.getByRole('link', { name: /^Mejla/ })).toHaveClass('action--primary')
  })

  it('says so when there is nothing to contact', () => {
    show({ location: { phoneNumber: undefined, email: undefined, address: undefined }, contactPhone: null, contactEmail: null })
    expect(screen.getByText('Kontaktuppgifter saknas just nu.')).toBeInTheDocument()
  })

  it('marks today among the opening hours, with a special day before the weekly hours', () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00+01:00'), toFake: ['Date'] })
    show({ location: { timezone: 'Europe/Stockholm', businessHours: { thursday: [{ opensAt: '11:00', closesAt: '22:00' }], friday: [{ opensAt: '11:00', closesAt: '23:00' }] }, specialDays: [{ date: '2026-12-24', kind: 'closed', note: 'Julafton' }] } })
    const rows = screen.getAllByRole('row')
    expect(rows).toHaveLength(8)
    const marked = rows.filter((row) => row.getAttribute('aria-current') === 'date')
    expect(marked.map((row) => row.textContent)).toEqual(['TorStängt (Julafton)', expect.stringMatching(/24 dec.*Stängt \(Julafton\)/)])
    expect(within(rows[4]).getByRole('cell')).toHaveTextContent('11:00-23:00')
    expect(within(rows[0]).getByRole('cell')).toHaveTextContent('Stängt')
  })

  it.each([
    ['fully booked online for a while', { kind: 'hours', intervals: [{ opensAt: '11:00', closesAt: '17:00' }], closedIntervals: [{ opensAt: '17:00', closesAt: '20:00' }] }, 'Fullbokat 17:00-20:00'],
    ['fully booked online all day', { kind: 'closed', closedIntervals: [{ opensAt: '11:00', closesAt: '22:00' }] }, 'Fullbokat'],
    ['closed for online booking', { kind: 'no_online' }, 'Vanliga tider, ingen onlinebokning'],
  ])('keeps the hours of today when the restaurant is open but %s', (_, special, text) => {
    vi.useFakeTimers({ now: new Date('2026-11-19T12:00:00+01:00'), toFake: ['Date'] })
    show({ location: { timezone: 'Europe/Stockholm', businessHours: { thursday: [{ opensAt: '11:00', closesAt: '22:00' }] }, specialDays: [{ date: '2026-11-19', ...special }] } })
    const today = screen.getAllByRole('row').filter((row) => row.getAttribute('aria-current') === 'date')
    expect(today[0]).toHaveTextContent('Tor11:00-22:00')
    expect(today[1]).toHaveTextContent(text)
  })

  it('shows no receipt that says closed all week when no hours are entered', () => {
    show({ location: { businessHours: {}, specialDays: [] } })
    expect(screen.queryByRole('heading', { name: 'Öppettider' })).toBeNull()
    expect(screen.queryByText('Stängt')).toBeNull()
  })

  it('offers the booking as the last, outlined button', () => {
    show({ features: { reservations: true } })
    const book = screen.getByRole('link', { name: 'Boka bord' })
    expect(book).toHaveAttribute('href', '/boka-bord')
    expect(book).toHaveClass('action--secondary')
  })

  it('copies the address and says so', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async () => undefined)
    clipboard(writeText)
    show({ location: { email: 'city@testkrogen.se' } })
    expect(screen.getByRole('status', { name: 'Kopiering' })).toBeEmptyDOMElement()
    await user.click(screen.getByRole('button', { name: 'Kopiera e-postadressen' }))
    expect(writeText).toHaveBeenCalledWith('city@testkrogen.se')
    expect(await screen.findByText('Adressen är kopierad')).toBeInTheDocument()
  })

  it.each([
    ['is refused', async () => { throw new Error('denied') }],
    ['is not there', undefined],
  ])('tells the guest to copy by hand when the clipboard %s', async (_, writeText) => {
    const user = userEvent.setup()
    clipboard(writeText)
    show({ location: { email: 'city@testkrogen.se' } })
    await user.click(screen.getByRole('button', { name: 'Kopiera e-postadressen' }))
    expect(await screen.findByText('Kunde inte kopiera. Markera adressen och kopiera den själv.')).toBeInTheDocument()
  })
})
