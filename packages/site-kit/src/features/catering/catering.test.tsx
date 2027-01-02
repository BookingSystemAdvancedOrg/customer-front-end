import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CateringPage from './CateringPage'
import CateringRequestPage, {
  POLL_GIVE_UP_MS, RETURN_CHECK_MS, SIGN_POLL_MS, SIGN_RESUME_MS, bankIdAppLink,
} from './CateringRequestPage'
import {
  RETURN_TOKEN_MS, bankIdMessage, errorField, errorMessage, firstDate, headline, isRetryablePollError,
  rememberReturnToken, splitPortions, tokenFor,
} from './cateringApi'
import { ApiError } from '../../shared/api'
import type { CateringSettings, GuestRequest, Quote, Tier } from './cateringApi'
import { WithSite } from '../../test/siteFixture'
import { SiteContext } from '../../shared/SiteContext'
import { siteConfig } from '../../test/siteData'
import { formatDate } from '../../shared/DateInput'
import { configureSiteKit } from '../../config'

const api = vi.hoisted(() => ({
  getSettings: vi.fn(), getTiers: vi.fn(), createRequest: vi.fn(), getRequest: vi.fn(), getQuote: vi.fn(),
  getCateringMenu: vi.fn(), documentLink: vi.fn(),
  startSigning: vi.fn(), signingStatus: vi.fn(), startCheckout: vi.fn(), requestChange: vi.fn(), rejectOffer: vi.fn(),
}))
vi.mock('./cateringApi', async (orig) => {
  const real = await orig<typeof import('./cateringApi')>()
  return Object.fromEntries(Object.entries(real).map(([k, v]) =>
    [k, k in api ? (...a: unknown[]) => (api as Record<string, (...x: unknown[]) => unknown>)[k](...a) : v]))
})
const getPublicMenu = vi.fn()
const menuCategories = vi.hoisted(() => ({ list: undefined as undefined | { categoryId: string; name: string }[] }))
vi.mock('../meny/menuApi', async (orig) => {
  const real = await orig<typeof import('../meny/menuApi')>()
  return {
    ...real,
    getPublicMenuWithCategories: async (...a: unknown[]) => ({
      items: await getPublicMenu(...a),
      categories: menuCategories.list ?? real.DEFAULT_CATEGORIES,
    }),
  }
})
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
}))
vi.mock('qrcode', () => ({ default: { toDataURL: (d: string) => Promise.resolve(`data:qr,${d}`) } }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(async () => ({})) }))
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PaymentElement: ({ onReady }: { onReady?: () => void }) => {
    queueMicrotask(() => onReady?.())
    return <div>Stripes betalformulär</div>
  },
  useCheckoutElements: () => ({ type: 'success', checkout: { confirm } }),
}))

const SETTINGS: CateringSettings = {
  enabled: true, minPortions: 10, maxPortions: 300, advanceDays: 5, pickup: true, delivery: false,
  deliveryArea: 'Norrköping', maxDistanceKm: 25, priceWithinLimit: 395, priceBeyondLimit: 795,
  allowOutsideArea: false, terms: 'Villkor', offerValidDays: 7, paymentTermsDays: 30, minGuests: 15,
}
const QUOTE: Quote = {
  lines: [{ kind: 'menu', menuItemId: 'm1', name: 'Lasagne', quantity: 30 }],
  guests: 30, portions: 30, split: false, tierName: 'Nivå 1', discountPercent: 10, deliveryFee: 0,
  cleaningFee: 0, totalExVat: 120536, total: 135000, vat: 14464, vatRate: 12, serviceIncluded: true, distanceKm: null,
  deliveryFeeManual: false, earliestDate: '2026-11-01',
}
const TIERS: Tier[] = [{ tierId: 't1', name: 'Nivå 1', fromPortions: 30, toPortions: null, discountPercent: 10, active: true }]
const TOTALS = { discountPercent: 10, deliveryFee: 0, totalExVat: 120536, total: 135000, vat: 14464, vatRate: 12 }

function guest(extra: Partial<GuestRequest> = {}): GuestRequest {
  return {
    requestId: 'req-1', locationId: 'loc-1', status: 'offer_sent', customerType: 'private', customerName: 'Anna Andersson',
    deliveryDate: '2026-11-20', deliveryTime: '12:00', fulfilment: 'pickup',
    request: { lines: [{ kind: 'menu', name: 'Lasagne', quantity: 30 }], portions: 30, ...TOTALS },
    offer: { version: 1, lines: [{ kind: 'menu', name: 'Lasagne', quantity: 30 }], ...TOTALS, validUntil: '2026-11-01',
      deliveryDate: '2026-11-20', deliveryTime: '12:00', message: 'Välkommen!', terms: 'Villkor', documentHash: 'f'.repeat(64) },
    canSign: true, canPay: false, ...extra,
  }
}

function renderGuest(hash = '#t=tok-1') {
  const config = siteConfig()
  config.stripe = { publishableKey: 'pk_test_1', accountId: 'acct_1' }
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

const assign = vi.fn()
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  Object.values(api).forEach((f) => f.mockReset())
  getPublicMenu.mockReset()
  menuCategories.list = undefined
  assign.mockReset()
  vi.stubGlobal('location', { ...window.location, assign })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('catering helpers', () => {
  it('BankID startFailed: RFA17A on this device, RFA17B for the QR code; cancelled is RFA3', () => {
    expect(bankIdMessage('startFailed', true, 'failed')).toBe(
      'Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.')
    expect(bankIdMessage('startFailed', false, 'failed')).toBe(
      'Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.')
    expect(bankIdMessage('cancelled', false, 'failed')).toBe('Åtgärden avbröts. Försök igen.')
    expect(bankIdMessage('cancelled', true, 'failed')).toBe('Åtgärden avbröts. Försök igen.')
    expect(bankIdMessage('canceled', false)).toMatch(/^Offerten går inte längre att signera/)
  })

  it('BankID hint codes follow the RFA texts; unknown codes are RFA21 (pending) or RFA22 (failed), never the button label', () => {
    expect(bankIdMessage('processing', true, 'pending')).toBe('En identifiering eller underskrift pågår.')
    expect(bankIdMessage('somethingNew', false, 'pending')).toBe('En identifiering eller underskrift pågår.')
    expect(bankIdMessage('somethingNew', false, 'failed')).toBe('Något gick fel. Försök igen.')
    expect(bankIdMessage(undefined, false, 'failed')).toBe('Något gick fel. Försök igen.')
    expect(bankIdMessage('userFace', true, 'pending')).toBe('Gör en ansiktsigenkänning i BankID-appen.')
    expect(bankIdMessage('userStepUp', true, 'pending')).toBe('Välj hur du vill bekräfta din identitet i BankID-appen.')
    expect(bankIdMessage('userSign', true, 'pending')).toBe('Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.')
    expect(bankIdMessage('userCancel', true, 'failed')).toBe('Åtgärden avbröts.')
    expect(bankIdMessage('expiredTransaction', true, 'failed')).toBe(
      'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.')
    expect(bankIdMessage('certificateErr', true, 'failed')).toBe(
      'Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.')
    expect(bankIdMessage('stepUpFailed', true, 'failed')).toBe('Bekräftelsen av din identitet misslyckades. Försök igen.')
    expect(bankIdMessage('notSupportedByUserApp', true, 'failed')).toMatch(/^Uppdatera BankID-appen/)
    // RFA1 before the guest opens the app, RFA13 once the page has tried to start it.
    expect(bankIdMessage('outstandingTransaction', true, 'pending')).toBe('Starta BankID-appen.')
    expect(bankIdMessage('outstandingTransaction', true, 'pending', true)).toBe('Försöker starta BankID-appen.')
    expect(bankIdMessage('outstandingTransaction', false, 'pending')).toBe('Starta BankID-appen och skanna QR-koden.')
    for (const hint of ['processing', 'cancelled', 'userFace', 'userStepUp', 'nope']) {
      expect(bankIdMessage(hint, false, 'failed')).not.toBe('Signera med BankID.')
      expect(bankIdMessage(hint, false, 'pending')).not.toBe('Signera med BankID.')
    }
  })

  it('BankID app link: bankid:/// on a computer, app.bankid.com with redirect=null on Android, back to the browser on iOS', () => {
    const back = 'https://e2e.example.se/catering/loc-1/req-1?signering=klar#t=tok-1'
    expect(bankIdAppLink('a b', back, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('bankid:///?autostarttoken=a%20b&redirect=null')
    expect(bankIdAppLink('ast', back, 'Mozilla/5.0 (Linux; Android 14; Pixel 7)')).toBe('https://app.bankid.com/?autostarttoken=ast&redirect=null')
    expect(bankIdAppLink('ast', back, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1'))
      .toBe(`https://app.bankid.com/?autostarttoken=ast&redirect=${encodeURIComponent(back)}`)
    expect(bankIdAppLink('ast', back, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/131.0 Mobile'))
      .toBe('https://app.bankid.com/?autostarttoken=ast&redirect=googlechrome%3A%2F%2F')
    expect(bankIdAppLink('ast', back, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) FxiOS/133.0 Mobile'))
      .toBe('https://app.bankid.com/?autostarttoken=ast&redirect=firefox%3A%2F%2F')
  })

  it('first date is advanceDays after today in Stockholm', () => {
    expect(firstDate(5, new Date('2026-10-12T23:30:00Z'))).toBe('2026-10-18')
  })

  it('maps server validation to Swedish and never shows the English text', () => {
    expect(errorMessage(new ApiError(400, 'deliveryDate must be within a year'))).toBe('Välj ett datum inom ett år framåt.')
    expect(errorMessage(new ApiError(400, 'deliveryTime must be HH:MM'))).toBe('Välj en tid, t.ex. 12:00.')
    expect(errorMessage(new ApiError(400, 'notes must be at most 1000 characters'))).toMatch(/^Önskemålen/)
    expect(errorMessage(new ApiError(400, 'something new'), '08-12 34 56')).toBe(
      'Något i uppgifterna stämmer inte. Kontrollera fälten, eller ring restaurangen på 08-12 34 56.',
    )
  })

  it('says who acts when BankID signing is not open yet, never the generic retry text', () => {
    const generic = 'Det gick inte just nu. Försök igen om en stund.'
    const off = errorMessage(new ApiError(503, 'signing_not_configured'), '08-12 34 56')
    expect(off).not.toBe(generic)
    expect(off).toBe('Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen på 08-12 34 56 så hjälper de dig.')
    expect(errorMessage(new ApiError(503, 'signing_not_configured'))).toBe(
      'Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen så hjälper de dig.',
    )
    const retired = errorMessage(new ApiError(409, 'signing_provider_retired'))
    expect(retired).not.toBe(generic)
    expect(retired).toMatch(/Booqys fel.*Ladda om sidan/)
  })

  it('BankID invalidParameters names Booqy and the restaurant phone; signing_in_progress never says retry later', () => {
    expect(errorMessage(new ApiError(409, 'signing_invalidParameters'), '08-12 34 56')).toBe(
      'BankID kunde inte starta signeringen. Det är Booqys fel, inte ditt. Försök igen om en stund, eller ring restaurangen på 08-12 34 56.')
    expect(errorMessage(new ApiError(409, 'signing_invalidParameters'))).toMatch(/Booqys fel.*ring restaurangen\.$/)
    expect(errorMessage(new ApiError(409, 'signing_in_progress'))).toBe('BankID-signeringen pågår redan. Vänta en liten stund.')
  })

  it('a status poll is retried on the network, 5xx and 429, never on another 4xx', () => {
    expect(isRetryablePollError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isRetryablePollError(new DOMException('t', 'TimeoutError'))).toBe(true)
    expect(isRetryablePollError(new ApiError(503, 'signing_unavailable'))).toBe(true)
    expect(isRetryablePollError(new ApiError(502, 'bad gateway'))).toBe(true)
    expect(isRetryablePollError(new ApiError(429, 'too_many_requests'))).toBe(true)
    expect(isRetryablePollError(new ApiError(409, 'offer_expired'))).toBe(false)
    expect(isRetryablePollError(new ApiError(404, 'not found'))).toBe(false)
  })

  it('keeps the link token in the tab', () => {
    expect(tokenFor('req-1', '#t=abc')).toBe('abc')
    expect(tokenFor('req-1', '')).toBe('abc')
  })

  it('back from the BankID app in a new tab: the short copy gives the token once, never when not returning', () => {
    rememberReturnToken('req-1', 'tok-9')
    expect(tokenFor('req-1', '')).toBe('')
    expect(localStorage.getItem('catering-return:req-1')).not.toBeNull()
    expect(tokenFor('req-1', '', true)).toBe('tok-9')
    expect(localStorage.getItem('catering-return:req-1')).toBeNull()
    // Kvar i fliken efter en omladdning.
    expect(tokenFor('req-1', '')).toBe('tok-9')
  })

  it('an old BankID return copy is ignored and removed', () => {
    vi.useFakeTimers()
    rememberReturnToken('req-2', 'tok-old')
    vi.advanceTimersByTime(RETURN_TOKEN_MS + 1)
    expect(tokenFor('req-2', '', true)).toBe('')
    expect(localStorage.getItem('catering-return:req-2')).toBeNull()
  })

  it('invoice_due_passed says the restaurant sends a new offer, with its phone when known', () => {
    expect(errorMessage(new ApiError(409, 'invoice_due_passed'))).toBe(
      'Fakturadatumet i offerten har passerat. Kontakta restaurangen så skickar de en ny offert.')
    expect(errorMessage(new ApiError(409, 'invoice_due_passed'), '08-12 34 56')).toBe(
      'Fakturadatumet i offerten har passerat. Kontakta restaurangen på 08-12 34 56 så skickar de en ny offert.')
  })
})

function renderCalculator() {
  const config = siteConfig({ features: { reservations: true, ordering: false, catering: true, terminal: false } })
  return render(
    <WithSite config={config} path="/catering">
      <Routes>
        <Route path="/catering" element={<CateringPage />} />
        <Route path="/catering/:locationId/:requestId" element={<p>Skickad sida</p>} />
      </Routes>
    </WithSite>,
  )
}

describe('CateringPage', () => {
  it('shows the server price for guests and dishes and sends the request', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue(TIERS)
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [] })
    api.getQuote.mockResolvedValue(QUOTE)
    getPublicMenu.mockResolvedValue([
      { menuItemId: 'm1', name: 'Lasagne', description: '', price: 50, category: 'mains' },
      { menuItemId: 'w1', name: 'Vin', description: '', price: 95, category: 'drinks', alcohol: true },
    ])
    api.createRequest.mockResolvedValue({ requestId: 'req-9', locationId: 'loc-1', token: 'tok-9' })
    renderCalculator()
    const input = await screen.findByLabelText('Portioner Lasagne')
    expect(screen.queryByLabelText('Portioner Vin')).not.toBeInTheDocument()
    await user.type(input, '30')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(within(cart).getByText(/Fyll i antal gäster/)).toBeInTheDocument()
    expect(api.getQuote).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Antal gäster'), '30')
    expect(await within(cart).findByText('Mängdrabatt 10 % på maten ingår')).toBeInTheDocument()
    expect(within(cart).getByText('1 350 kr')).toBeInTheDocument()
    expect(within(cart).getByText('Pris exkl. moms')).toBeInTheDocument()
    expect(within(cart).getByText('1 205,36 kr')).toBeInTheDocument()
    expect(within(cart).getByText('Totalt inkl. moms')).toBeInTheDocument()
    expect(within(cart).getByText('30 portioner')).toBeInTheDocument()
    expect(cart).not.toHaveTextContent(/per portion|per gäst/)
    expect(within(cart).getByText('Uppskattat pris, bindande först när offerten signerats.')).toBeInTheDocument()
    expect(api.getQuote).toHaveBeenLastCalledWith('loc-1', expect.objectContaining({
      guests: 30, items: [{ menuItemId: 'm1', quantity: 30 }], fulfilment: 'pickup',
    }))
    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))

    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Fyll i ditt namn.')).toBeInTheDocument()
    const nameInput = screen.getByLabelText('Namn')
    expect(nameInput).toHaveAttribute('aria-invalid', 'true')
    expect(nameInput).toHaveAttribute('aria-describedby', expect.stringMatching(/^catering-error-/))
    expect(nameInput).toHaveFocus()
    expect(document.querySelector('[data-max]')).toHaveAttribute('data-max', firstDate(365))
    await user.type(nameInput, 'Anna Andersson')
    expect(nameInput).not.toHaveAttribute('aria-invalid')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(api.createRequest).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      guests: 30, items: [{ menuItemId: 'm1', quantity: 30 }], customerType: 'private', fulfilment: 'pickup',
      name: 'Anna Andersson', acceptTerms: true, equipmentReturn: 'cleaned',
    }))
    expect(await screen.findByText('Skickad sida')).toBeInTheDocument()
    expect(sessionStorage.length).toBeGreaterThan(0)
  })

  it('says which dates are allowed when the typed date is out of range', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue(TIERS)
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [] })
    api.getQuote.mockResolvedValue({ ...QUOTE, earliestDate: undefined })
    getPublicMenu.mockResolvedValue([{ menuItemId: 'm1', name: 'Lasagne', description: '', price: 50, category: 'mains' }])
    renderCalculator()
    await user.type(await screen.findByLabelText('Portioner Lasagne'), '30')
    await user.type(screen.getByLabelText('Antal gäster'), '30')
    const date = document.querySelector<HTMLInputElement>('[data-max]')!
    await user.clear(date)
    const [y, m, d] = firstDate(400).split('-')
    await user.type(date, `${d}/${m}/${y}`)
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText(
      `Välj ett datum mellan ${formatDate(firstDate(SETTINGS.advanceDays))} och ${formatDate(firstDate(365))}.`)).toBeInTheDocument()
    expect(date).toHaveFocus()
    expect(date).toHaveAttribute('aria-describedby', expect.stringMatching(/^catering-error-/))
  })

  it('keeps a date the guest chose when more guests need a later day, and does not send it', async () => {
    const user = userEvent.setup()
    // Under 50 gäster räcker 5 dagar, annars 20.
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    api.getQuote.mockImplementation(async (_id: string, q: { guests: number }) =>
      // 70 gäster: prisförslaget dröjer.
      q.guests === 70 ? new Promise(() => {})
        : { ...QUOTE, guests: q.guests, earliestDate: firstDate(q.guests < 50 ? 5 : 20) })
    api.createRequest.mockResolvedValue({ requestId: 'req-9', locationId: 'loc-1', token: 'tok-9' })
    renderCalculator()
    const guests = await screen.findByLabelText('Antal gäster')
    await user.type(guests, '20')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '20')
    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.type(screen.getByLabelText('Namn'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    // Avsnittet monteras om när antalet gäster töms: hämta fältet på nytt varje gång.
    const date = () => screen.getByLabelText<HTMLInputElement>(/^Datum/)
    const typeDate = async (iso: string) => {
      await user.clear(date())
      await user.type(date(), formatDate(iso))
    }
    await typeDate(firstDate(10))
    const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('sv-SE',
      { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Stockholm' })
    const early = `För 60 gäster är tidigaste dagen ${dayName(firstDate(20))}. Välj ett nytt datum.`

    await user.clear(guests)
    await user.type(guests, '60')
    expect(await screen.findByText(early)).toBeInTheDocument()
    expect(date()).toHaveValue(formatDate(firstDate(10)))
    expect(date()).toHaveAttribute('aria-invalid', 'true')
    expect(date().getAttribute('aria-describedby')).toBe(screen.getByText(early).id)
    // Kalendern börjar på tidigaste dagen, så att tangenterna fungerar.
    await user.click(screen.getByRole('button', { name: 'Öppna kalender' }))
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-iso', firstDate(20)))
    await user.keyboard('{Escape}')

    const send = () => user.click(screen.getByRole('button', { name: 'Skicka förfrågan' }))
    await send()
    expect(api.createRequest).not.toHaveBeenCalled()
    expect(date()).toHaveFocus()

    // Innan förslaget för ett nytt antal har kommit påstås inget om det antalet.
    fireEvent.change(guests, { target: { value: '70' } })
    await waitFor(() => expect(api.getQuote).toHaveBeenCalledWith('loc-1', expect.objectContaining({ guests: 70 })))
    expect(screen.getByText(early)).toBeInTheDocument()
    expect(screen.queryByText(/För 70 gäster/)).not.toBeInTheDocument()

    // Färre gäster igen: datumet duger och felet försvinner.
    await user.clear(guests)
    await user.type(guests, '20')
    await waitFor(() => expect(date()).not.toHaveAttribute('aria-invalid'))
    expect(screen.queryByText(/tidigaste dagen/)).not.toBeInTheDocument()

    // Ett för tidigt datum som skrivs in får samma fel.
    await user.clear(guests)
    await user.type(guests, '60')
    await screen.findByText(early)
    await typeDate(firstDate(8))
    expect(date()).toHaveValue(formatDate(firstDate(8)))
    expect(screen.getByText(early)).toBeInTheDocument()

    await typeDate(firstDate(25))
    expect(screen.queryByText(early)).not.toBeInTheDocument()
    await send()
    expect(api.createRequest).toHaveBeenCalledWith('loc-1', expect.objectContaining({ deliveryDate: firstDate(25) }))
    expect(api.createRequest.mock.calls[0][1]).not.toHaveProperty('dateChosen')
  })

  it('does not send a passed date when there is no quote', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    api.getQuote.mockRejectedValue(new Error('offline'))
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '30')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '30')
    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.type(screen.getByLabelText('Namn'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    const date = screen.getByLabelText(/^Datum/)
    await user.clear(date)
    await user.type(date, formatDate(firstDate(-1)))
    await user.click(screen.getByRole('button', { name: 'Skicka förfrågan' }))
    expect(api.createRequest).not.toHaveBeenCalled()
    expect(date).toHaveFocus()
    expect(screen.getByText(/^Välj ett datum mellan/)).toBeInTheDocument()
  })

  it('moves the prefilled date to the earliest day for the number of guests', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    api.getQuote.mockResolvedValue({ ...QUOTE, earliestDate: firstDate(20) })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '60')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '60')
    const date = screen.getByLabelText(/^Datum/)
    await waitFor(() => expect(date).toHaveValue(formatDate(firstDate(20))))
    expect(date).not.toHaveAttribute('aria-invalid')
  })

  it('offers the catering packages per guest and asks a company for its signatory', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue({ ...SETTINGS, delivery: true, cleaningFee: 300 })
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({
      dishes: [{ dishId: 'd1', name: 'Kycklingspett', allergens: ['milk'], dietary: ['gluten_free'] }],
      packages: [{ packageId: 'p1', name: 'Buffé Roma', dishIds: ['d1'], minGuests: 20 }],
    })
    api.getQuote.mockResolvedValue({ ...QUOTE, lines: [{ kind: 'package', packageId: 'p1', name: 'Buffé Roma',
      quantity: 40 }], discountPercent: 0, deliveryFee: 59500, distanceKm: 12.4, total: 1039500, totalExVat: 928125, vat: 111375 })
    api.createRequest.mockResolvedValue({ requestId: 'req-9', locationId: 'loc-1', token: 'tok-9' })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '40')
    expect(screen.getAllByText('Innehåller mjölk')).toHaveLength(2)
    expect(screen.getByText('Glutenfri')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Välj Buffé Roma' }))
    expect(screen.getByLabelText('Gäster Buffé Roma')).toHaveValue(40)
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(await within(cart).findByText('Buffé Roma')).toBeInTheDocument()
    expect(within(cart).getByText('40 gäster')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Gatuadress'), 'Storgatan 1')
    await user.type(screen.getByLabelText('Postnummer'), '111 22')
    await user.type(screen.getByLabelText('Ort'), 'Stockholm')
    expect(await within(cart).findByText('Leveransavgift (12,4 km)')).toBeInTheDocument()
    await waitFor(() => expect(api.getQuote).toHaveBeenLastCalledWith('loc-1', expect.objectContaining({
      guests: 40, packages: [{ packageId: 'p1', quantity: 40 }], fulfilment: 'delivery',
      deliveryAddress: { street: 'Storgatan 1', postalCode: '111 22', city: 'Stockholm' },
    })))
    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.click(screen.getByRole('radio', { name: 'Företag' }))
    await user.type(screen.getByRole('textbox', { name: 'Företag' }), 'Acme AB')
    await user.type(screen.getByLabelText('Organisationsnummer'), '556000-1234')
    await user.type(screen.getByLabelText('Kontaktperson'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Fyll i vem som signerar för företaget.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Den som signerar'), 'Karl Ek')
    await user.type(screen.getByLabelText(/^Roll/), 'VD')
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Bekräfta att den som signerar får teckna avtal för företaget.')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /rätt att teckna avtal/ }))
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(api.createRequest).toHaveBeenCalledWith('loc-1', expect.objectContaining({
      customerType: 'company', signatoryName: 'Karl Ek', signatoryRole: 'VD', signatoryAuthority: true,
      packages: [{ packageId: 'p1', quantity: 40 }],
    }))
  })

  it('keeps the requestId for an identical resend and makes a new one after changed_retry or an edit', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    api.getQuote.mockResolvedValue(QUOTE)
    api.createRequest.mockRejectedValue(new TypeError('Failed to fetch'))
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '30')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '30')
    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.type(screen.getByLabelText('Namn'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    const send = () => user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    const ids = () => api.createRequest.mock.calls.map((call) => (call[1] as { requestId: string }).requestId)

    await send()
    api.createRequest.mockRejectedValue(new ApiError(409, 'changed_retry'))
    await send()
    expect(await within(cart).findByRole('alert'))
      .toHaveTextContent('Förfrågan ändrades sedan förra försöket. Tryck på Skicka förfrågan igen.')
    api.createRequest.mockRejectedValue(new TypeError('Failed to fetch'))
    await send()
    await user.type(screen.getByLabelText('Namn'), ' B')
    await send()
    expect(ids()[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(ids()[1]).toBe(ids()[0])
    expect(ids()[2]).not.toBe(ids()[1])
    expect(ids()[3]).not.toBe(ids()[2])
  })

  it('shows the server error, for example outside the delivery area', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('../../shared/api')
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    api.getQuote.mockRejectedValue(new ApiError(409, 'catering_outside_area'))
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '20')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '20')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(await within(cart).findByText(/utanför restaurangens leveransområde/)).toBeInTheDocument()
  })

  it("groups the dishes by the restaurant's own categories", async () => {
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue(TIERS)
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [] })
    menuCategories.list = [{ categoryId: 'pizzor', name: 'Pizzor' }, { categoryId: 'mains', name: 'Husmanskost' }]
    getPublicMenu.mockResolvedValue([
      { menuItemId: 'p1', name: 'Margherita', description: '', price: 110, category: 'pizzor' },
      { menuItemId: 'm1', name: 'Lasagne', description: '', price: 50, category: 'mains' },
    ])
    renderCalculator()
    const pizzor = await screen.findByRole('region', { name: 'Pizzor' })
    // Catering är för ett senare datum: även rätter utanför dagens tider ska med.
    expect(getPublicMenu).toHaveBeenCalledWith('loc-1', { includeUnavailable: true })
    expect(within(pizzor).getByText('Margherita')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Husmanskost' })).getByText('Lasagne')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Övrigt' })).not.toBeInTheDocument()
  })

  it('says who acts when the form cannot load, and tries again in place', async () => {
    const user = userEvent.setup()
    const { ApiError } = await import('../../shared/api')
    api.getSettings.mockRejectedValueOnce(new ApiError(503, 'unavailable')).mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [{ dishId: 'd1', name: 'Kycklingspett' }], packages: [] })
    renderCalculator()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Cateringformuläret kunde inte laddas\. Försök igen, eller ring .+ på /)
    expect(within(alert).getByRole('link')).toHaveAttribute('href', expect.stringMatching(/^tel:/))
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByLabelText('Antal gäster')).toBeInTheDocument()
    expect(api.getSettings).toHaveBeenCalledTimes(2)
  })

  it('says so when the restaurant has catering switched off', async () => {
    api.getSettings.mockResolvedValue({ ...SETTINGS, enabled: false })
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [] })
    getPublicMenu.mockResolvedValue([])
    render(<WithSite path="/catering"><CateringPage /></WithSite>)
    expect(await screen.findByText(/tar inte emot cateringförfrågningar/)).toBeInTheDocument()
  })
})

describe('CateringPage dishes like the menu', () => {
  const DISH = { dishId: 'd1', name: 'Kycklingspett', description: 'Grillad kyckling med citron',
    allergens: ['milk'], imageKey: 'menu-images/t/loc-1/menu/spett.webp', imageFocus: { x: 30, y: 70 } }
  beforeEach(() => {
    configureSiteKit({ menuImageBaseUrl: 'https://cdn.test/' })
    api.getSettings.mockResolvedValue(SETTINGS)
    api.getTiers.mockResolvedValue([])
    api.getQuote.mockResolvedValue(QUOTE)
  })
  afterEach(() => configureSiteKit({ menuImageBaseUrl: '' }))

  it('shows the catering photo of a dish that has one, and the plate letter otherwise', async () => {
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH, { dishId: 'd2', name: 'Sallad' }], packages: [
      { packageId: 'p1', name: 'Buffé', dishIds: ['d1'] }] })
    renderCalculator()
    const rows = await screen.findByRole('region', { name: 'Rätter' })
    const img = within(rows).getByRole('img', { name: 'Kycklingspett' })
    expect(img).toHaveAttribute('src', 'https://cdn.test/menu-images/t/loc-1/menu/spett.webp')
    expect(img.style.objectPosition).toBe('30% 70%')
    expect(within(rows).getByText('S')).toHaveClass('plate-initial')
    // Paketet visar fotot från sin första rätt med foto.
    expect(within(screen.getByRole('region', { name: 'Paket' })).getByRole('img', { name: 'Buffé' }))
      .toHaveAttribute('src', 'https://cdn.test/menu-images/t/loc-1/menu/spett.webp')
  })

  it('a row tap opens the sheet without a price, and its quantity is the order', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH], packages: [] })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '20')
    const open = screen.getByRole('button', { name: 'Kycklingspett' })
    await user.click(open)
    const sheet = screen.getByRole('dialog', { name: 'Kycklingspett' })
    expect(sheet).not.toHaveTextContent(/kr/)
    expect(within(sheet).getByText('Grillad kyckling med citron')).toBeInTheDocument()
    expect(within(sheet).getByRole('img', { name: 'Kycklingspett' })).toBeInTheDocument()
    await user.type(within(sheet).getByLabelText('Portioner'), '20')
    await user.click(within(sheet).getByRole('button', { name: 'Klar' }))
    expect(open).toHaveFocus()
    fireEvent.animationEnd(screen.getByRole('dialog', { hidden: true }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
    expect(screen.getByLabelText('Portioner Kycklingspett')).toHaveValue(20)
    await waitFor(() => expect(api.getQuote).toHaveBeenLastCalledWith('loc-1', expect.objectContaining({
      guests: 20, dishes: [{ dishId: 'd1', quantity: 20 }],
    })))
  })

  it('a package sheet asks for guests and offers all of them', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH], packages: [
      { packageId: 'p1', name: 'Buffé', description: 'Varm buffé', dishIds: ['d1'], minGuests: 20 }] })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '30')
    await user.click(screen.getByRole('button', { name: 'Buffé' }))
    const sheet = screen.getByRole('dialog', { name: 'Buffé' })
    expect(sheet).not.toHaveTextContent(/kr/)
    expect(within(sheet).getByText(/Från 20 gäster/)).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Välj Buffé' }))
    // Välj tar antalet gäster; Alla 30 kommer tillbaka när gästen ändrar.
    await user.click(within(sheet).getByRole('button', { name: 'En gäst färre för Buffé' }))
    await user.click(within(sheet).getByRole('button', { name: 'Alla 30' }))
    expect(within(sheet).getByLabelText('Gäster')).toHaveValue(30)
    expect(within(sheet).queryByRole('button', { name: 'Alla 30' })).toBeNull()
    expect(within(sheet).getByLabelText('Gäster')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByLabelText('Gäster Buffé')).toHaveValue(30)
  })

  it('a chosen package follows the guest count until edited, never under its minimum', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [{ packageId: 'p1', name: 'Buffé', dishIds: [], minGuests: 20 }] })
    renderCalculator()
    await user.click(await screen.findByRole('button', { name: 'Välj Buffé' }))
    const guests = screen.getByLabelText('Antal gäster')
    expect(guests).toHaveValue('20')
    await user.clear(guests)
    await user.type(guests, '45')
    expect(screen.getByLabelText('Gäster Buffé')).toHaveValue(45)
    await user.clear(guests)
    await user.type(guests, '5')
    expect(screen.getByLabelText('Gäster Buffé')).toHaveValue(20)
    await user.click(screen.getByRole('button', { name: 'En gäst till för Buffé' }))
    await user.clear(guests)
    await user.type(guests, '50')
    expect(screen.getByLabelText('Gäster Buffé')).toHaveValue(21)
  })

  it('a package can go to a few of the guests, and its number can be cleared and typed again', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [
      { packageId: 'p1', name: 'Buffé', dishIds: [], minGuests: 20 }, { packageId: 'p2', name: 'Vegetariskt', dishIds: [] }] })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '40')
    await user.click(screen.getByRole('button', { name: 'Välj Vegetariskt' }))
    const veg = screen.getByLabelText('Gäster Vegetariskt')
    await user.clear(veg)
    expect(veg).toBeInTheDocument()
    await user.type(veg, '5')
    await user.tab()
    expect(veg).toHaveValue(5)
    await user.click(screen.getByRole('button', { name: 'Välj Buffé' }))
    const buffet = screen.getByLabelText('Gäster Buffé')
    await user.clear(buffet)
    await user.type(buffet, '3{Enter}')
    expect(buffet).toHaveValue(20)
    expect(api.createRequest).not.toHaveBeenCalled()
    await waitFor(() => expect(api.getQuote.mock.lastCall?.[1].packages).toEqual([
      { packageId: 'p1', quantity: 20 }, { packageId: 'p2', quantity: 5 }]))
  })

  it('the button is pressable from the start and asks only for what is on the page', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH], packages: [] })
    renderCalculator()
    const guests = await screen.findByLabelText('Antal gäster')
    await user.click(screen.getByRole('button', { name: 'Skicka förfrågan' }))
    expect(screen.getByText('Fyll i antal gäster.')).toBeInTheDocument()
    expect(screen.getByText('Välj minst ett paket eller en rätt.')).toBeInTheDocument()
    expect(guests).toHaveFocus()
    await user.type(guests, '30')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '30')
    expect(await screen.findByLabelText('Namn')).not.toHaveAttribute('aria-invalid')
  })

  it('says delivery is priced from the address instead of 0 kr', async () => {
    const user = userEvent.setup()
    api.getSettings.mockResolvedValue({ ...SETTINGS, delivery: true })
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH], packages: [] })
    api.getQuote.mockResolvedValue({ ...QUOTE, deliveryFee: 0, deliveryFeeManual: false })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '30')
    await user.type(screen.getByLabelText('Portioner Kycklingspett'), '30')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(await within(cart).findByText('Leverans räknas på adressen')).toBeInTheDocument()
    expect(within(cart).queryByText('0 kr')).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('a tap on the quantity field does not open the sheet', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [DISH], packages: [] })
    renderCalculator()
    const input = await screen.findByLabelText('Portioner Kycklingspett')
    await user.click(input)
    await user.type(input, '12')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(input).toHaveValue(12)
  })

  it('the regular menu fallback opens the same sheet with its photo', async () => {
    const user = userEvent.setup()
    api.getCateringMenu.mockResolvedValue({ dishes: [], packages: [] })
    getPublicMenu.mockResolvedValue([{ menuItemId: 'm1', name: 'Lasagne', description: '', price: 50, category: 'mains',
      imageKey: 'menu-images/t/loc-1/menu/lasagne.webp' }])
    renderCalculator()
    await user.click(await screen.findByRole('button', { name: 'Lasagne' }))
    const sheet = screen.getByRole('dialog', { name: 'Lasagne' })
    expect(sheet).not.toHaveTextContent(/kr/)
    expect(within(sheet).getByRole('img', { name: 'Lasagne' })).toHaveAttribute('src', 'https://cdn.test/menu-images/t/loc-1/menu/lasagne.webp')
  })
})

describe('CateringRequestPage', () => {
  it('shows the offer and signs it with BankID (QR, then complete)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus
      .mockResolvedValueOnce({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
      .mockResolvedValueOnce({ status: 'complete', request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    expect(await screen.findByText('Din offert')).toBeInTheDocument()
    expect(screen.getByText('”Välkommen!”')).toBeInTheDocument()
    expect(api.getRequest).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1')

    await user.click(screen.getByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.a.0.b')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.a.1.c')
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
    expect(screen.getByText(/Signerad med BankID av Anna Andersson/)).toBeInTheDocument()
    // Varannan fråga bara QR-koden: collect var 2:a sekund.
    expect(api.signingStatus.mock.calls.map((c) => c[3])).toEqual([false, true])
    expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull()
  })

  it('collects only every other second and keeps the last hint on a QR-only answer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockImplementation((...a: unknown[]) => Promise.resolve(a[3]
      ? { status: 'pending', qrData: 'bankid.a.n.q' }
      : { status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.n.c' }))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    for (let i = 0; i < 4; i++) await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await waitFor(() => expect(api.signingStatus.mock.calls.length).toBeGreaterThanOrEqual(4))
    const flags = api.signingStatus.mock.calls.map((c) => c[3])
    expect(flags.slice(0, 4)).toEqual([false, true, false, true])
    expect(screen.getByText('Starta BankID-appen och skanna QR-koden.')).toBeInTheDocument()
  })

  it('hides the QR code and the app link once the app has picked up the order', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'userSign', qrData: 'bankid.a.1.c' })
    const { container } = renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByAltText('QR-kod för BankID')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Öppna BankID på den här enheten' })).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByText('Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.')).toBeInTheDocument()
    expect(container.querySelector('img.bankid-qr')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Öppna BankID på den här enheten' })).toBeNull()
  })

  it('a failed signing scrolls to the error and moves focus there, so the guest sees it', async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockRejectedValue(new ApiError(500, 'boom'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
  })

  it('BankID failed with cancelled shows RFA3, an unknown failed code RFA22', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockResolvedValue({ status: 'failed', hintCode: 'cancelled' })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Åtgärden avbröts. Försök igen.')
    api.signingStatus.mockResolvedValue({ status: 'failed', hintCode: 'somethingNew' })
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Något gick fel. Försök igen.')
  })

  it('the BankID status line is on the page before signing; focus goes into the box and back to Signera after Avbryt', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
    const { container } = renderGuest()
    const sign = await screen.findByRole('button', { name: 'Signera med BankID' })
    const status = container.querySelector('p.bankid-hint')!
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveTextContent('')
    await user.click(sign)
    const box = await screen.findByRole('group', { name: 'Signera med BankID' })
    // Samma element: skärmläsaren läser upp den första texten.
    expect(container.querySelector('p.bankid-hint')).toBe(status)
    expect(status.textContent).not.toBe('')
    expect(box).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toHaveFocus()
    expect(container.querySelector('p.bankid-hint')).toBe(status)
    expect(status).toHaveTextContent('')
  })

  it('Avbryt stops asking BankID and brings back the offer actions', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(screen.queryByRole('button', { name: 'Avböj offerten' })).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Avbryt' }))
    expect(screen.queryByRole('button', { name: 'Godkänn utan BankID' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Avböj offerten' })).toBeInTheDocument()
    // Fliken minns Avbryt (inte en pågående signering), så signingOpen tar inte upp den igen.
    expect(JSON.parse(sessionStorage.getItem('catering-bankid:req-1') ?? '{}')).not.toHaveProperty('startedAt')
    const calls = api.signingStatus.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 5) })
    expect(api.signingStatus).toHaveBeenCalledTimes(calls)
  })

  it('on a phone the app opens only from the guest tap; BankID på en annan enhet shows the QR code', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const ua = vi.spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1')
    try {
      const before = window.location.href
      api.getRequest.mockResolvedValue(guest())
      api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
      api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
      const { container } = renderGuest()
      await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
      const open = await screen.findByRole('link', { name: 'Öppna BankID' })
      expect(window.location.href).toBe(before)
      expect(open.getAttribute('href')).toMatch(/^https:\/\/app\.bankid\.com\/\?autostarttoken=ast&redirect=https?%3A%2F%2F/)
      // Token går aldrig till app.bankid.com: adressen tillbaka har bara ?signering=klar.
      expect(decodeURIComponent(open.getAttribute('href')!.split('redirect=')[1])).toMatch(/\?signering=klar$/)
      expect(open.getAttribute('href')).not.toContain('tok-1')
      expect(screen.getByText('Starta BankID-appen.')).toBeInTheDocument()
      expect(container.querySelector('img.bankid-qr')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'BankID på en annan enhet' }))
      expect(await screen.findByAltText('QR-kod för BankID')).toBeInTheDocument()
      expect(screen.getByText('Starta BankID-appen och skanna QR-koden.')).toBeInTheDocument()
      const here = screen.getByRole('link', { name: 'Öppna BankID på den här enheten' })
      // iOS kan öppna sidan i en ny flik: en kort kopia av token i localStorage, inte i adressen.
      expect(localStorage.getItem('catering-return:req-1')).toBeNull()
      here.addEventListener('click', (e) => e.preventDefault())
      await user.click(here)
      expect(JSON.parse(localStorage.getItem('catering-return:req-1') ?? '{}')).toMatchObject({ token: 'tok-1' })
    } finally {
      ua.mockRestore()
    }
  })

  it('a desktop guest whose QR code was not scanned in time gets the QR text, not "install the app"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockResolvedValue({ status: 'failed', hintCode: 'startFailed' })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Misslyckades att läsa av QR-koden.')
    expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull()
  })

  it('reopened within the BankID order time it picks up the signing without pressing Signera', async () => {
    sessionStorage.setItem('catering-bankid:req-1', JSON.stringify({ requestId: 'req-1', startedAt: Date.now() - 60_000 }))
    api.getRequest.mockResolvedValue(guest())
    api.signingStatus.mockResolvedValue({ status: 'complete',
      request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
    expect(api.startSigning).not.toHaveBeenCalled()
    expect(api.signingStatus).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', false)
    expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull()
  })

  it('an old BankID entry is dropped and nothing is polled', async () => {
    const old = Date.now() - SIGN_RESUME_MS - 1
    sessionStorage.setItem('catering-bankid:req-1', JSON.stringify({ requestId: 'req-1', startedAt: old }))
    api.getRequest.mockResolvedValue(guest())
    renderGuest()
    expect(await screen.findByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(api.signingStatus).not.toHaveBeenCalled()
    // The page drops it in an effect, which may run after the button is on screen.
    await waitFor(() => expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull())
  })

  it.each([
    ['the start answers', (answer: { resolve: (v: unknown) => void }) =>
      answer.resolve({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })],
    ['another tab got there first', (answer: { reject: (e: unknown) => void }) =>
      answer.reject(new ApiError(409, 'signing_in_progress'))],
  ])('closed while BankID is starting, then %s: nothing is written or polled', async (_case, finish) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let answer!: { resolve: (v: unknown) => void; reject: (e: unknown) => void }
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockReturnValue(new Promise((resolve, reject) => { answer = { resolve, reject } }))
    api.signingStatus.mockReturnValue(new Promise(() => {}))
    const page = renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    page.unmount()
    await act(async () => { finish(answer) })
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 3) })
    expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull()
    expect(api.signingStatus).not.toHaveBeenCalled()
  })

  it('closed while it asks about an order after returning to the tab: the late answer starts no polling', async () => {
    let answer!: (r: GuestRequest) => void
    api.getRequest.mockResolvedValueOnce(guest())
    api.getRequest.mockReturnValueOnce(new Promise<GuestRequest>((resolve) => { answer = resolve }))
    api.signingStatus.mockReturnValue(new Promise(() => {}))
    const page = renderGuest()
    await screen.findByRole('button', { name: 'Signera med BankID' })
    await waitFor(() => {
      fireEvent(document, new Event('visibilitychange'))
      expect(api.getRequest).toHaveBeenCalledTimes(2)
    })
    page.unmount()
    await act(async () => { answer(guest({ signingOpen: true })) })
    expect(api.signingStatus).not.toHaveBeenCalled()
  })

  it('remembers a started BankID signing in this tab', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockReturnValue(new Promise(() => {}))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(JSON.parse(sessionStorage.getItem('catering-bankid:req-1') ?? '{}')).toMatchObject({ requestId: 'req-1' })
  })

  it('sign answers complete (signed in the app earlier): shows the signed offer, no new order, no polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'complete',
      request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
    expect(screen.queryByAltText('QR-kod för BankID')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS * 3) })
    expect(api.signingStatus).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('catering-bankid:req-1')).toBeNull()
  })

  it('409 signing_in_progress (another tab started at the same moment): keeps polling that order, no error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockRejectedValue(new ApiError(409, 'signing_in_progress'))
    api.signingStatus
      .mockResolvedValueOnce({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.x.1.q' })
      .mockResolvedValueOnce({ status: 'complete', request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByAltText('QR-kod för BankID')).toHaveAttribute('src', 'data:qr,bankid.x.1.q')
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
  })

  it('BankID invalidParameters on start shows who acts, with the restaurant phone', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ location: { name: 'Anar', phoneNumber: '08-12 34 56' } }))
    api.startSigning.mockRejectedValue(new ApiError(409, 'signing_invalidParameters'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Booqys fel.*ring restaurangen på 08-12 34 56/)
  })

  it('signingOpen from the server picks up the signing on load, also without this tab remembering it', async () => {
    api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
    api.signingStatus.mockResolvedValue({ status: 'complete',
      request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
    expect(api.startSigning).not.toHaveBeenCalled()
    expect(api.signingStatus).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', false)
  })

  it('on a phone a resumed signing without autostarttoken offers Starta om, which starts anew and then Öppna BankID', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const ua = vi.spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1')
    try {
      const before = window.location.href
      api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
      api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
      renderGuest()
      expect(await screen.findByText('Tryck Starta om för att öppna BankID-appen här.')).toBeInTheDocument()
      // RFA1 skulle vilseleda: appen på telefonen hittar inte ordern utan autostarttoken.
      expect(screen.queryByText('Starta BankID-appen.')).toBeNull()
      expect(screen.queryByRole('link', { name: /Öppna BankID/ })).toBeNull()
      expect(await screen.findByRole('button', { name: 'BankID på en annan enhet' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Avbryt' })).toBeInTheDocument()

      // Starta om avbryter ingenting här: ingen avbrottsmarkering, bara en ny start.
      api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.b.0.b', autoStartToken: 'ast2' })
      const polls = api.signingStatus.mock.calls.length
      await user.click(screen.getByRole('button', { name: 'Starta om' }))
      const open = await screen.findByRole('link', { name: 'Öppna BankID' })
      expect(api.startSigning).toHaveBeenCalledTimes(1)
      expect(open.getAttribute('href')).toMatch(/autostarttoken=ast2/)
      expect(document.activeElement).toBe(open)
      // Appen öppnas bara av gästens tryck: ingen navigering efter starten.
      expect(window.location.href).toBe(before)
      expect(screen.queryByRole('button', { name: 'Starta om' })).toBeNull()
      expect(screen.getByText('Starta BankID-appen.')).toBeInTheDocument()
      expect(JSON.parse(sessionStorage.getItem('catering-bankid:req-1') ?? '{}')).toHaveProperty('startedAt')
      await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
      expect(api.signingStatus.mock.calls.length).toBeGreaterThan(polls)
    } finally {
      ua.mockRestore()
    }
  })

  it('Starta om that fails closes the box and says who acts', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36')
    try {
      const user = userEvent.setup()
      api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
      api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
      api.startSigning.mockRejectedValue(new ApiError(409, 'signing_invalidParameters'))
      renderGuest()
      await user.click(await screen.findByRole('button', { name: 'Starta om' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/Booqys fel/)
      expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    } finally {
      ua.mockRestore()
    }
  })

  it('a desktop guest resuming without autostarttoken keeps the QR code and gets no Starta om', async () => {
    api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
    api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'outstandingTransaction', qrData: 'bankid.a.1.c' })
    renderGuest()
    expect(await screen.findByAltText('QR-kod för BankID')).toBeInTheDocument()
    expect(screen.getByText('Starta BankID-appen och skanna QR-koden.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Starta om' })).toBeNull()
  })

  it('after Avbryt in this tab, signingOpen does not bring the BankID box back on reload', async () => {
    sessionStorage.setItem('catering-bankid:req-1', JSON.stringify({ requestId: 'req-1', cancelledAt: Date.now() - 10_000 }))
    api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
    renderGuest()
    expect(await screen.findByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(api.signingStatus).not.toHaveBeenCalled()
  })

  it('back in the tab it asks at once: polls now while signing, and picks up an order signingOpen reports', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    try {
      api.getRequest.mockResolvedValue(guest())
      renderGuest()
      expect(await screen.findByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
      // The button can be in the DOM before the effect that listens for the tab has run (slow runner).
      await act(async () => {})
      // Another device started an order: the server says so when the tab is shown again.
      api.getRequest.mockResolvedValue(guest({ signingOpen: true }))
      api.signingStatus.mockResolvedValue({ status: 'pending', hintCode: 'userSign' })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(await screen.findByText(/Skriv in din säkerhetskod/)).toBeInTheDocument()
      // Real time also runs (shouldAdvanceTime), so a slow runner may add a timer poll: count from here.
      const asked = api.signingStatus.mock.calls.length
      expect(asked).toBeGreaterThanOrEqual(1)
      // While signing: hidden does nothing, visible asks without waiting for the timer.
      hidden.mockReturnValue('hidden')
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(api.signingStatus).toHaveBeenCalledTimes(asked)
      hidden.mockReturnValue('visible')
      api.signingStatus.mockResolvedValue({ status: 'complete',
        request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
      expect(api.signingStatus.mock.calls.length).toBeGreaterThan(asked)
    } finally {
      hidden.mockRestore()
    }
  })

  it('a poll that fails on the network or with 5xx is retried with backoff, and the signing still completes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ApiError(503, 'signing_unavailable'))
      .mockResolvedValueOnce({ status: 'complete', request: guest({ status: 'signed', canSign: false, canPay: true, signedBy: 'Anna Andersson' }) })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    await waitFor(() => expect(api.signingStatus).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByAltText('QR-kod för BankID')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(1_000) })
    await waitFor(() => expect(api.signingStatus).toHaveBeenCalledTimes(2))
    // Backoff: the third try waits 2 s, not 1 s.
    await act(async () => { vi.advanceTimersByTime(1_000) })
    expect(api.signingStatus).toHaveBeenCalledTimes(2)
    await act(async () => { vi.advanceTimersByTime(1_000) })
    expect(await screen.findByText('Offerten är signerad')).toBeInTheDocument()
    // A retry is always a collect, never a QR-only question.
    expect(api.signingStatus.mock.calls.map((c) => c[3])).toEqual([false, false, false])
  })

  it('a poll answered with a 4xx stops at once and says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockRejectedValue(new ApiError(409, 'offer_expired'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    await act(async () => { vi.advanceTimersByTime(SIGN_POLL_MS) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Sista dag att signera har passerat.')
    await act(async () => { vi.advanceTimersByTime(10_000) })
    expect(api.signingStatus).toHaveBeenCalledTimes(1)
  })

  it('gives up after about 30 s of network errors and shows the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', qrData: 'bankid.a.0.b', autoStartToken: 'ast' })
    api.signingStatus.mockRejectedValue(new TypeError('Failed to fetch'))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    for (let t = 0; t < POLL_GIVE_UP_MS + 10_000; t += 1_000) await act(async () => { vi.advanceTimersByTime(1_000) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingen kontakt med restaurangen. Kontrollera din anslutning och försök igen.')
    const calls = api.signingStatus.mock.calls.length
    expect(calls).toBeGreaterThanOrEqual(5)
    expect(calls).toBeLessThanOrEqual(9)
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(20_000) })
    expect(api.signingStatus).toHaveBeenCalledTimes(calls)
  })

  it('a private guest pays after signing, on the page', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ status: 'signed', canSign: false, canPay: true }))
    api.startCheckout.mockResolvedValue({ clientSecret: 'cs_cat_secret', stripeAccount: 'acct_1' })
    confirm.mockResolvedValue({ type: 'success', session: { status: { type: 'complete', paymentStatus: 'paid' } } })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: /^Betala 1\s350 kr$/ }))
    expect(api.startCheckout).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1')
    // Betalningen öppnas överst på sidan: fokus och vyn följer med dit.
    await waitFor(() => expect(document.activeElement).toHaveClass('catering-pay'))
    expect(assign).not.toHaveBeenCalled()
    expect(await screen.findByRole('heading', { name: 'Betala cateringen' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^Betala 1\s350 kr$/ }))
    expect(confirm).toHaveBeenCalledWith({ redirect: 'if_required' })
    expect(await screen.findByText(/Vi bekräftar betalningen/, {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getAllByText('Betalt').length).toBeGreaterThan(0)
  })

  it('a private payment Stripe still processes says so, never Betalt', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ status: 'signed', canSign: false, canPay: true }))
    api.startCheckout.mockResolvedValue({ clientSecret: 'cs_cat_secret', stripeAccount: 'acct_1' })
    confirm.mockResolvedValue({ type: 'success', session: { status: { type: 'complete', paymentStatus: 'unpaid' } } })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: /^Betala 1\s350 kr$/ }))
    await user.click(await screen.findByRole('button', { name: /^Betala 1\s350 kr$/ }))
    expect(await screen.findByText('Sidan uppdateras av sig själv när den är klar.', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByText('Betalningen behandlas')).toBeInTheDocument()
    expect(screen.queryByText('Betalt')).toBeNull()
  })

  it('asks for changes', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest())
    api.requestChange.mockResolvedValue(guest({ status: 'change_requested', canSign: false, changeMessage: '40 portioner' }))
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Be om ändringar' }))
    const box = screen.getByRole('group', { name: 'Be om ändringar' })
    await user.type(within(box).getByRole('textbox'), '40 portioner')
    await user.click(within(box).getByRole('button', { name: 'Skicka till restaurangen' }))
    expect(api.requestChange).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', '40 portioner')
    expect(await screen.findByText('Restaurangen tittar på dina ändringar')).toBeInTheDocument()
  })

  it('shows the cleaning fee as its own line: bleck x price per bleck', async () => {
    api.getRequest.mockResolvedValue(guest({ equipmentReturn: 'not_cleaned',
      offer: { ...guest().offer!, cleaningTrays: 3, cleaningFeePerTray: 9900, cleaningFee: 29700, total: 164700,
        vat: 17646, totalExVat: 147054, equipmentReturn: 'not_cleaned' } }))
    renderGuest()
    expect(await screen.findByText('Rengöringsavgift om utrustningen lämnas tillbaka orengjord: 3 bleck x 99 kr'))
      .toBeInTheDocument()
    expect(screen.getByText('297 kr')).toBeInTheDocument()
    expect(screen.getAllByText('1 647 kr')).toHaveLength(2)
  })

  it('an older offer with a fixed cleaning fee keeps its plain line', async () => {
    api.getRequest.mockResolvedValue(guest({ offer: { ...guest().offer!, cleaningFee: 30000, total: 165000, vat: 17679,
      totalExVat: undefined } }))
    renderGuest()
    expect(await screen.findByText('Rengöringsavgift')).toBeInTheDocument()
    expect(screen.getByText('1 473,21 kr')).toBeInTheDocument()
  })

  it('waits for the restaurant to sign before the guest can', async () => {
    api.getRequest.mockResolvedValue(guest({ canSign: false }))
    renderGuest()
    expect(await screen.findByText(/Restaurangen signerar offerten först/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Signera med BankID' })).not.toBeInTheDocument()
  })

  it("goes to the signing provider's page when it signs there", async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest())
    api.startSigning.mockResolvedValue({ status: 'pending', kind: 'redirect', url: 'https://sign.example/p/1' })
    renderGuest()
    await user.click(await screen.findByRole('button', { name: 'Signera med BankID' }))
    expect(assign).toHaveBeenCalledWith('https://sign.example/p/1')
  })

  it('back from the signing page it checks until the signature is registered', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      api.getRequest.mockResolvedValue(guest())
      api.signingStatus.mockResolvedValueOnce({ status: 'pending' })
        .mockResolvedValueOnce({ status: 'complete', request: guest({ status: 'signed', canSign: false, signedBy: 'Anna Andersson' }) })
      renderGuest('?signering=klar#t=tok-1')
      expect(await screen.findByText(/Kontrollerar signeringen/)).toBeInTheDocument()
      await act(async () => { vi.advanceTimersByTime(RETURN_CHECK_MS) })
      expect(await screen.findByText(/Signerad med BankID av Anna Andersson/)).toBeInTheDocument()
      expect(api.signingStatus).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('back from the signing page it explains a document that timed out', async () => {
    api.getRequest.mockResolvedValue(guest())
    api.signingStatus.mockResolvedValue({ status: 'failed', hintCode: 'timedout' })
    renderGuest('?signering=klar#t=tok-1')
    expect(await screen.findByRole('alert')).toHaveTextContent('Tiden för att signera har gått ut.')
  })

  it('shows no accept-without-BankID route and says signing goes through Booqy', async () => {
    api.getRequest.mockResolvedValue(guest())
    renderGuest()
    expect(await screen.findByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /utan BankID/ })).toBeNull()
    expect(screen.getByText(/Du signerar med BankID via Booqy/)).toBeInTheDocument()
  })

  it('an old simple acceptance stays readable and the signed copy downloads', async () => {
    const user = userEvent.setup()
    api.getRequest.mockResolvedValue(guest({ status: 'signed', canSign: false, customerType: 'company', companyName: 'Acme AB',
      signedBy: 'Karl Ek', signedMethod: 'simple_acceptance', documents: ['offer', 'signed'] }))
    api.documentLink.mockResolvedValue({ url: 'https://s3.example/signed.pdf' })
    renderGuest()
    expect(await screen.findByText(/Godkänd av Karl Ek/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Signerad offert (PDF)' }))
    expect(api.documentLink).toHaveBeenCalledWith('loc-1', 'req-1', 'tok-1', 'signed')
    expect(assign).toHaveBeenCalledWith('https://s3.example/signed.pdf')
  })

  it('without a token it explains the link is incomplete', async () => {
    renderGuest('')
    expect(await screen.findByRole('alert')).toHaveTextContent('Länken är ofullständig')
    expect(api.getRequest).not.toHaveBeenCalled()
  })
})

describe('catering v2 helpers', () => {
  it('splits portions by largest remainder, like the server', () => {
    expect(splitPortions(50, [40, 20, 40])).toEqual([20, 10, 20])
    const seven = splitPortions(7, [33, 33, 34])
    expect(seven.reduce((a, b) => a + b, 0)).toBe(7)
    expect(splitPortions(2, [98, 1, 1])).toEqual([1, 1, 1])
  })

  it('maps the v2 errors to Swedish and points at the field', () => {
    const tooSoon = new ApiError(409, 'catering_too_soon', { error: 'catering_too_soon', field: 'deliveryTime' })
    expect(errorMessage(tooSoon)).toBe('Välj en tid som är minst en timme fram i tiden.')
    expect(errorField(tooSoon)).toBe('deliveryTime')
    expect(errorMessage(new ApiError(409, 'catering_too_soon', { field: 'deliveryDate' }))).toMatch(/^Datumet är för nära/)
    expect(errorMessage(new ApiError(400, 'percents must add up to 100', { field: 'split' })))
      .toBe('Procenten ska bli 100 tillsammans.')
    expect(errorMessage(new ApiError(400, 'percent must be between 1 and 100'))).toBe('Skriv ett heltal mellan 1 och 100.')
    expect(errorField(new ApiError(400, 'percent must be between 1 and 100'))).toBe('split')
    expect(errorMessage(new ApiError(409, 'already_signed'))).toBe('Du har redan signerat. Restaurangen signerar nu.')
    expect(errorMessage(new ApiError(409, 'offer_expired'))).toMatch(/^Sista dag att signera har passerat/)
  })

  it('a status from a newer API does not crash the headline', () => {
    expect(headline('customer_signed')).toBe('Du har signerat. Nu signerar restaurangen.')
    expect(headline('something_new')).toBe('Din cateringförfrågan')
  })
})

describe('CateringPage v2: no dish prices, Leverans, Fördela mängden', () => {
  const MENU = {
    dishes: [
      { dishId: 'd1', name: 'Oxfilé', description: 'Med rödvinssås' },
      { dishId: 'd2', name: 'Sallad' },
      { dishId: 'd3', name: 'Potatissallad' },
    ],
    packages: [{ packageId: 'p1', name: 'Buffé', dishIds: ['d1', 'd2'] }],
  }
  beforeEach(() => {
    api.getSettings.mockResolvedValue({ ...SETTINGS, cleaningFeePerTray: 99 })
    api.getTiers.mockResolvedValue([])
    api.getCateringMenu.mockResolvedValue(MENU)
    api.getQuote.mockResolvedValue({ ...QUOTE, split: true, lines: [
      { kind: 'dish', dishId: 'd1', name: 'Oxfilé', quantity: 20, percent: 40 },
      { kind: 'dish', dishId: 'd2', name: 'Sallad', quantity: 10, percent: 20 },
      { kind: 'dish', dishId: 'd3', name: 'Potatissallad', quantity: 20, percent: 40 },
    ], equipmentReturn: 'not_cleaned', cleaningTrays: 4, cleaningFeePerTray: 9900, cleaningFee: 39600 })
  })

  it('never shows a price per dish or per guest, on the rows or in the popup', async () => {
    const user = userEvent.setup()
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '50')
    const main = document.querySelector('.order-menu')!
    expect(main).not.toHaveTextContent(/kr per|per portion|per gäst/)
    await user.click(screen.getByRole('button', { name: 'Oxfilé' }))
    expect(screen.getByRole('dialog', { name: 'Oxfilé' })).not.toHaveTextContent(/kr/)
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Buffé' }))
    expect(screen.getByRole('dialog', { name: 'Buffé' })).not.toHaveTextContent(/kr/)
  })

  it('the cleaning choice says 99 kr per bleck and what a bleck is', async () => {
    const user = userEvent.setup()
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '50')
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '50')
    expect(await screen.findByRole('radio', { name: /Ej rengjord utrustning \(99 kr per bleck\)/ })).toBeInTheDocument()
    expect(screen.getByText(/Ett bleck är en stor form med mat, cirka 14 portioner/)).toBeInTheDocument()
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(await within(cart).findByText(
      'Rengöringsavgift om utrustningen lämnas tillbaka orengjord: cirka 4 bleck x 99 kr')).toBeInTheDocument()
    expect(within(cart).getByText('396 kr')).toBeInTheDocument()
    expect(within(cart).getByText('Uppskattat pris')).toBeInTheDocument()
  })

  it('Leverans is one group with a date and a time', async () => {
    const user = userEvent.setup()
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '50')
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '50')
    expect(await screen.findByRole('heading', { name: '2. Leverans' })).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Leverans' })
    expect(within(group).getByLabelText('Datum')).toBeInTheDocument()
    expect(within(group).getByLabelText('Tid')).toBeInTheDocument()
    expect(within(group).getByText('När vill du ha maten?')).toBeInTheDocument()
  })

  it('a time less than an hour from now today is stopped at the Tid field', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-01T10:00:00Z') }) // 11:00 in Stockholm
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    api.getSettings.mockResolvedValue({ ...SETTINGS, advanceDays: 0, cleaningFeePerTray: 99 })
    api.getQuote.mockResolvedValue({ ...QUOTE, earliestDate: '2026-12-01' })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '20')
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '20')
    const time = await screen.findByLabelText('Tid')
    await user.clear(time)
    await user.type(time, '11:30')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Välj en tid som är minst en timme fram i tiden.')).toBeInTheDocument()
    expect(time).toHaveFocus()
    expect(time).toHaveAttribute('aria-invalid', 'true')
  })

  it('the server says the time is too soon: the error is shown at the Tid field', async () => {
    const user = userEvent.setup()
    api.createRequest.mockRejectedValue(new ApiError(409, 'catering_too_soon', { error: 'catering_too_soon', field: 'deliveryTime' }))
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '20')
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '20')
    await user.click(await screen.findByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.type(screen.getByLabelText('Namn'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Välj en tid som är minst en timme fram i tiden.')).toBeInTheDocument()
    expect(screen.getByLabelText('Tid')).toHaveFocus()
  })

  it('Fördela mängden: off by default, percents per dish, what is left, Fördela resten, and the payload', async () => {
    const user = userEvent.setup()
    api.createRequest.mockResolvedValue({ requestId: 'req-9', locationId: 'loc-1', token: 'tok-9' })
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '50')
    // Brytaren kommer först när två rätter är valda.
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '1')
    expect(screen.queryByRole('switch')).toBeNull()
    await user.type(screen.getByLabelText('Portioner Sallad'), '1')
    const toggle = screen.getByRole('switch', { name: 'Fördela mängden (valfritt)' })
    expect(toggle).not.toBeChecked()
    expect(screen.queryByLabelText('Andel för Oxfilé (%)')).toBeNull()
    await user.click(toggle)
    const ox = screen.getByLabelText('Andel för Oxfilé (%)')
    expect(ox).toHaveAttribute('inputmode', 'numeric')
    await user.clear(ox)
    await user.type(ox, '40')
    await user.clear(screen.getByLabelText('Andel för Sallad (%)'))
    await user.type(screen.getByLabelText('Andel för Sallad (%)'), '20')
    const left = screen.getByText('Kvar att fördela: 40 %')
    expect(left).toHaveAttribute('aria-live', 'polite')
    const cart = screen.getByRole('complementary', { name: 'Kalkyl' })
    expect(within(cart).getByText(/Fördela 100 % mellan rätterna/)).toBeInTheDocument()

    // Fel summa: felet vid procentrutorna, fokus på den första.
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    expect(await screen.findByText('Procenten ska bli 100 tillsammans. Nu är det 60 %.')).toBeInTheDocument()
    expect(ox).toHaveFocus()
    expect(ox).toHaveAttribute('aria-invalid', 'true')
    expect(ox).toHaveAttribute('aria-describedby', expect.stringMatching(/^catering-error-/))

    await user.type(screen.getByLabelText('Andel för Potatissallad (%)'), '30')
    await user.click(screen.getByRole('button', { name: 'Fördela resten' }))
    expect(screen.getByLabelText('Andel för Potatissallad (%)')).toHaveValue('40')
    expect(screen.getByText('Kvar att fördela: 0 %')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fördela resten' })).toBeDisabled()
    expect(screen.getAllByText('≈ 20 portioner')).toHaveLength(2)
    expect(screen.getByText('≈ 10 portioner')).toBeInTheDocument()
    await waitFor(() => expect(api.getQuote).toHaveBeenLastCalledWith('loc-1', expect.objectContaining({
      guests: 50, split: true,
      dishes: [{ dishId: 'd1', percent: 40 }, { dishId: 'd2', percent: 20 }, { dishId: 'd3', percent: 40 }],
    })))
    expect(await within(cart).findAllByText('40 %')).toHaveLength(2)

    await user.click(screen.getByRole('radio', { name: 'Rengjord utrustning (ingen extra kostnad)' }))
    await user.type(screen.getByLabelText('Namn'), 'Anna Andersson')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Mobilnummer'), '070-123 45 67')
    await user.click(within(cart).getByRole('button', { name: 'Skicka förfrågan' }))
    const sent = api.createRequest.mock.calls[0][1]
    expect(sent).toMatchObject({ split: true, deliveryTime: '12:00' })
    expect(sent.dishes).toEqual([{ dishId: 'd1', percent: 40 }, { dishId: 'd2', percent: 20 }, { dishId: 'd3', percent: 40 }])
    expect(JSON.stringify(sent.dishes)).not.toContain('quantity')
  })

  it('turning the split on starts from the portions, and off goes back to portions', async () => {
    const user = userEvent.setup()
    renderCalculator()
    await user.type(await screen.findByLabelText('Antal gäster'), '50')
    await user.type(screen.getByLabelText('Portioner Oxfilé'), '30')
    await user.type(screen.getByLabelText('Portioner Sallad'), '20')
    await user.click(screen.getByRole('switch', { name: 'Fördela mängden (valfritt)' }))
    expect(screen.getByLabelText('Andel för Oxfilé (%)')).toHaveValue('60')
    expect(screen.getByLabelText('Andel för Sallad (%)')).toHaveValue('40')
    await user.click(screen.getByRole('switch', { name: 'Fördela mängden (valfritt)' }))
    expect(screen.getByLabelText('Portioner Oxfilé')).toHaveValue(30)
    expect(screen.getByLabelText('Portioner Sallad')).toHaveValue(20)
  })
})

describe('CateringRequestPage v2: three dates, three totals, customer signs first', () => {
  const cf = (extra: Partial<GuestRequest> = {}) => guest({ signOrder: 'customer_first', ...extra })

  it('the white receipt has the total, the delivery, the signing day and the payment, above the three sums', async () => {
    api.getRequest.mockResolvedValue(cf({ offer: { ...guest().offer!, validUntil: '2026-11-13' } }))
    renderGuest()
    const receipt = await screen.findByRole('region', { name: 'Offerten i korthet' })
    expect(within(receipt).getByText('Totalt inkl. moms')).toBeInTheDocument()
    expect(within(receipt).getByText('Hämtas fre 20 nov 12:00')).toBeInTheDocument()
    expect(within(receipt).getByText('Signera senast 13 nov')).toBeInTheDocument()
    expect(within(receipt).getByText('Betalas här på sidan när båda har signerat')).toBeInTheDocument()
    expect(within(receipt).queryByText(/Faktura/)).toBeNull()
    expect(within(receipt).getByRole('button', { name: 'Till signering' })).toBeInTheDocument()
    expect(screen.getByText('Pris exkl. moms')).toBeInTheDocument()
    expect(screen.getByText('Moms')).toBeInTheDocument()
    expect(screen.getAllByText('Totalt inkl. moms')).toHaveLength(2)
    expect(screen.getByText('30 portioner')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/Gäller till och med|per portion|à-pris/i)
  })

  it('a company sees when the invoice must be paid, apart from the signing day', async () => {
    api.getRequest.mockResolvedValue(cf({ customerType: 'company', companyName: 'Acme AB', invoiceDueDate: '2026-12-20',
      offer: { ...guest().offer!, invoiceDueDate: '2026-12-20' } }))
    renderGuest()
    const receipt = await screen.findByRole('region', { name: 'Offerten i korthet' })
    expect(within(receipt).getByText('Faktura, betalas senast 20 dec 2026')).toBeInTheDocument()
    expect(within(receipt).getByText(/^Signera senast/)).toBeInTheDocument()
  })

  it('customer first: the guest signs now, with no wait for the restaurant', async () => {
    api.getRequest.mockResolvedValue(cf())
    renderGuest()
    expect(await screen.findByText(/Genom att signera godkänner du offerten\. Restaurangen signerar sedan\./)).toBeInTheDocument()
    expect(screen.queryByText(/Restaurangen signerar offerten först/)).toBeNull()
    expect(screen.queryByText(/Restaurangen har signerat/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Signera med BankID' })).toBeInTheDocument()
  })

  it('after the guest signed: waits for the restaurant, no sign, change or pay buttons', async () => {
    api.getRequest.mockResolvedValue(cf({ status: 'customer_signed', canSign: false, customerSigned: true,
      documents: ['offer'] }))
    renderGuest()
    expect(await screen.findByText('Du har signerat. Nu signerar restaurangen.')).toBeInTheDocument()
    expect(screen.getByText(/Du får ett mejl när avtalet är klart/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Offerten i korthet' })).getByText('Du har signerat.')).toBeInTheDocument()
    for (const name of ['Signera med BankID', 'Be om ändringar', 'Avböj offerten', /^Betala/]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Offerten som PDF' })).toBeInTheDocument()
  })

  it('both signed: a private guest pays here, a company gets the invoice', async () => {
    api.getRequest.mockResolvedValue(cf({ status: 'signed', canSign: false, canPay: true, customerSigned: true,
      payBy: '2026-11-19' }))
    const { unmount } = renderGuest()
    expect(await screen.findByText('Båda har signerat. Betala här för att bekräfta beställningen.')).toBeInTheDocument()
    expect(screen.getByText('Betala senast 19 nov 2026')).toBeInTheDocument()
    unmount()
    api.getRequest.mockResolvedValue(cf({ status: 'signed', canSign: false, customerType: 'company', customerSigned: true }))
    renderGuest()
    expect(await screen.findByText('Båda har signerat. Fakturan skickas till din e-post.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Betala/ })).toBeNull()
  })

  it('the request summary shows the split percents and no prices per dish', async () => {
    api.getRequest.mockResolvedValue(guest({ status: 'requested', canSign: false, offer: undefined,
      request: { lines: [{ kind: 'dish', name: 'Oxfilé', quantity: 20, percent: 40 },
        { kind: 'dish', name: 'Sallad', quantity: 30, percent: 60 }], portions: 50, split: true, ...TOTALS } }))
    renderGuest()
    expect(await screen.findByRole('heading', { name: 'Din förfrågan' })).toBeInTheDocument()
    expect(screen.getByText('40 %')).toBeInTheDocument()
    expect(screen.getByText('20 portioner')).toBeInTheDocument()
    expect(screen.getByText('Uppskattat pris')).toBeInTheDocument()
    expect(screen.getByText('fre 20 nov kl 12:00')).toBeInTheDocument()
  })

  it('an unknown status from a newer API still renders the page', async () => {
    api.getRequest.mockResolvedValue(guest({ status: 'brand_new' as GuestRequest['status'], canSign: false }))
    renderGuest()
    expect(await screen.findByText('Din cateringförfrågan')).toBeInTheDocument()
  })
})
