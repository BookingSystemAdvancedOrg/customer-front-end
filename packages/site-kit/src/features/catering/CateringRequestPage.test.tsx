import { leaked, translatableStrings } from '../../test/translatable'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CateringRequestPage, { PAYMENT_WAIT_MS, RETURN_CHECK_MS, RETURN_CHECKS, SIGNED_REFRESH_MS } from './CateringRequestPage'
import type { GuestRequest } from './cateringApi'
import { ApiError } from '../../shared/api'
import { SiteContext } from '../../shared/SiteContext'
import { siteConfig } from '../../test/siteData'

const api = vi.hoisted(() => ({ acceptOffer: vi.fn(), getRequest: vi.fn(), signingStatus: vi.fn(), startSigning: vi.fn() }))
vi.mock('./cateringApi', async (orig) => {
  const real = await orig<typeof import('./cateringApi')>()
  return Object.fromEntries(Object.entries(real).map(([k, v]) =>
    [k, k in api ? (...a: unknown[]) => (api as Record<string, (...x: unknown[]) => unknown>)[k](...a) : v]))
})
vi.mock('qrcode', () => ({ default: { toDataURL: (d: string) => Promise.resolve(`data:qr,${d}`) } }))

const TOTALS = { discountPercent: 0, deliveryFee: 0, totalExVat: 133929, total: 150000, vat: 16071, vatRate: 12 }
function guest(extra: Partial<GuestRequest> = {}): GuestRequest {
  return {
    requestId: 'req-1', locationId: 'loc-1', status: 'offer_sent', customerType: 'private', customerName: 'Anna Andersson',
    deliveryDate: '2026-11-20', deliveryTime: '12:00', fulfilment: 'pickup',
    request: { lines: [{ kind: 'dish', name: 'Lasagne', quantity: 30 }], portions: 30, ...TOTALS },
    offer: { version: 1, lines: [{ kind: 'dish', name: 'Lasagne', quantity: 30 }], ...TOTALS, validUntil: '2026-11-01',
      deliveryDate: '2026-11-20', deliveryTime: '12:00', message: 'Välkommen!', terms: 'Villkor', documentHash: 'f'.repeat(64) },
    canSign: true, canPay: false, ...extra,
  }
}

function renderGuest(hash = '#t=tok-1') {
  const config = siteConfig()
  return render(
    <MemoryRouter initialEntries={[`/catering/loc-1/req-1${hash}`]}>
      <SiteContext.Provider value={{ config, location: config.locations[0], setLocationId: () => {} }}>
        <Routes>
          <Route path="catering/:locationId/:requestId" element={<CateringRequestPage />} />
        </Routes>
      </SiteContext.Provider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  // En påbörjad BankID-signering sparas i fliken (sessionStorage): inget får läcka mellan testerna.
  sessionStorage.clear()
})

describe('CateringRequestPage retries in place', () => {
  it('shows the printing loader, and a failed load retries with Försök igen', async () => {
    const user = userEvent.setup()
    api.getRequest.mockRejectedValueOnce(new ApiError(500, 'boom')).mockResolvedValueOnce(guest())
    renderGuest()
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar förfrågan')
    await user.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText('Din offert')).toBeInTheDocument()
    expect(api.getRequest).toHaveBeenCalledTimes(2)
  })

  it('back from signing while still pending: no reload prompt, Försök igen checks again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.getRequest.mockResolvedValue(guest())
      api.signingStatus.mockResolvedValue({ status: 'pending' })
      renderGuest('?signering=klar#t=tok-1')
      expect(await screen.findByText(/Kontrollerar signeringen/)).toBeInTheDocument()
      for (let i = 1; i < RETURN_CHECKS; i++) await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Signeringen är inte klar än.')
      expect(alert).not.toHaveTextContent(/ladda om/i)
      expect(api.signingStatus).toHaveBeenCalledTimes(RETURN_CHECKS)
      api.signingStatus.mockResolvedValueOnce({ status: 'complete', request: guest({ status: 'signed', canSign: false, signedBy: 'Anna Andersson' }) })
      act(() => { screen.getByRole('button', { name: 'Försök igen' }).click() })
      expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
      await waitFor(() => expect(api.signingStatus).toHaveBeenCalledTimes(RETURN_CHECKS + 1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('a new action after a pending return clears the pending retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.getRequest.mockResolvedValue(guest())
      api.signingStatus.mockResolvedValue({ status: 'pending' })
      renderGuest('?signering=klar#t=tok-1')
      expect(await screen.findByText(/Kontrollerar signeringen/)).toBeInTheDocument()
      for (let i = 1; i < RETURN_CHECKS; i++) await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
      expect(await screen.findByRole('alert')).toHaveTextContent('Signeringen är inte klar än.')
      api.startSigning.mockRejectedValueOnce(new ApiError(500, 'boom'))
      act(() => { screen.getByRole('button', { name: 'Signera med BankID' }).click() })
      await waitFor(() => expect(api.startSigning).toHaveBeenCalledTimes(1))
      expect(await screen.findByRole('alert')).not.toHaveTextContent('Signeringen är inte klar än.')
      expect(screen.queryByRole('button', { name: 'Försök igen' })).not.toBeInTheDocument()
      expect(api.signingStatus).toHaveBeenCalledTimes(RETURN_CHECKS)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CateringRequestPage and the page translator', () => {
  it('never sends the customer, the company or the offer message', async () => {
    api.getRequest.mockResolvedValue(guest({ customerType: 'company', companyName: 'Gästbolaget AB', customerName: 'Anna Gästsson' } as Partial<GuestRequest>))
    renderGuest()
    expect(await screen.findByText('Din offert')).toBeInTheDocument()
    const sent = await translatableStrings()
    expect(sent.length).toBeGreaterThan(0)
    expect(leaked(sent, ['Anna Gästsson', 'Gästbolaget AB', 'Välkommen!', 'Lasagne'])).toEqual([])
  })
  it('never sends the first name while the request waits for an offer', async () => {
    api.getRequest.mockResolvedValue(guest({ status: 'requested', customerName: 'Örjan Gästsson' } as Partial<GuestRequest>))
    renderGuest()
    expect(await screen.findByText(/skickar en offert till/)).toBeInTheDocument()
    const sent = await translatableStrings()
    expect(sent.length).toBeGreaterThan(0)
    expect(leaked(sent, ['Örjan'])).toEqual([])
  })
})

describe('CateringRequestPage with an ended offer', () => {
  it.each(['declined', 'rejected', 'cancelled', 'expired'])('%s: no Datum block with a sign-by deadline', async (status) => {
    api.getRequest.mockResolvedValue(guest({ status: status as GuestRequest['status'], canSign: false }))
    renderGuest()
    expect(await screen.findByText('Anna Andersson')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Datum' })).toBeNull()
    expect(screen.queryByText('Sista dag att signera')).toBeNull()
  })

  it('an open offer still shows its dates', async () => {
    api.getRequest.mockResolvedValue(guest())
    renderGuest()
    expect(await screen.findByRole('region', { name: 'Datum' })).toBeInTheDocument()
    expect(screen.getByText('Sista dag att signera')).toBeInTheDocument()
  })
})

describe('CateringRequestPage after payment', () => {
  it('a paid private request shows how it was paid, and no longer asks for payment', async () => {
    api.getRequest.mockResolvedValue(guest({ status: 'confirmed', canSign: false, paid: true, paidWith: { method: 'klarna' } }))
    renderGuest()
    expect(await screen.findByText('Din catering är bekräftad')).toBeInTheDocument()
    expect(screen.getByText(/Betald med/)).toHaveTextContent('Betald med Klarna')
    expect(screen.getByText('Klarna')).toHaveAttribute('translate', 'no')
    expect(screen.queryByText(/Betalas här på sidan/)).toBeNull()
  })

  it('back from Swish or Klarna before the webhook: processing, never Betalt', async () => {
    api.getRequest.mockResolvedValue(guest({ status: 'signed', canSign: false, canPay: true }))
    renderGuest('?betalning=klar#t=tok-1')
    expect(await screen.findByText('Betalningen behandlas')).toBeInTheDocument()
    expect(screen.queryByText('Betalt')).toBeNull()
  })

  it('no confirmation within the wait: Betala again, with a plain note', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // A new object per poll, as from the API.
      api.getRequest.mockImplementation(async () => guest({ status: 'signed', canSign: false, canPay: true }))
      renderGuest('?betalning=klar#t=tok-1')
      expect(await screen.findByText('Betalningen behandlas')).toBeInTheDocument()
      for (let i = 0; i < PAYMENT_WAIT_MS / 3000 + 2; i++) await act(async () => { vi.advanceTimersByTime(3000) })
      expect(await screen.findByText(/Vi har inte fått någon bekräftelse på betalningen/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Betala/ })).toBeInTheDocument()
      expect(screen.queryByText('Betalningen behandlas')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('an unpaid private offer says it is paid on the page when both have signed', async () => {
    api.getRequest.mockResolvedValue(guest())
    renderGuest()
    expect(await screen.findByText('Direkt här på sidan när båda har signerat.')).toBeInTheDocument()
    expect(screen.queryByText(/Betald med/)).toBeNull()
  })
})

const waiting = (extra: Partial<GuestRequest> = {}) => guest({
  status: 'customer_signed', signOrder: 'customer_first', canSign: false, customerSigned: true,
  customerSignedAt: '2026-11-02T10:00:00Z', signedAt: '2026-11-03T10:00:00Z', signedBy: 'Anna Andersson', ...extra,
})

describe('CateringRequestPage after the guest has signed', () => {
  it('says plainly that the restaurant signs next, with the guest signing date, also on reload', async () => {
    api.getRequest.mockResolvedValue(waiting())
    renderGuest()
    expect(await screen.findByText(/Nu väntar vi på att restaurangen signerar/)).toBeInTheDocument()
    expect(screen.getByText(/Signerad med BankID av Anna Andersson 2026-11-02/)).toBeInTheDocument()
    expect(screen.queryByText(/Signerad av restaurangen/)).toBeNull()
  })

  it('once bound it shows when the restaurant signed; old shapes without the fields still render', async () => {
    api.getRequest.mockResolvedValue(waiting({ status: 'signed', restaurantSignedAt: '2026-11-04T08:00:00Z' }))
    renderGuest()
    expect(await screen.findByText('Signerad av restaurangen 2026-11-04.')).toBeInTheDocument()
    cleanup()
    api.getRequest.mockResolvedValue(guest({ status: 'signed', canSign: false, signedBy: 'Anna Andersson', signedAt: '2026-11-05T08:00:00Z' }))
    renderGuest()
    expect(await screen.findByText(/Signerad med BankID av Anna Andersson 2026-11-05/)).toBeInTheDocument()
    expect(screen.queryByText(/Signerad av restaurangen/)).toBeNull()
  })

  it('refreshes every 20 s while the tab is visible, on focus, and stops when hidden or no longer waiting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const vis = vi.spyOn(document, 'visibilityState', 'get')
    try {
      vis.mockReturnValue('visible')
      api.getRequest.mockImplementation(async () => waiting())
      renderGuest()
      await screen.findByText(/Nu väntar vi på att restaurangen signerar/, undefined, { timeout: 5000 })
      await act(async () => {}) // flush the effect that adds the listeners
      expect(api.getRequest).toHaveBeenCalledTimes(1)
      await act(async () => { vi.advanceTimersByTime(SIGNED_REFRESH_MS) })
      expect(api.getRequest).toHaveBeenCalledTimes(2)
      await act(async () => { window.dispatchEvent(new Event('focus')) })
      expect(api.getRequest).toHaveBeenCalledTimes(3)
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(api.getRequest).toHaveBeenCalledTimes(4)
      vis.mockReturnValue('hidden')
      await act(async () => { vi.advanceTimersByTime(SIGNED_REFRESH_MS * 3) })
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(api.getRequest).toHaveBeenCalledTimes(4)
      // The restaurant signs: the page flips to bound and polling stops.
      vis.mockReturnValue('visible')
      api.getRequest.mockImplementation(async () => waiting({ status: 'signed', restaurantSignedAt: '2026-11-04T08:00:00Z' }))
      await act(async () => { vi.advanceTimersByTime(SIGNED_REFRESH_MS) })
      expect(await screen.findByText('Signerad av restaurangen 2026-11-04.', undefined, { timeout: 5000 })).toBeInTheDocument()
      const calls = api.getRequest.mock.calls.length
      await act(async () => { vi.advanceTimersByTime(SIGNED_REFRESH_MS * 3) })
      expect(api.getRequest).toHaveBeenCalledTimes(calls)
    } finally {
      vis.mockRestore()
      vi.useRealTimers()
    }
  })

  it('shows the guest signing date from customerSignedAt when signedBy is not set yet', async () => {
    api.getRequest.mockResolvedValue(waiting({ signedBy: undefined, signedAt: undefined }))
    renderGuest()
    expect(await screen.findByText(/Nu väntar vi på att restaurangen signerar/)).toBeInTheDocument()
    expect(screen.getByText('Signerad av dig 2026-11-02.')).toBeInTheDocument()
  })

  it('sends one request when focus and visibilitychange fire together', async () => {
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    try {
      let resolve!: (r: GuestRequest) => void
      api.getRequest.mockResolvedValueOnce(waiting())
      renderGuest()
      await screen.findByText(/Nu väntar vi på att restaurangen signerar/, undefined, { timeout: 5000 })
      await act(async () => {}) // flush the effect that adds the listeners
      api.getRequest.mockImplementationOnce(() => new Promise<GuestRequest>((r) => { resolve = r }))
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(api.getRequest).toHaveBeenCalledTimes(2)
      await act(async () => { resolve(waiting()) })
    } finally {
      vis.mockRestore()
    }
  })

  it('does not poll in other states', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.getRequest.mockImplementation(async () => guest())
      renderGuest()
      await screen.findByText('Din offert', undefined, { timeout: 5000 })
      await act(async () => { vi.advanceTimersByTime(SIGNED_REFRESH_MS * 3) })
      expect(api.getRequest).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CateringRequestPage offer versions', () => {
  it('shows a line near the headline when the offer is version 2 or later, not for version 1', async () => {
    api.getRequest.mockResolvedValue(guest())
    renderGuest()
    await screen.findByText('Din offert')
    expect(screen.queryByText(/Restaurangen har ändrat offerten/)).toBeNull()
    cleanup()
    const g = guest()
    api.getRequest.mockResolvedValue({ ...g, offer: { ...g.offer!, version: 3 } })
    renderGuest()
    expect(await screen.findByText('Restaurangen har ändrat offerten (version 3).')).toBeInTheDocument()
  })

  it('hides that line once the guest has signed that version', async () => {
    const w = waiting()
    api.getRequest.mockResolvedValue({ ...w, offer: { ...w.offer!, version: 2 } })
    renderGuest()
    await screen.findByText(/Nu väntar vi på att restaurangen signerar/)
    expect(screen.queryByText(/Restaurangen har ändrat offerten/)).toBeNull()
    cleanup()
    const s = waiting({ status: 'signed' })
    api.getRequest.mockResolvedValue({ ...s, offer: { ...s.offer!, version: 2 } })
    renderGuest()
    await screen.findByText(/Signerad/)
    expect(screen.queryByText(/Restaurangen har ändrat offerten/)).toBeNull()
  })

  it('sends the shown offerVersion when signing and accepting', async () => {
    const user = userEvent.setup()
    const g = guest({ canAccept: true })
    api.getRequest.mockResolvedValue({ ...g, offer: { ...g.offer!, version: 2 } })
    api.startSigning.mockResolvedValue({ status: 'pending', kind: 'redirect', url: undefined })
    api.acceptOffer.mockResolvedValue(guest({ status: 'signed', canSign: false }))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(api.startSigning).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', 2)
    cleanup()
    sessionStorage.clear() // en ny flik: ingen påbörjad BankID-signering att ta upp igen
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Godkänn utan BankID' }))
    await user.type(screen.getByLabelText('Ditt namn'), 'Anna Andersson')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Godkänn offerten' }))
    expect(api.acceptOffer).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', expect.objectContaining({ offerVersion: 2, acceptTerms: true }))
  })

  it('on 409 offer_changed it reloads the request and asks the guest to read the new version', async () => {
    const user = userEvent.setup()
    const g = guest()
    api.getRequest.mockResolvedValueOnce(g).mockResolvedValue({ ...g, offer: { ...g.offer!, version: 2 } })
    api.startSigning.mockRejectedValueOnce(new ApiError(409, 'offer_changed', { error: 'offer_changed' }))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Restaurangen har ändrat offerten. Läs den nya versionen innan du signerar.')
    expect(await screen.findByText('Restaurangen har ändrat offerten (version 2).')).toBeInTheDocument()
    expect(api.getRequest).toHaveBeenCalledTimes(2)
  })
})

describe('CateringRequestPage when BankID signing is not open', () => {
  beforeEach(() => sessionStorage.clear())

  it('names Booqy, gives the restaurant phone and points to Godkänn utan BankID when allowed', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ canAccept: true, location: { name: 'E2E Krogen', phoneNumber: '070-174 06 05' } }))
    api.startSigning.mockRejectedValue(new ApiError(503, 'signing_not_configured'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByText(
      'Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen på 070-174 06 05 så hjälper de dig, eller välj Godkänn utan BankID.',
    )).toBeInTheDocument()
  })

  it('leaves out the BankID-free route when the restaurant only takes BankID', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ canAccept: false, location: { name: 'E2E Krogen', phoneNumber: '070-174 06 05' } }))
    api.startSigning.mockRejectedValue(new ApiError(503, 'signing_not_configured'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByText(
      'Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen på 070-174 06 05 så hjälper de dig.',
    )).toBeInTheDocument()
  })
})
