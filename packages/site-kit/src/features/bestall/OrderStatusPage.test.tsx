import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import OrderStatusPage, { STATUS_POLL_MS } from './OrderStatusPage'
import { SiteContext } from '../../shared/SiteContext'
import { json, siteConfig } from '../../test/siteData'

const stripe = vi.hoisted(() => ({ confirm: vi.fn(), provider: vi.fn(), mounted: vi.fn() }))
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(async () => ({})) }))
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children, options }: { children: React.ReactNode; options: { clientSecret: string } }) => {
    stripe.provider(options.clientSecret)
    return <div>{children}</div>
  },
  PaymentElement: ({ onReady }: { onReady?: () => void }) => {
    useEffect(() => {
      stripe.mounted()
      onReady?.()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <div>Stripes betalformulär</div>
  },
  useCheckoutElements: () => ({ type: 'success', checkout: { confirm: stripe.confirm } }),
}))

const ID = 'o'.repeat(32)
let fetchMock: ReturnType<typeof vi.fn>
let statuses: Record<string, unknown>[]

function order(extra: Record<string, unknown> = {}) {
  return {
    orderId: ID, locationId: 'loc-1', number: 12, status: 'confirmed', mode: 'pickup',
    lines: [{ menuItemId: 'pizza', name: 'Margherita', unitPrice: 12500, quantity: 2, total: 25000, vatRate: 6 }],
    totalAmount: 25000, readyEstimate: '2026-10-12T16:40:00Z',
    location: { name: 'City', address: 'Gatan 1', phoneNumber: '08-1' }, ...extra,
  }
}

function renderAt(hash = '') {
  window.history.replaceState(null, '', `/bestallning/loc-1/${ID}${hash}`)
  const config = { ...siteConfig(), stripe: { publishableKey: 'pk_test_1', accountId: 'acct_1' } }
  return render(
    <MemoryRouter initialEntries={[`/bestallning/loc-1/${ID}`]}>
      <SiteContext.Provider value={{ config, location: config.locations[0], setLocationId: () => {} }}>
        <Routes>
          <Route path="bestallning/:locationId/:orderId" element={<OrderStatusPage />} />
          <Route path="bestall" element={<p>Beställningssidan</p>} />
        </Routes>
      </SiteContext.Provider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  sessionStorage.clear()
  vi.clearAllMocks()
  statuses = [order()]
  fetchMock = vi.fn(async () => json(statuses.length > 1 ? statuses.shift() : statuses[0]))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('OrderStatusPage', () => {
  it('reads the order with the token from the SMS link', async () => {
    renderAt('#tok-from-sms')
    expect(await screen.findByRole('heading', { level: 1, name: 'Mottagen' })).toBeInTheDocument()
    expect(screen.getByText('#12')).toHaveClass('order-code', 'order-code--waiting')
    expect(screen.getByText('Mottagen')).toBeInTheDocument()
    expect(screen.getByText(/^Klar ca/)).toHaveTextContent('18:40')
    const [, init] = fetchMock.mock.calls[0]
    expect((init as RequestInit).headers).toMatchObject({ 'X-Order-Token': 'tok-from-sms' })
  })

  it('uses the token kept in the tab after Stripe and follows the order until it is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    sessionStorage.setItem(`order-token:${ID}`, 'tok-tab')
    statuses = [order({ status: 'pending_payment', number: undefined }), order({ status: 'ready' })]
    renderAt()
    expect(await screen.findByText('Väntar på betalning')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STATUS_POLL_MS)
    })
    expect(await screen.findByText('Klar att hämta')).toBeInTheDocument()
    expect(screen.getByText(/Hämta hos City - Gatan 1/)).toBeInTheDocument()
  })

  it('shows the table for a QR order and no pill for pickup', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'preparing', mode: 'table', tableLabel: '3' })]
    const first = renderAt()
    expect(await screen.findByText('Bord 3')).toHaveClass('order-place')
    expect(screen.queryByText('Avhämtning')).toBeNull()
    first.unmount()
    statuses = [order({ status: 'preparing', mode: 'table', tableLabel: 'Terrassen' })]
    const named = renderAt()
    expect(await screen.findByText('Terrassen')).toHaveClass('order-place')
    named.unmount()
    statuses = [order({ status: 'preparing' })]
    renderAt()
    expect(await screen.findByRole('heading', { name: 'Tillagas' })).toBeInTheDocument()
    expect(screen.queryByText('Avhämtning')).toBeNull()
  })

  it('names the table in the sentences: "bord 3", an own name as is, else "ditt bord"', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    const cases: [string | undefined, string][] = [['3', 'bord 3'], ['Bar', 'Bar'], ['Bord 7', 'Bord 7'], [undefined, 'ditt bord']]
    for (const [tableLabel, table] of cases) {
      statuses = [order({ status: 'confirmed', mode: 'table', ...(tableLabel ? { tableLabel } : {}) })]
      const view = renderAt()
      expect(await screen.findByRole('heading', { name: 'Mottagen' })).toBeInTheDocument()
      expect(screen.getByText(`Köket har fått beställningen. Vi sms:ar när maten lagas och kommer till ${table}.`)).toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/bord Bar|bord bord/i)
      view.unmount()
    }
  })

  it('tells the guest a failed payment cost nothing', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'failed' })]
    renderAt()
    expect(await screen.findByText('Betalningen gick inte igenom')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Försök betala igen' })).toHaveAttribute('href', '/bestall')
  })

  it('shows how the guest paid under the total, the brand left to the translator alone', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ paymentStatus: 'paid', paidWith: { method: 'card', brand: 'visa', last4: '4242' } })]
    const card = renderAt()
    const line = await screen.findByText(/Betald med/)
    expect(line).toHaveTextContent('Betald med Visa ****4242')
    expect(line).toHaveClass('paid-with')
    expect(screen.getByText('Visa ****4242')).toHaveAttribute('translate', 'no')
    card.unmount()
    statuses = [order({ status: 'ready', paymentStatus: 'paid', paidWith: { method: 'swish' } })]
    const swish = renderAt()
    expect(await screen.findByText(/Betald med/)).toHaveTextContent('Betald med Swish')
    swish.unmount()
    statuses = [order({ paymentStatus: 'paid', paidWith: { method: 'apple_pay', brand: 'visa', last4: '4242' } })]
    const wallet = renderAt()
    expect(await screen.findByText(/Betald med/)).toHaveTextContent('Betald med Apple Pay')
    wallet.unmount()
    statuses = [order({ paymentStatus: 'paid' })]
    renderAt()
    expect(await screen.findByText('Mottagen')).toBeInTheDocument()
    expect(screen.queryByText(/Betald med/)).toBeNull()
  })

  it('while the payment is pending: a hint true for every method and no paid line', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'pending_payment', number: undefined, paymentStatus: 'processing', paidWith: { method: 'klarna' } })]
    renderAt()
    expect(await screen.findByText('Väntar på betalning')).toBeInTheDocument()
    expect(screen.getByText('Oftast några sekunder, ibland längre. Sidan uppdateras av sig själv.')).toBeInTheDocument()
    expect(screen.queryByText(/Betald med/)).toBeNull()
  })

  it.each(['confirmed', 'preparing', 'ready', 'completed'])(
    'a payment after the order\'s day (%s): no promise of food, and how to get the money back', async (status) => {
      sessionStorage.setItem(`order-token:${ID}`, 'tok')
      statuses = [order({ status, paymentStatus: 'paid', paidLate: true })]
      const { container } = renderAt()
      expect(await screen.findByText('Betalningen kom för sent')).toBeInTheDocument()
      expect(screen.getByText(/efter beställningens dag/)).toHaveTextContent(
        'Betalningen kom in efter beställningens dag, så maten lagas inte. Kontakta restaurangen för att få pengarna tillbaka.')
      expect(screen.getByRole('link', { name: /08/ })).toHaveAttribute('href', expect.stringMatching(/^tel:/))
      expect(container.textContent).not.toMatch(/Tack!|Köket|sms|klar|Hämta hos|smaklig|tillagas/i)
      expect(container.querySelector('.flow, .is-success, .stamp-ok, .celebrate')).toBeNull()
    })

  it('a late payment that is cancelled says the whole amount goes back', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'cancelled', paymentStatus: 'refunded', paidLate: true, paidWith: { method: 'swish' } })]
    renderAt()
    expect(await screen.findByText(/betalas tillbaka/)).toHaveTextContent('Hela beloppet, 250 kr, betalas tillbaka via Swish')
    expect(screen.queryByText(/kontakta restaurangen/i)).toBeNull()
  })

  it('a late payment that is refunded but not cancelled never promises the order total: a gift card part is not back', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'confirmed', paymentStatus: 'refunded', paidLate: true, paidWith: { method: 'swish' } })]
    const view = renderAt()
    const notice = await screen.findByText(/betalas tillbaka/)
    expect(notice).toHaveTextContent(
      'Betalningen kom in efter beställningens dag, så maten lagas inte. Det som drogs vid betalningen betalas tillbaka via Swish, oftast inom några minuter. Betalade du en del med presentkort, kontakta restaurangen om den delen.')
    expect(notice).not.toHaveTextContent(/Hela beloppet|250/)
    view.unmount()
    statuses = [order({ status: 'confirmed', paymentStatus: 'refunded', paidLate: true, refundIssue: true })]
    renderAt()
    expect(await screen.findByText(/Återbetalningen gick inte fram/)).toBeInTheDocument()
    expect(screen.queryByText(/betalas tillbaka/)).toBeNull()
  })

  it('a cancelled order: the refund goes back the way it was paid', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'cancelled', paymentStatus: 'refunded', paidWith: { method: 'card', brand: 'visa', last4: '4242' } })]
    const card = renderAt()
    expect(await screen.findByText(/betalas tillbaka/)).toHaveTextContent(
      'Hela beloppet, 250 kr, betalas tillbaka till ditt kort inom några bankdagar.',
    )
    card.unmount()
    statuses = [order({ status: 'cancelled', paymentStatus: 'refunded', paidWith: { method: 'swish' } })]
    renderAt()
    expect(await screen.findByText(/betalas tillbaka/)).toHaveTextContent(
      'Hela beloppet, 250 kr, betalas tillbaka via Swish, oftast inom några minuter.',
    )
  })

  it('says what the gift card and the card paid', async () => {
    statuses = [order({ paidWith: { method: 'card', brand: 'visa', last4: '4242' }, giftCard: { last4: 'K7QM', debitedOre: 10000 } })]
    renderAt('#tok')
    expect((await screen.findByText('Presentkort ****K7QM')).parentElement).toHaveTextContent('100 kr')
    expect(screen.getByText('Visa ****4242').parentElement).toHaveTextContent('150 kr')
  })

  it('a cancelled order paid partly with a gift card: each part goes back where it came from', async () => {
    const card = { paidWith: { method: 'card', brand: 'visa', last4: '4242' } }
    const split = 'Hela beloppet betalas tillbaka: 100 kr till ditt presentkort ****K7QM och 150 kr till ditt kort inom några bankdagar.'
    statuses = [order({ status: 'cancelled', ...card, giftCard: { last4: 'K7QM', debitedOre: 10000, refundedOre: 10000 } })]
    const { unmount } = renderAt('#tok')
    expect(await screen.findByText(/betalas tillbaka/)).toHaveTextContent(split)
    unmount()
    // The gift card part is not booked back yet: the same promise as the e-mail.
    statuses = [order({ status: 'cancelled', ...card, giftCard: { last4: 'K7QM', debitedOre: 10000 } })]
    renderAt('#tok')
    expect(await screen.findByText(/betalas tillbaka/)).toHaveTextContent(split)
  })

  it('a cancelled order paid only with a gift card never mentions a card refund', async () => {
    statuses = [order({ status: 'cancelled', giftCard: { last4: 'K7QM', debitedOre: 25000, refundedOre: 25000 } })]
    renderAt('#tok')
    expect(await screen.findByText(/förs tillbaka/)).toHaveTextContent('Hela beloppet, 250 kr, förs tillbaka till ditt presentkort ****K7QM.')
    expect(screen.queryByText(/till ditt kort/)).toBeNull()
  })

  it('a refund that came back: the restaurant pays back another way, no method promise', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'cancelled', paymentStatus: 'refunded', paidWith: { method: 'swish' }, refundIssue: true })]
    renderAt()
    expect(await screen.findByText(/Återbetalningen gick inte fram/)).toHaveTextContent(
      'Återbetalningen gick inte fram. Restaurangen betalar tillbaka på annat sätt och hör av sig.',
    )
    expect(screen.queryByText(/via Swish/)).toBeNull()
  })

  it.each([
    [{ refundedOre: 5000 }, 'Restaurangen har betalat tillbaka 50 kr till ditt kort inom några bankdagar.'],
    [{ giftCard: { last4: 'K7QM', debitedOre: 10000, refundedOre: 4000 } }, 'Restaurangen har betalat tillbaka 40 kr till ditt presentkort ****K7QM.'],
    [{ refundedOre: 15000, giftCard: { last4: 'K7QM', debitedOre: 10000, refundedOre: 4000 } },
      'Restaurangen har betalat tillbaka 190 kr: 40 kr till ditt presentkort ****K7QM och 150 kr till ditt kort inom några bankdagar.'],
  ])('an order refunded after pickup says what went back and where: %j', async (extra, text) => {
    statuses = [order({ status: 'completed', paymentStatus: 'partly_refunded', paidWith: { method: 'card' }, ...extra })]
    renderAt('#tok')
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('an order that is not refunded says nothing about it', async () => {
    statuses = [order({ status: 'completed', paymentStatus: 'paid', giftCard: { last4: 'K7QM', debitedOre: 10000 } })]
    renderAt('#tok')
    expect(await screen.findByText('Presentkort ****K7QM')).toBeInTheDocument()
    expect(screen.queryByText(/betala(t|r|s) tillbaka/)).toBeNull()
  })

  it('a late payment that went back says the amount; one the restaurant paid by hand says so', async () => {
    statuses = [order({ status: 'confirmed', paymentStatus: 'refunded', paidLate: true, refundedOre: 25000, paidWith: { method: 'swish' } })]
    const view = renderAt('#tok')
    expect(await screen.findByText(/maten lagas inte/)).toHaveTextContent(
      'Restaurangen har betalat tillbaka 250 kr via Swish, oftast inom några minuter.')
    view.unmount()
    statuses = [order({ status: 'confirmed', paymentStatus: 'refunded', paidLate: true, refundIssue: true, refundHandled: true })]
    renderAt('#tok')
    expect(await screen.findByText('Återbetalningen gick inte fram, så restaurangen har betalat tillbaka på annat sätt.')).toBeInTheDocument()
  })

  it('without any token it asks for the link', () => {
    renderAt()
    expect(screen.getByRole('alert')).toHaveTextContent('Länken är ofullständig')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('OrderStatusPage: the guest came back without paying', () => {
  const PAYMENT = { clientSecret: 'cs_1', stripeAccount: 'acct_1', methods: ['card', 'swish'], chargedAmount: 25000 }
  const open = (extra: Record<string, unknown> = {}) =>
    order({ status: 'pending_payment', number: undefined, paymentStatus: 'processing', payment: { ...PAYMENT, ...extra } })
  const waiting = () => order({ status: 'pending_payment', number: undefined, paymentStatus: 'processing' })
  const poll = (times = 1) => act(async () => { await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * times) })
  const NOT_DONE = 'Betalningen blev inte klar'

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
  })

  it('shows the form for the same payment after two open answers in a row', async () => {
    statuses = [open()]
    renderAt()
    expect(await screen.findByText('Väntar på betalning')).toBeInTheDocument()
    expect(screen.queryByText(NOT_DONE)).toBeNull()
    await poll()
    expect(await screen.findByText(NOT_DONE)).toBeInTheDocument()
    expect(screen.queryByText('Väntar på betalning')).toBeNull()
    expect(await screen.findByRole('button', { name: 'Betala 250 kr' })).toBeEnabled()
    expect(stripe.provider).toHaveBeenLastCalledWith('cs_1')
    // No new order: the page only ever reads.
    expect(fetchMock.mock.calls.every(([, init]) => ((init as RequestInit).method ?? 'GET') === 'GET')).toBe(true)
  })

  it('never shows the form when the payment is open once and then paid', async () => {
    statuses = [open(), order({ paymentStatus: 'paid' })]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll()
    expect(await screen.findByText('Mottagen')).toBeInTheDocument()
    expect(stripe.mounted).not.toHaveBeenCalled()
  })

  it('open answers with a waiting one between them do not count as two in a row', async () => {
    statuses = [open(), waiting(), open(), waiting()]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll(3)
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(4)
    expect(stripe.mounted).not.toHaveBeenCalled()
  })

  it('keeps the form mounted between polls, past the wait limit and through one answer without the payment', async () => {
    statuses = [open(), open(), open({ clientSecret: 'cs_1' }), waiting(), open()]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll(4)
    expect(screen.getByText(NOT_DONE)).toBeInTheDocument()
    await poll(45)
    const calls = fetchMock.mock.calls.length
    await poll(2)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
    expect(screen.getByText(NOT_DONE)).toBeInTheDocument()
    expect(screen.queryByText(/Vi har inte fått besked/)).toBeNull()
    expect(stripe.mounted).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['paid', { paymentStatus: 'paid' }, 'Mottagen'],
    ['failed', { status: 'failed' }, 'Betalningen gick inte igenom'],
  ])('%s leaves the form for the normal view', async (_case, extra, text) => {
    statuses = [open(), open(), order(extra)]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll()
    await screen.findByText(NOT_DONE)
    await poll()
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.queryByText('Stripes betalformulär')).toBeNull()
  })

  it('after the payment is confirmed here it waits for the server without the form, from the top of the page', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    stripe.confirm.mockResolvedValue({ type: 'success', session: { status: { type: 'complete', paymentStatus: 'unpaid' } } })
    statuses = [open(), open(), waiting()]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll()
    await user.click(await screen.findByRole('button', { name: 'Betala 250 kr' }))
    await waitFor(() => expect(screen.getByText('Väntar på betalning')).toBeInTheDocument(), { timeout: 3000 })
    expect(screen.queryByText(NOT_DONE)).toBeNull()
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    scrollTo.mockRestore()
  })

  it('charges only what the gift card left, and leads back to change the order', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    statuses = [open({ chargedAmount: 15000 })]
    renderAt()
    await screen.findByText('Väntar på betalning')
    await poll()
    expect(await screen.findByRole('button', { name: 'Betala 150 kr' })).toBeInTheDocument()
    expect(screen.getByText('Presentkort').parentElement).toHaveTextContent('-100 kr')
    await user.click(screen.getByRole('button', { name: 'Ändra beställningen' }))
    expect(await screen.findByText('Beställningssidan')).toBeInTheDocument()
  })
})

describe('OrderStatusPage: the answer first', () => {
  it('offers the way there when the food is ready', async () => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    statuses = [order({ status: 'ready' })]
    renderAt()
    expect(await screen.findByRole('heading', { level: 1, name: 'Klar att hämta' })).toBeInTheDocument()
    expect(screen.getByText('Säg ditt namn eller #12 när du hämtar.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Visa vägen' })).toHaveAttribute('href', expect.stringContaining('query=Gatan%201'))
    expect(screen.getByText('#12')).not.toHaveClass('order-code--waiting')
  })
})

describe('OrderStatusPage for pickup later the same day', () => {
  const SIX = '2026-10-12T16:00:00Z'

  it('says the chosen time, and asks the server less often while it is hours away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-10-12T08:00:00Z') })
    statuses = [order({ pickupAt: SIX, readyEstimate: SIX })]
    renderAt('#tok')
    expect(await screen.findByText(/^Hämtas/)).toHaveTextContent('Hämtas 18:00')
    expect(screen.queryByText(/^Klar ca/)).toBeNull()
    expect(screen.getByText('Maten lagas till 18:00. Vi sms:ar när köket börjar och när den är klar att hämta.')).toBeInTheDocument()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STATUS_POLL_MS * 2)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('says the new time when the payment came too late for the chosen one', async () => {
    statuses = [order({ pickupAt: SIX, readyEstimate: '2026-10-12T16:30:00Z' })]
    renderAt('#tok')
    expect(await screen.findByText(/^Klar ca/)).toHaveTextContent('18:30')
    expect(screen.queryByText(/^Hämtas/)).toBeNull()
  })
})

describe('OrderStatusPage and the cart', () => {
  const unpaid = (orderId: string) => JSON.stringify({ requestId: 'r', orderId, statusToken: 't' })

  beforeEach(() => {
    sessionStorage.setItem(`order-token:${ID}`, 'tok')
    sessionStorage.setItem('order-cart:loc-1', '{"pizza":1}')
    statuses = [order({ paymentStatus: 'paid' })]
  })

  it('empties the cart when the order that was paid is the one the tab is waiting for', async () => {
    sessionStorage.setItem('order-unpaid:loc-1', unpaid(ID))
    renderAt()
    await screen.findByRole('heading', { name: 'Mottagen' })
    await waitFor(() => expect(sessionStorage.getItem('order-cart:loc-1')).toBeNull())
    expect(sessionStorage.getItem('order-unpaid:loc-1')).toBeNull()
  })

  it.each([
    ['a newer unpaid order', unpaid('n'.repeat(32))],
    ['no order placed yet', null],
  ])('keeps a new cart when an older paid order is opened: %s', async (_case, stored) => {
    if (stored) sessionStorage.setItem('order-unpaid:loc-1', stored)
    renderAt()
    await screen.findByRole('heading', { name: 'Mottagen' })
    expect(sessionStorage.getItem('order-cart:loc-1')).toBe('{"pizza":1}')
    expect(sessionStorage.getItem('order-unpaid:loc-1')).toBe(stored)
  })
})
