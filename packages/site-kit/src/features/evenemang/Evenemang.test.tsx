import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'
import { WithSite } from '../../test/siteFixture'
import { siteConfig } from '../../test/siteData'
import BiljettPage from './BiljettPage'
import EvenemangDetaljPage from './EvenemangDetaljPage'
import EvenemangPage from './EvenemangPage'
import TaEmotPage from './TaEmotPage'
import * as api from './eventsApi'
import type { PublicEvent, TicketPageData } from './eventsApi'

vi.mock('./eventsApi', async (orig) => ({
  ...(await orig<typeof import('./eventsApi')>()),
  listEvents: vi.fn(), getEvent: vi.fn(), checkout: vi.fn(), getTickets: vi.fn(),
  giveTicket: vi.fn(), cancelGift: vi.fn(), acceptGift: vi.fn(), listForResale: vi.fn(),
}))
const pay = vi.hoisted(() => ({ stripe: null as Promise<object> | null, confirmPayment: vi.fn() }))
vi.mock('../../shared/payment/stripe', () => ({ stripeFor: () => pay.stripe }))
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: ({ onReady }: { onReady?: () => void }) => {
    queueMicrotask(() => onReady?.())
    return <div>Stripes betalformulär</div>
  },
  useStripe: () => ({ confirmPayment: pay.confirmPayment }),
  useElements: () => ({}),
}))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async (data: string) => `data:image/png;base64,${btoa(data)}`) } }))

const FEATURES = { reservations: true, ordering: false, catering: false, terminal: false, events: true }

function site(path: string, routePath: string, ui: React.ReactNode, config = siteConfig({ features: FEATURES })) {
  return render(
    <WithSite config={config} path={path}>
      <Routes>
        <Route path={routePath} element={ui} />
        <Route path="/biljett" element={<BiljettPage />} />
      </Routes>
    </WithSite>,
  )
}

const EVENT: PublicEvent = {
  eventId: 'ev1abcdef', title: 'Vinprovning', description: 'Fem viner från Rhône.', refundPolicy: 'Ingen återbetalning efter 7 dagar före.',
  perOrderMax: 4,
  occurrences: [
    { occurrenceId: 'ev1abcdef-2026-11-20T18:00:00Z', startAt: '2026-11-20T18:00:00Z', endAt: '2026-11-20T21:00:00Z', left: 3, soldOut: false, salesOpen: true },
    { occurrenceId: 'ev1abcdef-2026-11-27T18:00:00Z', startAt: '2026-11-27T18:00:00Z', endAt: '2026-11-27T21:00:00Z', left: 0, soldOut: true, salesOpen: true },
  ],
  ticketTypes: [
    { typeId: 'vuxen0001', name: 'Vuxen', priceSek: 450, perOrderMax: 4, available: true, includes: 'Fem glas och ost' },
    { typeId: 'tidig0001', name: 'Tidig fågel', priceSek: 350, perOrderMax: 2, available: false },
  ],
}

const TICKETS: TicketPageData = {
  event: { eventId: 'ev1abcdef', title: 'Vinprovning', refundPolicy: null },
  occurrence: { occurrenceId: 'ev1abcdef-2026-11-20T18:00:00Z', startAt: '2026-11-20T18:00:00Z', doorsAt: '2026-11-20T17:30:00Z', status: 'scheduled' },
  location: { locationId: 'loc-1', name: 'Testkrogen City' },
  tickets: [
    { ticketId: 'tk1aaaaaaaa', typeName: 'Vuxen', holderName: 'Sara Ek', status: 'valid', qr: 'tk1aaaaaaaa.0123456789abcdef', priceOre: 45000 },
    { ticketId: 'tk2aaaaaaaa', typeName: 'Vuxen', holderName: 'Sara Ek', status: 'checked_in', priceOre: 45000 },
  ],
  wallet: { apple: false, google: false },
  transferAllowed: true,
  resaleAllowed: false,
}

const LISTINGS = [
  { transferId: 'rs1aaaaaaaa', occurrenceId: EVENT.occurrences[1].occurrenceId, typeId: 'vuxen0001', typeName: 'Vuxen', priceSek: 450, priceOre: 45000 },
  { transferId: 'rs2aaaaaaaa', occurrenceId: EVENT.occurrences[1].occurrenceId, typeId: 'tidig0001', typeName: 'Tidig fågel', priceSek: 350, priceOre: 35000 },
]
const WITH_RESALE: PublicEvent = { ...EVENT, resaleAllowed: true, resale: LISTINGS }

const fillBuyer = () => {
  fireEvent.change(screen.getByLabelText(/^Namn/), { target: { value: 'Sara Ek' } })
  fireEvent.change(screen.getByLabelText(/^E-post/), { target: { value: 'sara@example.se' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  pay.stripe = null
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.mocked(api.getEvent).mockResolvedValue(EVENT)
})

describe('EvenemangPage', () => {
  it('lists the upcoming events with the price or Slutsålt and links each one', async () => {
    vi.mocked(api.listEvents).mockResolvedValue({ events: [
      { eventId: 'ev1abcdef', title: 'Vinprovning', nextOccurrence: '2026-11-20T18:00:00Z', fromPriceSek: 350, soldOut: false },
      { eventId: 'ev2abcdef', title: 'Quiz', nextOccurrence: '2026-11-21T18:00:00Z', fromPriceSek: 100, soldOut: true },
    ] })
    site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(await screen.findByRole('link', { name: 'Vinprovning' })).toHaveAttribute('href', '/evenemang/ev1abcdef')
    expect(screen.getByText('19:00, från 350 kr')).toBeInTheDocument()
    expect(screen.getByText('Slutsålt')).toBeInTheDocument()
    expect(screen.getByText('20', { exact: false, selector: 'strong' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.querySelector('h2')!.textContent)).toEqual(['Vinprovning', 'Quiz'])
  })

  it('one event with an unreadable date never takes the list down', async () => {
    vi.mocked(api.listEvents).mockResolvedValue({ events: [
      { eventId: 'ev1abcdef', title: 'Trasigt', nextOccurrence: '', fromPriceSek: 100, soldOut: false },
      { eventId: 'ev2abcdef', title: 'Quiz', nextOccurrence: '2026-11-20T18:00:00Z', fromPriceSek: 100, soldOut: false, moreDates: 2 }] })
    site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(await screen.findByText('Quiz')).toBeInTheDocument()
    expect(screen.getByText('Trasigt')).toBeInTheDocument()
    expect(screen.getByText(', +2 datum')).toBeInTheDocument()
  })

  it('shows gratis, not från 0 kr, for a free event', async () => {
    vi.mocked(api.listEvents).mockResolvedValue({ events: [
      { eventId: 'ev2abcdef', title: 'Quiz', nextOccurrence: '2026-11-21T18:00:00Z', fromPriceSek: 0, soldOut: false },
    ] })
    site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(await screen.findByText('19:00, gratis')).toBeInTheDocument()
    expect(screen.queryByText(/från 0 kr/)).not.toBeInTheDocument()
  })

  it('shows nothing about events when the API answers 404 (feature off)', async () => {
    vi.mocked(api.listEvents).mockRejectedValue(new ApiError(404, 'not found'))
    site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(await screen.findByText('Inga evenemang just nu.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Vinprovning/ })).not.toBeInTheDocument()
  })
})

describe('EvenemangDetaljPage', () => {
  const open = () => site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />)

  it('the empty list sends the guest to /boka-bord, only with table booking', async () => {
    vi.mocked(api.listEvents).mockResolvedValue({ events: [] } as never)
    const first = site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(await screen.findByRole('link', { name: 'Boka bord' })).toHaveAttribute('href', '/boka-bord')
    first.unmount()
    site('/evenemang', '/evenemang', <EvenemangPage />, siteConfig({ features: { ...FEATURES, reservations: false } }))
    expect(await screen.findByRole('link', { name: 'Se menyn' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Boka bord' })).toBeNull()
  })

  it('says the event is missing on 404', async () => {
    vi.mocked(api.getEvent).mockRejectedValue(new ApiError(404, 'not found'))
    open()
    expect(await screen.findByText('Evenemanget finns inte eller säljs inte längre här.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Evenemang' })).toBeInTheDocument()
  })

  it('shows the dates, disables sold-out ones and caps the count at the seats left', async () => {
    open()
    expect(await screen.findByRole('heading', { name: 'Vinprovning' })).toBeInTheDocument()
    const radios = screen.getAllByRole('radio')
    expect(radios[0]).toBeChecked()
    expect(radios[1]).toBeDisabled()
    expect(screen.getByText('3 platser kvar')).toBeInTheDocument()
    const more = screen.getByRole('button', { name: 'En Vuxen till' })
    for (let i = 0; i < 3; i++) fireEvent.click(more)
    expect(screen.getByLabelText('Antal Vuxen')).toHaveTextContent('3')
    expect(more).toBeDisabled()
    // a sold-out ticket shows one clear badge instead of a dead stepper
    expect(screen.queryByRole('button', { name: 'En Tidig fågel till' })).not.toBeInTheDocument()
    expect(screen.getByText('Slutsåld')).toHaveClass('bq-chip')
    expect(screen.getByText('Totalt 1 350 kr')).toBeInTheDocument()
  })

  it('holds the seats with the chosen lines and buyer, then shows the payment step', async () => {
    vi.mocked(api.checkout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 900, expiresAt: '2026-11-05T12:15:00Z', stripeAccount: 'acct_1' })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fireEvent.click(screen.getByRole('button', { name: 'En Vuxen till' }))
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 900 kr' }))
    expect(screen.getByText('Fyll i ditt namn')).toBeInTheDocument()
    expect(screen.getByText('Fyll i din e-post')).toBeInTheDocument()
    expect(screen.getByLabelText('Namn')).toHaveFocus()
    expect(api.checkout).not.toHaveBeenCalled()
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 900 kr' }))
    await waitFor(() => expect(api.checkout).toHaveBeenCalled())
    const [locationId, body] = vi.mocked(api.checkout).mock.calls[0]
    expect(locationId).toBe('loc-1')
    expect(body).toMatchObject({ occurrenceId: EVENT.occurrences[0].occurrenceId, lines: [{ typeId: 'vuxen0001', qty: 2 }],
      buyerName: 'Sara Ek', buyerEmail: 'sara@example.se' })
    expect(body.orderId).toMatch(/^[0-9a-f]{32}$/)
    expect(await screen.findByText(/Platserna hålls till kl. 13:15/)).toBeInTheDocument()
    expect(screen.getByText('Betalningen är inte tillgänglig just nu.')).toBeInTheDocument()
    expect(window.sessionStorage.getItem('booqy-ticket-purchase')).toContain(body.orderId)
  })

  it('confirms a free order at once (no Stripe)', async () => {
    vi.mocked(api.getEvent).mockResolvedValue({ ...EVENT, ticketTypes: [{ typeId: 'gratis001', name: 'Fri entré', priceSek: 0, perOrderMax: 2, available: true }] })
    vi.mocked(api.checkout).mockResolvedValue({ amountSek: 0, expiresAt: '2026-11-05T12:15:00Z' })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'En Fri entré till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Hämta biljetterna' }))
    expect(await screen.findByRole('heading', { name: 'Klart!' })).toBeInTheDocument()
    expect(screen.getByText(/kommer till din e-post/)).toBeInTheDocument()
  })

  it('explains sold_out, reloads the event and uses a new order id next time', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(409, 'sold_out', { error: 'sold_out', code: 'sold_out' }))
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    expect(await screen.findByText(/Det finns inte så många platser kvar/)).toBeInTheDocument()
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(2))
    vi.mocked(api.checkout).mockResolvedValueOnce({ amountSek: 450, expiresAt: '2026-11-05T12:15:00Z', clientSecret: 's', stripeAccount: 'a' })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(2))
    const ids = vi.mocked(api.checkout).mock.calls.map(([, b]) => b.orderId)
    expect(ids[0]).not.toBe(ids[1])
  })

  it('the payment step starts at its heading, not at the form below it', async () => {
    pay.stripe = Promise.resolve({})
    vi.mocked(api.checkout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 450, expiresAt: '2026-11-20T18:15:00Z', stripeAccount: 'acct_1' })
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    try {
      site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />,
        { ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } })
      fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
      fillBuyer()
      fireEvent.click(screen.getAllByRole('button', { name: /Till betalning/ })[0])
      const step = (await screen.findByRole('heading', { name: 'Betala' })).parentElement
      // Två gånger: när steget visas, och när Stripes formulär är klart och steget har vuxit.
      await waitFor(() => expect(scroll.mock.contexts).toEqual([step, step]))
      expect(scroll.mock.calls).toEqual([[{ block: 'start' }], [{ block: 'start' }]])
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('can buy again right after Ändra biljetterna, with a new order id and no bot check field', async () => {
    vi.mocked(api.checkout).mockResolvedValue({ clientSecret: 's', amountSek: 450, expiresAt: '2026-11-05T12:15:00Z', stripeAccount: 'a' })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra biljetterna' }))
    expect(screen.getByRole('button', { name: 'Till betalning · 450 kr' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(2))
    const bodies = vi.mocked(api.checkout).mock.calls.map(([, b]) => b)
    expect(bodies[0].orderId).not.toBe(bodies[1].orderId)
    for (const body of bodies) expect(Object.keys(body).some((k) => /token/i.test(k))).toBe(false)
  })

  const HELD = { clientSecret: 's', amountSek: 450, expiresAt: '2026-11-05T12:15:00Z', stripeAccount: 'a' }
  const refused = (code: string, status = 409) => new ApiError(status, code, { error: code, code })
  const bodies = () => vi.mocked(api.checkout).mock.calls.map(([, b]) => b)
  const toPay = () => fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
  const chooseOne = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
  }

  it('releases the held seats: the next checkout names the order it replaces', async () => {
    vi.mocked(api.checkout).mockResolvedValue(HELD)
    open()
    await chooseOne()
    toPay()
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra biljetterna' }))
    toPay()
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    expect(bodies()[0]).not.toHaveProperty('replacesOrderId')
    expect(bodies()[1].replacesOrderId).toBe(bodies()[0].orderId)
  })

  it('names the held order after a reload too, but only for the same event', async () => {
    vi.mocked(api.checkout).mockResolvedValue(HELD)
    const first = open()
    await chooseOne()
    toPay()
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    first.unmount()
    const second = open()
    await chooseOne()
    toPay()
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    expect(bodies()[1].replacesOrderId).toBe(bodies()[0].orderId)
    second.unmount()
    api.rememberPurchase({ orderId: 'other', eventId: 'ev2abcdef', title: 'Quiz', amountSek: 100, qty: 1 })
    open()
    await chooseOne()
    toPay()
    await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(3))
    expect(bodies()[2]).not.toHaveProperty('replacesOrderId')
  })

  describe('a reload while the guest holds the last seats', () => {
    const [first, second] = EVENT.occurrences
    const LAST: PublicEvent = {
      ...EVENT, occurrences: [{ ...first, left: 0, soldOut: true }, second],
      ticketTypes: [{ ...EVENT.ticketTypes[0], left: 0, available: false }, EVENT.ticketTypes[1]],
    }
    const until = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

    it('shows their own seats as free, never as Slutsålt, and the next purchase replaces the first', async () => {
      vi.mocked(api.checkout).mockResolvedValue({ ...HELD, expiresAt: until(15) })
      const before = open()
      await chooseOne()
      toPay()
      await screen.findByRole('button', { name: 'Ändra biljetterna' })
      before.unmount()
      vi.mocked(api.getEvent).mockResolvedValue(LAST)
      open()
      expect(await screen.findByText('1 plats kvar')).toBeInTheDocument()
      await chooseOne()
      expect(screen.getByRole('button', { name: 'En Vuxen till' })).toBeDisabled()
      toPay()
      await screen.findByRole('button', { name: 'Ändra biljetterna' })
      expect(bodies()[1].replacesOrderId).toBe(bodies()[0].orderId)
    })

    it.each([
      ['has run out', { orderId: 'o1', minutes: -1 }],
      ['is paid', { orderId: undefined, minutes: 10 }],
    ])('says Slutsålt when the hold %s', async (_, { orderId, minutes }) => {
      api.rememberPurchase({ orderId, eventId: EVENT.eventId, title: 'Vinprovning', amountSek: 450, qty: 1,
        hold: { occurrenceId: first.occurrenceId, lines: [{ typeId: 'vuxen0001', qty: 1 }], resale: [], until: until(minutes) } })
      vi.mocked(api.getEvent).mockResolvedValue(LAST)
      open()
      expect(await screen.findAllByText('Slutsålt')).toHaveLength(2)
    })

    it('keeps the listed ticket they hold, and the event out of Slutsålt in the list', async () => {
      api.rememberPurchase({ orderId: 'o1', eventId: EVENT.eventId, title: 'Vinprovning', amountSek: 450, qty: 1,
        hold: { occurrenceId: second.occurrenceId, lines: [], resale: [LISTINGS[0]], until: until(10) } })
      expect(api.withOwnHold({ ...LAST, resale: [LISTINGS[1]] }).resale).toEqual([LISTINGS[1], LISTINGS[0]])
      expect(api.withOwnHold(LAST).occurrences).toEqual(LAST.occurrences)
      const row = { title: 'x', nextOccurrence: first.startAt, fromPriceSek: 350, soldOut: true }
      vi.mocked(api.listEvents).mockResolvedValue({ events: [{ ...row, eventId: EVENT.eventId }, { ...row, eventId: 'ev2abcdef' }] })
      site('/evenemang', '/evenemang', <EvenemangPage />)
      expect(await screen.findAllByText('Slutsålt')).toHaveLength(1)
    })
  })

  it('a payment that went through is never replaced, not even after a reload', async () => {
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockResolvedValue({ paymentIntent: { status: 'succeeded' } })
    vi.mocked(api.checkout).mockResolvedValue(HELD)
    const paying = () => site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />,
      { ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } })
    paying()
    await chooseOne()
    toPay()
    const payButton = await screen.findByRole('button', { name: 'Betala 450 kr' })
    await waitFor(() => expect(payButton).toBeEnabled())
    fireEvent.click(payButton)
    expect(await screen.findByText('1 biljett')).toBeInTheDocument()
    await waitFor(() => expect(api.rememberedPurchase()?.orderId).toBeUndefined())
  })

  it('shows the thank you page for tickets from its heading, not where the pay button was', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockResolvedValue({ paymentIntent: { status: 'succeeded' } })
    vi.mocked(api.checkout).mockResolvedValue(HELD)
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />,
      { ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } })
    await chooseOne()
    toPay()
    const payButton = await screen.findByRole('button', { name: 'Betala 450 kr' })
    await waitFor(() => expect(payButton).toBeEnabled())
    expect(scrollTo).not.toHaveBeenCalled()
    fireEvent.click(payButton)
    expect(await screen.findByRole('heading', { name: 'Tack för köpet!' })).toBeInTheDocument()
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0 }))
    scrollTo.mockRestore()
  })

  it('previous_order_paid points to the e-mailed tickets and is not sent again', async () => {
    vi.mocked(api.checkout).mockResolvedValueOnce(HELD).mockRejectedValueOnce(refused('previous_order_paid')).mockResolvedValue(HELD)
    open()
    await chooseOne()
    toPay()
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra biljetterna' }))
    toPay()
    expect(await screen.findByText(/redan betalt.*Biljetterna finns i mejlet/)).toBeInTheDocument()
    toPay()
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    expect(bodies()[2]).not.toHaveProperty('replacesOrderId')
  })

  const correctEmail = () => fireEvent.change(screen.getByLabelText(/^E-post/), { target: { value: 'sara.ek@example.se' } })

  it('a lost answer and then a corrected e-mail: sent once more as a new order that replaces the first', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(refused('changed_retry')).mockResolvedValue(HELD)
    open()
    await chooseOne()
    toPay()
    await screen.findByRole('alert')
    correctEmail()
    toPay()
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    expect(bodies()).toHaveLength(3)
    expect(bodies()[1].orderId).toBe(bodies()[0].orderId)
    expect(bodies()[2].orderId).not.toBe(bodies()[0].orderId)
    expect(bodies()[2]).toMatchObject({ replacesOrderId: bodies()[0].orderId, buyerEmail: 'sara.ek@example.se' })
    expect(api.rememberedPurchase()?.orderId).toBe(bodies()[2].orderId)
  })

  it('a lost answer and then other tickets: the new order releases the seats the first may hold', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(HELD)
    open()
    await chooseOne()
    toPay()
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'En Vuxen till' }))
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 900 kr' }))
    await screen.findByRole('button', { name: 'Ändra biljetterna' })
    expect(bodies()[0]).not.toHaveProperty('replacesOrderId')
    expect(bodies()[1].replacesOrderId).toBe(bodies()[0].orderId)
  })

  it('sends it again only once, and never when the tickets themselves changed', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValue(refused('changed_retry'))
    open()
    await chooseOne()
    toPay()
    await screen.findByRole('alert')
    correctEmail()
    toPay()
    expect(await screen.findByText(/Biljetterna har ändrats sedan sidan laddades/)).toBeInTheDocument()
    expect(bodies()).toHaveLength(3)
    toPay()
    await waitFor(() => expect(bodies()).toHaveLength(4))
    await screen.findByRole('button', { name: 'Till betalning · 450 kr' })
    expect(bodies()).toHaveLength(4)
  })

  it('free tickets that were already sent are never ordered twice: contact the restaurant', async () => {
    vi.mocked(api.getEvent).mockResolvedValue({ ...EVENT, ticketTypes: [{ ...EVENT.ticketTypes[0], priceSek: 0 }] })
    vi.mocked(api.checkout).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValue(refused('free_tickets_sent'))
    open()
    await chooseOne()
    const get = async (calls: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Hämta biljetterna' }))
      await waitFor(() => expect(bodies()).toHaveLength(calls))
      await screen.findByRole('button', { name: 'Hämta biljetterna' })
    }
    await get(1)
    correctEmail()
    await get(2)
    expect(await screen.findByText(/redan skickade till den första e-postadressen. Kontakta restaurangen/)).toBeInTheDocument()
    await get(3)
    expect(new Set(bodies().map((b) => b.orderId)).size).toBe(1)
  })

  it('keeps the choice within the seats left after the event is reloaded on sold_out', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(409, 'sold_out', { error: 'sold_out', code: 'sold_out' }))
    vi.mocked(api.getEvent).mockResolvedValueOnce(EVENT).mockResolvedValueOnce({
      ...EVENT, occurrences: [{ ...EVENT.occurrences[0], left: 1 }, EVENT.occurrences[1]],
    })
    open()
    const more = await screen.findByRole('button', { name: 'En Vuxen till' })
    for (let i = 0; i < 3; i++) fireEvent.click(more)
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: /^Till betalning · 1.350 kr$/ }))
    expect(await screen.findByText(/Det finns inte så många platser kvar/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Antal Vuxen')).toHaveTextContent('1'))
    expect(screen.getByText('Totalt 450 kr')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'En Vuxen till' })).toBeDisabled()
    vi.mocked(api.checkout).mockResolvedValueOnce({ amountSek: 450, expiresAt: '2026-11-05T12:15:00Z', clientSecret: 's', stripeAccount: 'a' })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(2))
    expect(vi.mocked(api.checkout).mock.calls[1][1].lines).toEqual([{ typeId: 'vuxen0001', qty: 1 }])
  })

  it('offers listed tickets on a sold-out date and buys them in a resale order', async () => {
    vi.mocked(api.getEvent).mockResolvedValue(WITH_RESALE)
    vi.mocked(api.checkout).mockResolvedValue({ clientSecret: 'pi_2_secret', amountSek: 800, expiresAt: '2026-11-05T12:15:00Z', stripeAccount: 'acct_1' })
    open()
    const radios = await screen.findAllByRole('radio')
    expect(radios[1]).toBeEnabled()
    expect(screen.getByText('Slutsålt, 2 biljetter från andra gäster')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Biljetter från andra gäster' })).not.toBeInTheDocument()  // other date
    fireEvent.click(radios[1])
    expect(screen.getByRole('group', { name: 'Biljetter från andra gäster' })).toBeInTheDocument()
    expect(screen.getByText(/samma pris som de betalade/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'En Vuxen till' })).toBeDisabled()  // no new seats on a sold-out date
    fireEvent.click(screen.getByRole('checkbox', { name: /Vuxen, 450 kr/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Tidig fågel, 350 kr/ }))
    expect(screen.getByText('Totalt 800 kr')).toBeInTheDocument()
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 800 kr' }))
    await waitFor(() => expect(api.checkout).toHaveBeenCalled())
    const body = vi.mocked(api.checkout).mock.calls[0][1]
    expect(body).toMatchObject({ occurrenceId: EVENT.occurrences[1].occurrenceId, resaleTransferIds: ['rs1aaaaaaaa', 'rs2aaaaaaaa'] })
    expect(body.lines).toBeUndefined()
    expect(await screen.findByText(/2 biljetter från andra gäster/)).toBeInTheDocument()
    expect(screen.getByText(/Biljetterna hålls till kl. 13:15/)).toBeInTheDocument()
  })

  it('on a date with only listed tickets the gap points at them', async () => {
    vi.mocked(api.getEvent).mockResolvedValue(WITH_RESALE)
    open()
    fireEvent.click((await screen.findAllByRole('radio'))[1])
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning' }))
    const listed = screen.getByRole('group', { name: 'Biljetter från andra gäster' })
    expect(within(listed).getByText('Välj minst en biljett')).toBeInTheDocument()
    expect(within(listed).getAllByRole('checkbox')[0]).toHaveFocus()
  })

  it('never mixes listed tickets with new seats: picking one clears the other', async () => {
    vi.mocked(api.getEvent).mockResolvedValue({
      ...WITH_RESALE, resale: [{ ...LISTINGS[0], occurrenceId: EVENT.occurrences[0].occurrenceId }],
    })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    expect(screen.getByText('Totalt 450 kr')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /Vuxen, 450 kr/ }))
    expect(screen.getByLabelText('Antal Vuxen')).toHaveTextContent('0')
    expect(screen.getByText('Totalt 450 kr')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'En Vuxen till' }))
    expect(screen.getByRole('checkbox', { name: /Vuxen, 450 kr/ })).not.toBeChecked()
    expect(screen.getByLabelText('Antal Vuxen')).toHaveTextContent('1')
  })

  it('explains resale_taken, reloads and drops the pick', async () => {
    vi.mocked(api.getEvent).mockResolvedValue(WITH_RESALE)
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(409, 'resale_taken', { error: 'resale_taken', code: 'resale_taken' }))
    open()
    fireEvent.click((await screen.findAllByRole('radio'))[1])
    fireEvent.click(screen.getByRole('checkbox', { name: /Vuxen, 450 kr/ }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    expect(await screen.findByText(/Biljetten är inte längre till salu/)).toBeInTheDocument()
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('checkbox', { name: /Vuxen, 450 kr/ })).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning' }))
    expect(screen.getByText('Välj minst en biljett')).toBeInTheDocument()
    expect(api.checkout).toHaveBeenCalledTimes(1)
  })

  it('caps the resale pick at min(perOrderMax, 4)', async () => {
    const four = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ ...LISTINGS[0], transferId: `rs${id}aaaaaaaa`, typeName: `Plats ${i + 1}` }))
    vi.mocked(api.getEvent).mockResolvedValue({ ...WITH_RESALE, perOrderMax: 2, resale: four })
    open()
    fireEvent.click((await screen.findAllByRole('radio'))[1])
    expect(screen.getByText(/högst 2 åt gången/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /Plats 1/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Plats 2/ }))
    expect(screen.getByRole('checkbox', { name: /Plats 3/ })).toBeDisabled()
    vi.mocked(api.getEvent).mockResolvedValue({ ...WITH_RESALE, perOrderMax: 10, resale: four })
    expect(api.resaleMax({ perOrderMax: 10 })).toBe(4)
    expect(api.resaleMax({ perOrderMax: 2 })).toBe(2)
  })

  it('shows no resale section when the restaurant has it off', async () => {
    open()
    await screen.findByRole('heading', { name: 'Vinprovning' })
    expect(screen.queryByText(/från andra gäster/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio')[1]).toBeDisabled()
  })

  describe('back from Klarna without paying (the page loads again)', () => {
    const back = (status: string, minutes = 10) => {
      pay.stripe = Promise.resolve({ retrievePaymentIntent: async () => ({ paymentIntent: { status } }) })
      api.rememberPurchase({
        orderId: 'order1', eventId: 'ev1abcdef', title: 'Vinprovning', amountSek: 900, qty: 2, startAt: '2026-11-20T18:00:00Z', endAt: '2026-11-20T21:00:00Z',
        left: { clientSecret: 'pi_1_secret', stripeAccount: 'acct_1', until: new Date(Date.now() + minutes * 60_000).toISOString() },
      })
      site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />,
        { ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } })
    }

    it('says nothing was charged and shows the same payment while the seats are held', async () => {
      back('requires_action')
      expect(await screen.findByText('Betalningen blev inte klar och inget har dragits.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Betala 900 kr/ })).toBeInTheDocument()
      expect(screen.getByText(/2 biljetter/)).toBeInTheDocument()
    })

    it("closed Klarna's page: the message stands once, at the payment the page scrolls to", async () => {
      window.history.replaceState(null, '', '/evenemang/ev1abcdef?klart=1&redirect_status=failed')
      back('requires_payment_method')
      const button = await screen.findByRole('button', { name: /^Betala 900 kr/ })
      expect(button.closest('form')).toHaveTextContent('Betalningen gick inte igenom och inget har dragits.')
      expect(screen.getAllByText(/inget har dragits/)).toHaveLength(1)
    })

    it('says so above the form when the seats are no longer held', async () => {
      back('requires_action', -1)
      expect(await screen.findByText('Betalningen blev inte klar och inget har dragits.')).toBeInTheDocument()
      expect(screen.getByLabelText(/^Namn/)).toBeInTheDocument()
    })

    it('thanks for a payment that went through', async () => {
      back('succeeded')
      expect(await screen.findByRole('heading', { name: /^Tack/ })).toBeInTheDocument()
      expect(screen.queryByText(/inget har dragits/)).toBeNull()
    })
  })

  it('thanks after the 3-D Secure redirect only when Stripe says it succeeded', async () => {
    window.history.replaceState(null, '', '/evenemang/ev1abcdef?klart=1&redirect_status=succeeded')
    window.sessionStorage.setItem('booqy-ticket-purchase', JSON.stringify({ orderId: 'o', eventId: 'ev1abcdef', title: 'Vinprovning', amountSek: 900, qty: 2,
      left: { clientSecret: 'pi_1_secret', stripeAccount: 'acct_1', until: '2026-11-20T18:00:00Z' } }))
    open()
    expect(screen.getByRole('heading', { name: 'Tack för köpet!' })).toBeInTheDocument()
    expect(window.sessionStorage.getItem('booqy-ticket-purchase')).not.toContain('pi_1_secret')
    expect(screen.getByText('Vinprovning')).toBeInTheDocument()
    expect(screen.getByText('2 biljetter')).toBeInTheDocument()
    expect(screen.getByText('900 kr')).toBeInTheDocument()
    expect(screen.getByText('Biljetterna kommer till din e-post. Visa QR-koden i dörren.')).toBeInTheDocument()
  })

  it('the thank-you receipt has the time and a calendar file with the start and end', () => {
    window.history.replaceState(null, '', '/evenemang/ev1abcdef?klart=1&redirect_status=processing')
    window.sessionStorage.setItem('booqy-ticket-purchase', JSON.stringify({ eventId: 'ev1abcdef', title: 'Vinprovning', amountSek: 900, qty: 2,
      startAt: '2026-11-20T18:00:00Z', endAt: '2026-11-20T21:00:00Z' }))
    open()
    expect(screen.getByText('fredag 20 november kl. 19:00-22:00')).toBeInTheDocument()
    const file = [...document.querySelectorAll('a')].find((a) => a.download === 'evenemang.ics')!
    const ics = decodeURIComponent(file.getAttribute('href')!)
    expect(ics).toContain('DTSTART:20261120T180000Z')
    expect(ics).toContain('DTEND:20261120T210000Z')
    expect(document.body).not.toHaveTextContent(/betald/i)
  })

  it('preselects one ticket only for one date and one ticket type', async () => {
    vi.mocked(api.getEvent).mockResolvedValue({ ...EVENT, occurrences: [EVENT.occurrences[0]], ticketTypes: [EVENT.ticketTypes[0]] })
    open()
    expect(await screen.findByLabelText(`Antal ${EVENT.ticketTypes[0].name}`)).toHaveTextContent('1')
  })

  it('never thanks for a payment Stripe reports as failed', async () => {
    window.history.replaceState(null, '', '/evenemang/ev1abcdef?klart=1&redirect_status=failed')
    open()
    expect(await screen.findByText(/Betalningen gick inte igenom och inget har dragits/)).toHaveTextContent('gärna med ett annat betalsätt.')
    expect(screen.queryByRole('heading', { name: 'Tack för köpet!' })).not.toBeInTheDocument()
  })

  it('names no single method on the pay step: Swish and Klarna can be offered too', async () => {
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockResolvedValue({ paymentIntent: { status: 'requires_payment_method' } })
    vi.mocked(api.checkout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 450, expiresAt: '2026-11-05T12:15:00Z', stripeAccount: 'acct_1' })
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />,
      { ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } })
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    expect(await screen.findByText('Betalningen sker hos Stripe. Dina betaluppgifter går direkt dit och sparas aldrig hos oss.')).toBeInTheDocument()
    expect(screen.queryByText(/Kortuppgifterna/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Betala 450 kr' }))
    expect(await screen.findByText('Betalningen gick inte igenom. Försök igen, gärna med ett annat betalsätt.')).toBeInTheDocument()
  })
})

describe('BiljettPage', () => {
  it('asks for the email link when there is no token', () => {
    site('/biljett', '/x', <span />)
    expect(screen.getByText(/Öppna länken i mejlet/)).toBeInTheDocument()
    expect(api.getTickets).not.toHaveBeenCalled()
  })

  it('shows each ticket with its status, the QR and the code for the door', async () => {
    vi.mocked(api.getTickets).mockResolvedValue(TICKETS)
    site('/biljett#abc.def', '/x', <span />)
    expect(await screen.findByText('Vinprovning')).toBeInTheDocument()
    expect(api.getTickets).toHaveBeenCalledWith('abc.def')
    expect(screen.getByText('Giltig')).toHaveClass('bq-chip--success')
    expect(screen.getByText('Insläppt')).toHaveClass('bq-chip--info')
    const qr = await screen.findByRole('img', { name: 'QR-kod för Vuxen (1 av 2)' })
    expect(qr.getAttribute('src')).toBe(`data:image/png;base64,${btoa('tk1aaaaaaaa.0123456789abcdef')}`)
    expect(screen.getByText('tk1aaaaaaaa.0123456789abcdef')).toBeInTheDocument()
    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(screen.getByText('Insläpp från kl. 18:30')).toBeInTheDocument()
    expect(screen.queryByText(/Wallet/)).not.toBeInTheDocument()
  })

  it('says the link is invalid on 404', async () => {
    vi.mocked(api.getTickets).mockRejectedValue(new ApiError(404, 'not found'))
    site('/biljett#abc.def', '/x', <span />)
    expect(await screen.findByText(/Länken gäller inte/)).toBeInTheDocument()
  })

  it('gives a ticket away and can undo it while it is pending', async () => {
    vi.mocked(api.getTickets).mockResolvedValueOnce(TICKETS)
    vi.mocked(api.giveTicket).mockResolvedValue({ transferId: 't', ticketId: 'tk1aaaaaaaa', status: 'pending' })
    vi.mocked(api.getTickets).mockResolvedValueOnce({ ...TICKETS, tickets: [{ ...TICKETS.tickets[0], pendingTransferId: 'tr1aaaaaaaa' }] })
    site('/biljett#abc.def', '/x', <span />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ge bort biljetten' }))
    fireEvent.change(screen.getByLabelText(/Mottagarens e-post/), { target: { value: 'van@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skicka biljetten' }))
    await waitFor(() => expect(api.giveTicket).toHaveBeenCalled())
    expect(vi.mocked(api.giveTicket).mock.calls[0][1]).toMatchObject({ ticketId: 'tk1aaaaaaaa', toEmail: 'van@example.se' })
    vi.mocked(api.cancelGift).mockResolvedValue(null)
    fireEvent.click(await screen.findByRole('button', { name: 'Ångra gåvan' }))
    await waitFor(() => expect(api.cancelGift).toHaveBeenCalledWith('abc.def', 'tr1aaaaaaaa'))
  })

  it('does not offer the gift when transfers are closed', async () => {
    vi.mocked(api.getTickets).mockResolvedValue({ ...TICKETS, transferAllowed: false })
    site('/biljett#abc.def', '/x', <span />)
    const card = (await screen.findByRole('img', { name: /QR-kod/ })).closest('section') as HTMLElement
    expect(within(card).getByText(/kan inte ges bort eller säljas vidare/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ge bort biljetten' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sälj vidare' })).not.toBeInTheDocument()
  })

  it('lists a ticket for resale at the price paid and can take it back while nobody pays', async () => {
    vi.mocked(api.getTickets).mockResolvedValueOnce({ ...TICKETS, resaleAllowed: true })
    vi.mocked(api.listForResale).mockResolvedValue({ transferId: 't', ticketId: 'tk1aaaaaaaa', status: 'pending', priceOre: 45000 })
    vi.mocked(api.getTickets).mockResolvedValueOnce({ ...TICKETS, resaleAllowed: true, tickets: [{
      ...TICKETS.tickets[0], pendingTransferId: 'rs1aaaaaaaa', resale: 'listed',
      pendingTransfer: { transferId: 'rs1aaaaaaaa', kind: 'resale', status: 'pending', priceOre: 45000 },
    }] })
    site('/biljett#abc.def', '/x', <span />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sälj vidare' }))
    expect(screen.getByText(/läggs ut för 450 kr, samma pris som du betalade/)).toBeInTheDocument()
    expect(api.listForResale).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg ut för 450 kr' }))
    await waitFor(() => expect(api.listForResale).toHaveBeenCalled())
    expect(vi.mocked(api.listForResale).mock.calls[0][1]).toMatchObject({ ticketId: 'tk1aaaaaaaa' })
    expect(vi.mocked(api.listForResale).mock.calls[0][1].transferId).toMatch(/^[0-9a-f]{32}$/)
    expect(await screen.findByText(/till salu för 450 kr på restaurangens evenemangssida/)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /QR-kod/ })).toBeInTheDocument()  // still usable until sold
    vi.mocked(api.cancelGift).mockResolvedValue(null)
    fireEvent.click(screen.getByRole('button', { name: 'Ta bort från försäljning' }))
    await waitFor(() => expect(api.cancelGift).toHaveBeenCalledWith('abc.def', 'rs1aaaaaaaa'))
  })

  it('cannot take a listing back while a buyer is paying, and explains a sold ticket', async () => {
    vi.mocked(api.getTickets).mockResolvedValue({ ...TICKETS, resaleAllowed: true, tickets: [
      { ...TICKETS.tickets[0], pendingTransferId: 'rs1aaaaaaaa', resale: 'listed',
        pendingTransfer: { transferId: 'rs1aaaaaaaa', kind: 'resale', status: 'claimed', priceOre: 45000 } },
      { ticketId: 'tk3aaaaaaaa', typeName: 'Vuxen', holderName: 'Sara Ek', status: 'void', resale: 'sold', priceOre: 45000 },
    ] })
    site('/biljett#abc.def', '/x', <span />)
    expect(await screen.findByText(/Någon håller på att betala för biljetten \(450 kr\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ta bort från försäljning' })).toBeDisabled()
    expect(screen.getByText(/såld vidare och gäller inte längre/)).toBeInTheDocument()
    expect(screen.getAllByText('Ogiltig')).toHaveLength(1)
  })

  it('says before and after listing a gifted ticket that the money goes to its buyer', async () => {
    const gifted = { ...TICKETS.tickets[0], gifted: true }
    vi.mocked(api.getTickets).mockResolvedValueOnce({ ...TICKETS, resaleAllowed: true, tickets: [gifted] })
    vi.mocked(api.listForResale).mockResolvedValue({ transferId: 't', ticketId: 'tk1aaaaaaaa', status: 'pending', priceOre: 45000 })
    vi.mocked(api.getTickets).mockResolvedValueOnce({ ...TICKETS, resaleAllowed: true, tickets: [{
      ...gifted, pendingTransferId: 'rs1aaaaaaaa', resale: 'listed',
      pendingTransfer: { transferId: 'rs1aaaaaaaa', kind: 'resale', status: 'pending', priceOre: 45000 },
    }] })
    site('/biljett#abc.def', '/x', <span />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sälj vidare' }))
    expect(screen.getByText(/samma pris som den köptes för.*450 kr går tillbaka till den som köpte biljetten, inte till dig/)).toBeInTheDocument()
    expect(screen.queryByText(/du betalade/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lägg ut för 450 kr' }))
    expect(await screen.findByText(/till salu för 450 kr.*går pengarna tillbaka till den som köpte biljetten, inte till dig/)).toBeInTheDocument()
    expect(screen.queryByText(/får du pengarna/)).not.toBeInTheDocument()
  })

  it('never promises the holder of a gifted ticket the money while it is paid for or once sold', async () => {
    vi.mocked(api.getTickets).mockResolvedValue({ ...TICKETS, resaleAllowed: true, tickets: [
      { ...TICKETS.tickets[0], gifted: true, pendingTransferId: 'rs1aaaaaaaa', resale: 'listed',
        pendingTransfer: { transferId: 'rs1aaaaaaaa', kind: 'resale', status: 'claimed', priceOre: 45000 } },
      { ticketId: 'tk3aaaaaaaa', typeName: 'Vuxen', holderName: 'Sara Ek', status: 'void', resale: 'sold', priceOre: 45000, gifted: true },
    ] })
    site('/biljett#abc.def', '/x', <span />)
    expect(await screen.findByText(/håller på att betala.*den som köpte biljetten, inte till dig/)).toBeInTheDocument()
    expect(screen.getByText(/såld vidare.*tillbaka till den som köpte biljetten, inte till dig, inom några bankdagar/)).toBeInTheDocument()
    expect(screen.queryByText(/kortet den betalades med/)).not.toBeInTheDocument()
  })

  it('offers only the gift for a free ticket even when resale is on', async () => {
    vi.mocked(api.getTickets).mockResolvedValue({ ...TICKETS, resaleAllowed: true, tickets: [{ ...TICKETS.tickets[0], priceOre: 0 }] })
    site('/biljett#abc.def', '/x', <span />)
    expect(await screen.findByRole('button', { name: 'Ge bort biljetten' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sälj vidare' })).not.toBeInTheDocument()
  })
})

describe('TaEmotPage', () => {
  it('accepts the gift with the name and opens the new ticket page', async () => {
    vi.mocked(api.acceptGift).mockResolvedValue({ ticketToken: 'new.token' })
    vi.mocked(api.getTickets).mockResolvedValue(TICKETS)
    site('/biljett/ta-emot#gift.tok', '/biljett/ta-emot', <TaEmotPage />)
    fireEvent.change(screen.getByLabelText(/Ditt namn/), { target: { value: 'Vân' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ta emot biljetten' }))
    await waitFor(() => expect(api.acceptGift).toHaveBeenCalledWith('gift.tok', 'Vân'))
    await waitFor(() => expect(api.getTickets).toHaveBeenCalledWith('new.token'))
  })

  it('explains a gift that was undone', async () => {
    vi.mocked(api.acceptGift).mockRejectedValue(new ApiError(409, 'invalid_state', { error: 'invalid_state', code: 'invalid_state' }))
    site('/biljett/ta-emot#gift.tok', '/biljett/ta-emot', <TaEmotPage />)
    fireEvent.change(screen.getByLabelText(/Ditt namn/), { target: { value: 'Vân' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ta emot biljetten' }))
    expect(await screen.findByText(/gåvan har ångrats/)).toBeInTheDocument()
  })
})

describe('loading, retry and stale state', () => {
  it('EvenemangPage shows the printing loader and retries a failed load with Försök igen', async () => {
    vi.mocked(api.listEvents).mockRejectedValueOnce(new ApiError(500, 'boom'))
      .mockResolvedValueOnce({ events: [{ eventId: 'ev1abcdef', title: 'Vinprovning', nextOccurrence: '2026-11-20T18:00:00Z', fromPriceSek: 350, soldOut: false }] })
    site('/evenemang', '/evenemang', <EvenemangPage />)
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar evenemang')
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(screen.queryByText(/Ladda om/)).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Vinprovning' })).toBeInTheDocument()
    expect(api.listEvents).toHaveBeenCalledTimes(2)
  })

  it('EvenemangDetaljPage retries a failed load with Försök igen', async () => {
    vi.mocked(api.getEvent).mockRejectedValueOnce(new ApiError(500, 'boom'))
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />)
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar evenemanget')
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('heading', { name: 'Vinprovning' })).toBeInTheDocument()
  })

  it('BiljettPage retries a failed load with Försök igen', async () => {
    vi.mocked(api.getTickets).mockRejectedValueOnce(new ApiError(500, 'boom')).mockResolvedValueOnce(TICKETS)
    site('/biljett#abc.def', '/x', <span />)
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar biljetterna')
    fireEvent.click(await screen.findByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByText('Vinprovning')).toBeInTheDocument()
  })

  it('marks and focuses the e-mail field on invalid_email', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(400, 'invalid_email', { code: 'invalid_email' }))
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    const email = screen.getByLabelText(/^E-post/)
    await waitFor(() => expect(email).toHaveFocus())
    expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(email).toHaveAccessibleDescription('Kontrollera e-postadressen.')
    fireEvent.change(email, { target: { value: 'sara@example.com' } })
    expect(email).not.toHaveAttribute('aria-invalid')
  })

  it('can try again after a failed checkout', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(500, 'boom'))
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    expect(await screen.findByText('Det gick inte att starta köpet. Försök igen.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Till betalning · 450 kr' })).toBeEnabled()
  })

  it('says who acts when the bot check cannot load', async () => {
    vi.mocked(api.checkout).mockRejectedValueOnce(new ApiError(0, 'bot_check_unavailable'))
    site('/evenemang/ev1abcdef', '/evenemang/:eventId', <EvenemangDetaljPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'En Vuxen till' }))
    fillBuyer()
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning · 450 kr' }))
    expect(await screen.findByText(/Säkerhetskontrollen kunde inte laddas/)).toBeInTheDocument()
  })

  it('refetches the ticket in place when a gift hits invalid_state', async () => {
    vi.mocked(api.getTickets).mockResolvedValue(TICKETS)
    vi.mocked(api.giveTicket).mockRejectedValueOnce(new ApiError(409, 'invalid_state', { code: 'invalid_state' }))
    site('/biljett#abc.def', '/x', <span />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ge bort biljetten' }))
    fireEvent.change(screen.getByLabelText(/Mottagarens e-post/), { target: { value: 'van@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Skicka biljetten' }))
    expect(await screen.findByText('Biljetten har ändrats. Vi har hämtat det senaste läget.')).toBeInTheDocument()
    await waitFor(() => expect(api.getTickets).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/Ladda om/)).not.toBeInTheDocument()
  })
})
