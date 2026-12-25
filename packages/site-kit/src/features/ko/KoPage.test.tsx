import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SiteContext } from '../../shared/SiteContext'
import { WithSite } from '../../test/siteFixture'
import { siteConfig } from '../../test/siteData'
import KoPage from './KoPage'
import * as api from './koApi'
import { ApiError } from '../../shared/api'
import type { BusinessHours } from '../../shared/locationApi'
import type { SpecialDay } from '../../shared/site'

vi.mock('./koApi', async (orig) => ({
  ...(await orig<typeof import('./koApi')>()),
  joinQueue: vi.fn(), queueStatus: vi.fn(), acceptTable: vi.fn(), leaveQueue: vi.fn(),
}))

const FEATURES = { reservations: true, ordering: true, catering: false, terminal: false, waitlist: true }

function page(publicJoin = true, features: Record<string, boolean> = FEATURES, hours?: BusinessHours, specialDays?: SpecialDay[]) {
  const config = siteConfig({ features })
  if (hours) config.locations[0].businessHours = hours
  if (specialDays) config.locations[0].specialDays = specialDays
  config.locations[0].waitlist = { publicJoin }
  return render(<WithSite config={config}><KoPage /></WithSite>)
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.location.hash = ''
  // En måndag kl. 13 i Stockholm: öppet (11-22 alla dagar).
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-19T11:00:00Z') })
})
afterEach(() => vi.useRealTimers())

describe('KoPage', () => {
  it('open: says that every table is taken', () => {
    page()
    expect(screen.getByText(/^Alla bord hos/)).toBeInTheDocument()
  })

  it('before opening: says it is closed and when it opens, and the guest can queue already', () => {
    vi.setSystemTime(new Date('2026-10-19T06:00:00Z'))
    page()
    expect(screen.getByText(/är stängt just nu\. Öppnar 11:00\. Ställ dig i kö redan nu/)).toBeInTheDocument()
    expect(screen.queryByText(/Alla bord/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Ställ mig i kö' })).toBeInTheDocument()
  })

  it('closed for the day: says when it opens and offers a booking, not the queue of today', () => {
    vi.setSystemTime(new Date('2026-10-19T21:00:00Z'))
    page()
    expect(screen.getByText(/är stängt just nu\. Öppnar i morgon 11:00\.$/)).toBeInTheDocument()
    expect(screen.queryByText(/Alla bord/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ställ mig i kö' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Boka bord' })).toHaveAttribute('href', '/boka-bord')
  })

  it('closed for longer than a week: says closed, not that every table is taken', () => {
    page(true, FEATURES, undefined, Array.from({ length: 10 }, (_, i) => ({ date: `2026-10-${19 + i}`, kind: 'closed' as const })))
    expect(screen.getByText(/är stängt just nu\.$/)).toBeInTheDocument()
    expect(screen.queryByText(/Alla bord/)).toBeNull()
  })

  it('without opening hours it never says closed', () => {
    page(true, FEATURES, {})
    expect(screen.getByText(/^Alla bord hos/)).toBeInTheDocument()
  })

  it('says there is no queue when public join is off', () => {
    page(false)
    expect(screen.getByText(/har ingen kö via hemsidan/)).toBeInTheDocument()
  })

  it('shows the place from the SMS link also when the site takes no sign-ups', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'waiting', position: 2, locationName: 'Bistro' })
    page(false)
    expect(await screen.findByText(/Du är nummer/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lämna kön' })).toBeInTheDocument()
  })

  it('without sign-ups from the site, a gone link says so and a finished place cannot join again', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'left', position: null, locationName: 'Bistro' })
    const first = page(false)
    expect(await screen.findByText('Du står inte längre i kön.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ställ dig i kö igen' })).toBeNull()
    first.unmount()
    vi.mocked(api.queueStatus).mockRejectedValue(new ApiError(404, 'not_found', { error: 'not_found' }))
    page(false)
    expect(await screen.findByText('Din plats i kön finns inte längre. Fråga personalen.')).toBeInTheDocument()
  })

  it('shows no queue at all when the plan has none, even with a link', () => {
    window.location.hash = '#tok.mac'
    page(true, { ...FEATURES, waitlist: false })
    expect(screen.getByText(/har ingen kö via hemsidan/)).toBeInTheDocument()
    expect(api.queueStatus).not.toHaveBeenCalled()
  })

  it('without table booking there is no link to a booking page that does not exist', () => {
    page(false, { ...FEATURES, reservations: false })
    expect(screen.getByText(/har ingen kö via hemsidan/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Boka bord' })).toBeNull()
  })

  it('a late answer about the old place never touches the new one', async () => {
    window.location.hash = '#old.mac'
    let late!: (err: Error) => void
    vi.mocked(api.queueStatus).mockResolvedValueOnce({ status: 'left', position: null, locationName: 'Bistro' })
    vi.mocked(api.joinQueue).mockResolvedValue({ token: 'new.mac', position: 4 })
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date('2026-10-19T11:00:00Z') })
    page()
    const again = await screen.findByRole('button', { name: 'Ställ dig i kö igen' })
    vi.mocked(api.queueStatus).mockImplementationOnce(() => new Promise((_, reject) => { late = reject }))
    vi.advanceTimersByTime(20_000)
    expect(api.queueStatus).toHaveBeenCalledTimes(2)
    fireEvent.click(again)
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'waiting', position: 4, locationName: 'Bistro' })
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Test' } })
    fireEvent.change(screen.getByRole('textbox', { name: /Mobilnummer/ }), { target: { value: '0701234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ställ mig i kö' }))
    expect(await screen.findByText(/Du är nummer/)).toBeInTheDocument()
    await act(async () => late(new ApiError(404, 'not_found', { error: 'not_found' })))
    expect(screen.getByText(/Du är nummer/)).toBeInTheDocument()
    expect(window.localStorage.getItem('booqy-waitlist-loc-1')).toContain('new.mac')
  })

  it('an offer that ran out is let go before the guest joins again', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'expired', position: null, locationName: 'Bistro' })
    vi.mocked(api.leaveQueue).mockRejectedValue(new ApiError(500, 'error', {}))
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'Ställ dig i kö igen' }))
    expect(api.leaveQueue).toHaveBeenCalledWith('tok.mac')
    expect(screen.getByRole('button', { name: 'Ställ mig i kö' })).toBeInTheDocument()
  })

  it('joins again at the place of the link, not at the one chosen on the site', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'left', position: null, locationName: 'Hamnen' })
    const config = siteConfig({ features: FEATURES })
    config.locations[0].waitlist = { publicJoin: false }
    config.locations.push({ ...config.locations[0], locationId: 'loc-2', name: 'Hamnen', waitlist: { publicJoin: true } })
    const setLocationId = vi.fn()
    render(
      <MemoryRouter>
        <SiteContext.Provider value={{ config, location: config.locations[0], setLocationId }}><KoPage /></SiteContext.Provider>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Ställ dig i kö igen' }))
    expect(setLocationId).toHaveBeenCalledWith('loc-2')
  })

  it('lets a guest with an offered table leave the queue', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({
      status: 'offered', position: null, locationName: 'Bistro', offer: { startTime: '19:00', expiresAt: '2026-11-04T17:10:00Z' },
    })
    vi.mocked(api.leaveQueue).mockResolvedValue(undefined as never)
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'Lämna kön' }))
    expect(screen.queryByRole('button', { name: 'Ta bordet' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ja, lämna kön' }))
    await waitFor(() => expect(api.leaveQueue).toHaveBeenCalledWith('tok.mac'))
  })

  it.each(['left', 'removed', 'seated', 'booked', 'expired'] as const)('after %s the guest can join again', async (status) => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status, position: null, locationName: 'Bistro' })
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'Ställ dig i kö igen' }))
    expect(screen.getByRole('button', { name: 'Ställ mig i kö' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(window.localStorage.getItem('booqy-waitlist-loc-1')).toBeNull()
  })

  it('keeps a space between the sentences about the personal data', () => {
    page()
    expect(document.querySelector('.guest-notice')?.textContent).toContain('är klart. Uppgifterna raderas')
  })

  it('joins, keeps the token for the day and shows the position', async () => {
    vi.mocked(api.joinQueue).mockResolvedValue({ token: 'tok.mac', position: 3 })
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'waiting', position: 3, locationName: 'Bistro' })
    page()
    fireEvent.change(screen.getByLabelText('Namn'), { target: { value: 'Sara' } })
    fireEvent.change(screen.getByLabelText('Mobilnummer'), { target: { value: '0701234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ställ mig i kö' }))
    await waitFor(() => expect(api.joinQueue).toHaveBeenCalled())
    const [, body] = vi.mocked(api.joinQueue).mock.calls[0]
    expect(body).toMatchObject({ name: 'Sara', partySize: 2, phone: '+46701234567' })
    expect(await screen.findByText(/Du är nummer/)).toBeInTheDocument()
    expect(window.localStorage.getItem('booqy-waitlist-loc-1')).toContain('tok.mac')
  })

  it('names the party size dropdown and its list by the label alone', () => {
    page()
    const box = screen.getByRole('combobox', { name: 'Antal personer' })
    fireEvent.click(box)
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-label', 'Antal personer')
  })

  it('takes the offered table from the SMS link', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({
      status: 'offered', position: null, locationName: 'Bistro', offer: { startTime: '19:00', expiresAt: '2026-11-04T17:10:00Z' },
    })
    vi.mocked(api.acceptTable).mockResolvedValue({ reservationId: 'r1', manageToken: 'm' })
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'Ta bordet' }))
    await waitFor(() => expect(api.acceptTable).toHaveBeenCalledWith('tok.mac'))
    expect(await screen.findByText('Bordet är ditt. Välkommen in!')).toBeInTheDocument()
  })

  it('shows the expired text when the hold ran out', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'expired', position: null, locationName: 'Bistro' })
    page()
    expect(await screen.findByText(/Tiden för bordet gick ut/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lämna kön' })).toBeNull()
  })

  it('prints a receipt, not the join form, while the queue link loads', () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockReturnValue(new Promise(() => {}))
    page()
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar din plats i kön')
    expect(screen.queryByRole('button', { name: 'Ställ mig i kö' })).toBeNull()
  })

  it('offers a retry instead of the join form when the status fails to load', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus)
      .mockRejectedValueOnce(new ApiError(503, 'unavailable', { error: 'unavailable' }))
      .mockResolvedValueOnce({ status: 'waiting', position: 2, locationName: 'Bistro' })
    page()
    expect(await screen.findByText(/Vi kunde inte hämta din plats i kön/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ställ mig i kö' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText(/Du är nummer/)).toBeInTheDocument()
  })

  it('shows the join form again when the queue entry is gone (404)', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockRejectedValue(new ApiError(404, 'not_found', { error: 'not_found' }))
    page()
    expect(await screen.findByRole('button', { name: 'Ställ mig i kö' })).toBeInTheDocument()
  })

  it('asks before the guest leaves the queue', async () => {
    window.location.hash = '#tok.mac'
    vi.mocked(api.queueStatus).mockResolvedValue({ status: 'waiting', position: 2, locationName: 'Bistro' })
    vi.mocked(api.leaveQueue).mockResolvedValue(undefined as never)
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'Lämna kön' }))
    expect(api.leaveQueue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('button', { name: 'Lämna kön' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lämna kön' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ja, lämna kön' }))
    await waitFor(() => expect(api.leaveQueue).toHaveBeenCalledWith('tok.mac'))
  })

  it('shows the restaurant number when there is no queue', () => {
    page(false)
    expect(screen.getByRole('link', { name: /08-123 456 78/ })).toHaveAttribute('href', expect.stringContaining('tel:'))
  })
})
