import { act, render, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCurrentLang } from '../../shared/lang/languages'
import BestallPage from './BestallPage'
import { clearCart, loadCart, loadUnpaid, saveUnpaid } from './orderApi'
import { WithSite } from '../../test/siteFixture'
import { json, siteConfig } from '../../test/siteData'
import { pickOption } from '../../test/select'

const stripe = vi.hoisted(() => ({
  confirm: vi.fn(),
  provider: vi.fn(),
}))
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(async () => ({})) }))
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children, options }: { children: React.ReactNode; options: unknown }) => {
    stripe.provider(options)
    return <div data-testid="stripe-checkout">{children}</div>
  },
  PaymentElement: ({ onReady }: { onReady?: () => void }) => {
    queueMicrotask(() => onReady?.())
    return <div>Stripes betalformulär</div>
  },
  useCheckoutElements: () => ({ type: 'success', checkout: { confirm: stripe.confirm } }),
}))

const MENU = {
  items: [
    { menuItemId: 'pizza', name: 'Margherita', description: '', price: 125, category: 'mains', imageKey: 'k' },
    { menuItemId: 'cola', name: 'Cola', description: '', price: 35.5, category: 'drinks', imageKey: 'k' },
    { menuItemId: 'wine', name: 'Rödvin', description: '', price: 95, category: 'drinks', imageKey: 'k', alcohol: true },
  ],
}

let fetchMock: ReturnType<typeof vi.fn>
let ordering: Record<string, unknown>
let orderResponse: () => Response
const assign = vi.fn()

function config() {
  const c = siteConfig({ features: { reservations: true, ordering: true, catering: false, terminal: false } })
  c.stripe = { publishableKey: 'pk_test_1', accountId: 'acct_1' }
  c.locations[0].ordering = { pickup: true, prepMinutes: 20 }
  return c
}

beforeEach(() => {
  sessionStorage.clear()
  ordering = { open: true, pickup: true, prepMinutes: 20, lastOrderAt: '21:45' }
  orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', clientSecret: 'cs_test_secret',
    stripeAccount: 'acct_1', statusToken: 'tok', totalAmount: 28550 }, 201)
  stripe.confirm.mockReset().mockResolvedValue({ type: 'success', session: { status: { type: 'complete', paymentStatus: 'paid' } } })
  stripe.provider.mockReset()
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/ordering')) return json(ordering)
    if (url.endsWith('/menu')) return json(MENU)
    if (url.endsWith('/order') && init?.method === 'POST') return orderResponse()
    return json({ error: 'not found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  assign.mockReset()
  vi.stubGlobal('location', { ...window.location, assign })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

type User = ReturnType<typeof userEvent.setup>

async function forward(user: User) {
  await user.click(screen.getByRole('button', { name: /^Till kassan/ }))
}

/** Till kassan, och alla uppgifter på en gång. */
async function fill(user: User) {
  await forward(user)
  await user.type(screen.getByLabelText('Namn'), 'Anna')
  await user.type(screen.getByLabelText(/Mobilnummer/), '070-123 45 67')
  await user.type(screen.getByLabelText(/E-post/), 'anna@example.se')
  await user.click(screen.getByRole('checkbox', { name: /inte kan ändras/ }))
}

function postedOrder() {
  const call = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/order') && init?.method === 'POST')
  return call ? JSON.parse(String(call[1]!.body)) : null
}

describe('BestallPage', () => {
  it.each([
    ['the refetch fails', () => json({ error: 'down' }, 503)],
    ['the dish is still on the menu', () => json(MENU)],
  ])('keeps the neutral text and the cart when %s', async (_case, menuResponse) => {
    const user = userEvent.setup()
    orderResponse = () => json({ error: 'menu_item_unavailable' }, 400)
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) return menuResponse()
      if (url.endsWith('/order') && init?.method === 'POST') return orderResponse()
      return json({ error: 'not found' }, 404)
    })
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(
      await screen.findByText('En rätt i varukorgen finns inte längre på menyn. Ta bort den och försök igen.'),
    ).toBeInTheDocument()
    // The refetch has settled once the submit button is no longer busy.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Till betalning · 125 kr' })).not.toHaveClass('is-busy'))
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/menu')).length).toBeGreaterThan(1)
    expect(screen.queryByText(/har tagits bort/)).not.toBeInTheDocument()
    expect(loadCart('loc-1')).toEqual({ pizza: 1 })
  })

  it('drops a dish that expired before checkout by refetching the menu', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ error: 'menu_item_unavailable' }, 400)
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    // Margherita har gått ut när beställningen skickas.
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) return json({ items: MENU.items.filter((d) => d.menuItemId !== 'pizza') })
      if (url.endsWith('/order') && init?.method === 'POST') return orderResponse()
      return json({ error: 'not found' }, 404)
    })
    await user.click(screen.getByRole('button', { name: 'Till betalning · 160,50 kr' }))
    expect(
      await screen.findByText('En rätt i varukorgen finns inte längre på menyn och har tagits bort. Kontrollera beställningen och försök igen.'),
    ).toBeInTheDocument()
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(cart).queryByText('Margherita')).not.toBeInTheDocument()
    expect(within(cart).getByText('Cola')).toBeInTheDocument()
    expect(loadCart('loc-1')).toEqual({ cola: 1 })
  })

  it.each([['en', 'en'], ['ar', 'en']] as const)(
    'asks for messages in English when the guest reads the site in %s', async (lang, sent) => {
      setCurrentLang(lang)
      try {
        const user = userEvent.setup()
        render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
        await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
        await fill(user)
        await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
        await waitFor(() => expect(postedOrder()).toMatchObject({ language: sent }))
      } finally {
        setCurrentLang('sv')
      }
    })

  it('orders for pickup and pays on the page with Stripe in the site style', async () => {
    const user = userEvent.setup()
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
          <Route path="bestallning/:locationId/:orderId" element={<p>Statussidan</p>} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getAllByRole('button', { name: 'En Margherita till' })[0])
    await user.click(screen.getByRole('button', { name: 'Lägg till Cola' }))
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(cart).getByRole('group', { name: 'Antal Margherita i varukorgen' })).toHaveTextContent('2')
    expect(within(cart).getByText('285,50 kr')).toBeInTheDocument()
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 285,50 kr' }))
    expect(postedOrder()).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
      locationId: 'loc-1', mode: 'pickup', items: [{ menuItemId: 'pizza', quantity: 2 }, { menuItemId: 'cola', quantity: 1 }],
      name: 'Anna', phone: '+46701234567', email: 'anna@example.se', language: 'sv', acceptTerms: true,
      embedded: true,
    })
    expect(assign).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(`order-token:${'o'.repeat(32)}`)).toBe('tok')

    // Steg 3: kvittot med Stripes formulär, i sajtens typsnitt och färger, på svenska.
    expect(await screen.findByRole('heading', { name: 'Din beställning' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Beställning: steg 3 av 4' })).toBeInTheDocument()
    const options = stripe.provider.mock.calls[0][0]
    expect(options.clientSecret).toBe('cs_test_secret')
    expect(options.elementsOptions.loader).toBe('never')
    expect(options.elementsOptions.appearance.variables).toMatchObject({ borderRadius: '3px', colorPrimary: '#1a120e' })
    expect(options.elementsOptions.fonts.map((f: { family: string }) => f.family)).toContain('Martian Mono')
    const loadStripe = (await import('@stripe/stripe-js')).loadStripe
    expect(loadStripe).toHaveBeenCalledWith('pk_test_1', { stripeAccount: 'acct_1', locale: 'sv' })

    await user.click(await screen.findByRole('button', { name: 'Betala 285,50 kr' }))
    expect(stripe.confirm).toHaveBeenCalledWith({ redirect: 'if_required' })
    expect(await screen.findByText('Betalt')).toBeInTheDocument()
    expect(await screen.findByText('Statussidan', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(sessionStorage.getItem('order-cart:loc-1')).toBeNull()
  })

  describe('back from Klarna without paying (the page loads again)', () => {
    const NOT_PAID = 'Betalningen avbröts - inget har dragits. Din varukorg finns kvar.'
    const back = (answer: () => Response | Promise<Response>) => {
      const orderId = 'o'.repeat(32)
      saveUnpaid('loc-1', { requestId: 'r'.repeat(32), orderId, statusToken: 'tok', left: true })
      sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ pizza: 1 }))
      const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.includes(orderId) ? answer() : base(url, init)))
      render(
        <WithSite config={config()} path="/bestall">
          <Routes>
            <Route path="bestall" element={<BestallPage />} />
            <Route path="bestallning/:locationId/:orderId" element={<p>Statussidan</p>} />
          </Routes>
        </WithSite>,
      )
    }
    const order = (extra: object) => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', lines: [], totalAmount: 12500, ...extra })

    it('says nothing was charged and keeps the cart', async () => {
      back(() => order({ status: 'pending_payment', payment: { clientSecret: 'cs', stripeAccount: 'acct_1' } }))
      expect(await screen.findByText(NOT_PAID)).toBeInTheDocument()
      expect(loadCart('loc-1')).toEqual({ pizza: 1 })
      expect(loadUnpaid('loc-1')).not.toHaveProperty('left')
    })

    it('goes to the order when the payment did go through', async () => {
      back(() => order({ status: 'confirmed' }))
      expect(await screen.findByText('Statussidan')).toBeInTheDocument()
    })

    it('an answer that comes after a new order was placed says nothing about it', async () => {
      const user = userEvent.setup()
      let settle = () => {}
      const late = new Promise<void>((done) => { settle = done })
      orderResponse = () => json({ orderId: 'n'.repeat(32), locationId: 'loc-1', clientSecret: 'cs_new', stripeAccount: 'acct_1', statusToken: 'tok2', totalAmount: 12500 }, 201)
      back(async () => {
        await late
        return order({ status: 'failed' })
      })
      await screen.findByRole('button', { name: 'Lägg till Cola' })
      await fill(user)
      await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
      await screen.findByText('Stripes betalformulär')
      await act(async () => {
        settle()
        await new Promise((done) => setTimeout(done, 20))
      })
      expect(screen.queryByText(/inget har dragits/)).toBeNull()
      expect(loadUnpaid('loc-1')).toMatchObject({ orderId: 'n'.repeat(32) })
    })

    it('claims nothing when the answer is unclear', async () => {
      back(() => json({ error: 'down' }, 503))
      await waitFor(() => expect(loadUnpaid('loc-1')).not.toHaveProperty('left'))
      await screen.findByRole('button', { name: 'Lägg till Cola' })
      expect(screen.queryByText(NOT_PAID)).toBeNull()
    })
  })

  it('a payment Stripe still processes is not stamped Betalt: the status page takes over', async () => {
    const user = userEvent.setup()
    stripe.confirm.mockResolvedValue({ type: 'success', session: { status: { type: 'complete', paymentStatus: 'unpaid' } } })
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
          <Route path="bestallning/:locationId/:orderId" element={<p>Statussidan</p>} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await user.click(await screen.findByRole('button', { name: 'Betala 285,50 kr' }))
    expect(await screen.findByText('Betalningen behandlas')).toBeInTheDocument()
    expect(screen.queryByText('Betalt')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Betala 285,50 kr' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Ändra beställningen' })).toBeDisabled()
    expect(await screen.findByText('Statussidan', {}, { timeout: 3000 })).toBeInTheDocument()
    // Not paid yet: the cart stays until the status page sees it paid.
    expect(loadCart('loc-1')).toEqual({ cola: 1 })
  })

  async function toPayment() {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await screen.findByRole('button', { name: 'Betala 285,50 kr' })
  }

  it('names only the methods the payment offers in the redirect hint', async () => {
    orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', clientSecret: 'cs_test_secret',
      stripeAccount: 'acct_1', statusToken: 'tok', totalAmount: 28550, methods: ['card', 'swish', 'amazon_pay'] }, 201)
    await toPayment()
    expect(screen.getByText(/Betalningen sker hos Stripe/)).toHaveTextContent(
      'Betalningen sker hos Stripe. Dina betaluppgifter går direkt dit och sparas aldrig hos oss. '
      + 'Med Swish kan du skickas vidare en kort stund för att godkänna.',
    )
    expect(screen.queryByText(/Klarna|Amazon/)).toBeNull()
  })

  it('names no method in the redirect hint when the server does not say which are offered', async () => {
    await toPayment()
    expect(screen.getByText(/Betalningen sker hos Stripe/)).toHaveTextContent(
      'Betalningen sker hos Stripe. Dina betaluppgifter går direkt dit och sparas aldrig hos oss. '
      + 'Ibland skickas du vidare en kort stund för att godkänna betalningen.',
    )
    expect(screen.queryByText(/Swish|Klarna/)).toBeNull()
  })

  it('shows a declined card on the payment ticket and keeps the cart for going back', async () => {
    const user = userEvent.setup()
    stripe.confirm.mockResolvedValue({ type: 'error', error: { message: 'Kortet nekades.' } })
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await user.click(await screen.findByRole('button', { name: 'Betala 285,50 kr' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Kortet nekades.')
    expect(screen.getByRole('button', { name: 'Betala 285,50 kr' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Ändra beställningen' }))
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(cart).getByText('Cola')).toBeInTheDocument()
  })

  it('moves the step row to payment once the order is registered', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    expect(screen.getByRole('list', { name: 'Beställning: steg 1 av 4' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    expect(screen.getByRole('list', { name: 'Beställning: steg 1 av 4' })).toBeInTheDocument()
    await forward(user)
    expect(screen.getByRole('list', { name: 'Beställning: steg 2 av 4' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ändra varukorgen' }))
    await fill(user)
    // Betala är nuvarande steg först när beställningen är registrerad.
    expect(screen.getByRole('list', { name: 'Beställning: steg 2 av 4' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(await screen.findByRole('heading', { name: 'Betala' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Beställning: steg 3 av 4' })).toBeInTheDocument()
    expect(screen.getByText(/sparas aldrig hos oss/)).toBeInTheDocument()
  })

  it('blocks an order above 50 000 kr before sending it', async () => {
    const user = userEvent.setup()
    MENU.items.push({ menuItemId: 'car', name: 'Porsche', description: '', price: 3500000, category: 'mains', imageKey: 'k' })
    try {
      render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
      await user.click(await screen.findByRole('button', { name: 'Lägg till Porsche' }))
      expect(screen.getByRole('alert')).toHaveTextContent('för stor för att betalas online (högst 50 000 kr)')
      expect(screen.getByRole('button', { name: /^Till kassan/ })).toBeDisabled()
      expect(postedOrder()).toBeNull()
    } finally {
      MENU.items.pop()
    }
  })

  it('never goes above 20 of a dish', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    const plus = screen.getAllByRole('button', { name: 'En Margherita till' })[0]
    for (let i = 0; i < 25; i++) if (!(plus as HTMLButtonElement).disabled) await user.click(plus)
    expect(within(screen.getByRole('group', { name: 'Antal Margherita' })).getByText('20')).toBeInTheDocument()
    expect(plus).toBeDisabled()
  })

  it('sends pickup with no table and leaves alcohol out', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('order-table-code', 'code-5')
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    expect(await screen.findByRole('heading', { level: 1, name: 'Beställ för avhämtning' })).toBeInTheDocument()
    expect(screen.getByText('Ej för avhämtning')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lägg till Rödvin' })).not.toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('?table='))).toBe(false)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(postedOrder()).toMatchObject({ mode: 'pickup', items: [{ menuItemId: 'pizza', quantity: 1 }] })
    expect(postedOrder()).not.toHaveProperty('tableCode')
  })

  it('sends a dish\'s wish and allergy with the order, for the kitchen ticket', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByText('Önskemål eller allergi?'))
    await user.type(screen.getByLabelText('Önskemål'), 'ingen lök')
    await user.type(screen.getByLabelText('Allergi'), 'jordnötsallergi')
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(postedOrder()).toMatchObject({
      items: [{ menuItemId: 'pizza', quantity: 1, note: 'ingen lök', allergy: 'jordnötsallergi' }],
    })
  })

  it('sends an old table QR code to the counter, with no order form', async () => {
    render(<WithSite config={config()} path="/bestall?bord=code-5"><BestallPage /></WithSite>)
    expect(screen.getByRole('heading', { level: 1, name: 'Beställ och betala i kassan' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Se menyn' })).toHaveAttribute('href', '/meny')
    expect(screen.getByRole('link', { name: 'Boka bord' })).toHaveAttribute('href', '/boka-bord')
    expect(screen.queryByRole('button', { name: /Lägg till/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('order-table-code')).toBeNull()
  })

  it('leaves out Boka bord on the counter page without bookings', () => {
    const c = config()
    c.tenant.features.reservations = false
    render(<WithSite config={c} path="/bestall?bord=code-5"><BestallPage /></WithSite>)
    expect(screen.getByRole('link', { name: 'Se menyn' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Boka bord' })).not.toBeInTheDocument()
  })

  it('tells the guest to order at the counter when the server refuses table orders', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ error: 'table_ordering_off' }, 410)
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(await screen.findByText('Beställ och betala i kassan i restaurangen.')).toBeInTheDocument()
  })

  it('says when ordering is closed and blocks payment', async () => {
    ordering = { open: false, reason: 'closed', pickup: true }
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    expect((await screen.findAllByText(/utanför öppettiderna|Beställningen öppnar|Sista beställning har passerat/))[0]).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeDisabled()
  })

  it('checks the guest before sending, with no bot check field in the order', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await forward(user)
    const send = () => user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await send()
    // Alla fel på en gång, under sina fält; ett rättat fält blir av med sitt.
    expect(screen.getByLabelText('Namn')).toHaveAccessibleDescription('Fyll i ditt namn.')
    expect(screen.getByLabelText(/Mobilnummer/)).toHaveAccessibleDescription(/giltigt mobilnummer/)
    expect(screen.getByLabelText(/E-post/)).toHaveAccessibleDescription(/giltig e-postadress/)
    expect(screen.getByRole('checkbox', { name: /inte kan ändras/ })).toHaveAccessibleDescription(/Godkänn villkoren för att/)
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    expect(screen.queryByText('Fyll i ditt namn.')).toBeNull()
    await user.type(screen.getByLabelText(/Mobilnummer/), '070-123 45 67')
    await user.type(screen.getByLabelText(/E-post/), 'anna@example.se')
    await send()
    expect(screen.getByText(/Godkänn villkoren för att/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /inte kan ändras/ })).toHaveFocus()
    expect(postedOrder()).toBeNull()
    await user.click(screen.getByRole('checkbox', { name: /inte kan ändras/ }))
    await send()
    await waitFor(() => expect(postedOrder()).not.toBeNull())
    expect(postedOrder()).toMatchObject({ name: 'Anna', email: 'anna@example.se', acceptTerms: true })
    expect(Object.keys(postedOrder()).some((k) => /token/i.test(k))).toBe(false)
  })

  it('explains a closed kitchen from the server', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ error: 'ordering_paused' }, 409)
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Köket har pausat')
    expect(assign).not.toHaveBeenCalled()
  })

  it('asks for everything in one step and keeps what the guest typed when going back to the cart', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    expect(screen.queryByLabelText('Namn')).not.toBeInTheDocument()
    await forward(user)
    expect(screen.getByRole('heading', { name: 'Dina uppgifter' })).toHaveFocus()
    expect(screen.getByRole('list', { name: 'Beställning: steg 2 av 4' })).toBeInTheDocument()
    // Sammanfattningen syns hela vägen: rad, delsumma, moms och totalt.
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(cart).getByText('35,50 kr × 1')).toBeInTheDocument()
    expect(within(cart).getByText('Delsumma')).toBeInTheDocument()
    expect(within(cart).getByText(/^Varav moms (6|12) %$/)).toBeInTheDocument()
    expect(within(cart).getByText('Totalt').nextSibling).toHaveTextContent('35,50 kr')
    // Mobilens "Visa beställning" har samma summa.
    expect(screen.getByText('Visa beställning').nextSibling).toHaveTextContent('35,50 kr')
    await user.type(screen.getByLabelText('Namn'), 'Anna')
    await user.type(screen.getByLabelText(/Mobilnummer/), '070-123 45 67')
    await user.type(screen.getByLabelText(/E-post/), 'anna@example.se')
    // Önskemål är hopfällda tills gästen vill skriva något.
    expect(screen.queryByLabelText('Allergier eller önskemål')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Allergier eller önskemål?' }))
    expect(screen.getByLabelText('Allergier eller önskemål')).toHaveFocus()
    await user.keyboard('Nötter')
    // Villkor och samtycke är två olika rutor; ingen är ikryssad.
    expect(screen.getByRole('checkbox', { name: /inte kan ändras/ })).not.toBeChecked()
    expect(screen.getByText('Läs mer')).toBeInTheDocument()
    expect(screen.getByText(/personuppgiftsansvarig/)).toBeInTheDocument()
    // Inget av gästens uppgifter sparas innan beställningen skickas.
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('Anna')
    expect(postedOrder()).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Ändra varukorgen' }))
    expect(screen.getByRole('heading', { name: 'Din beställning' })).toHaveFocus()
    const tray = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(tray).getByText('Cola')).toBeInTheDocument()
    await forward(user)
    expect(screen.getByRole('heading', { name: 'Dina uppgifter' })).toHaveFocus()
    expect(screen.getByLabelText('Namn')).toHaveValue('Anna')
    expect(screen.getByLabelText(/E-post/)).toHaveValue('anna@example.se')
    expect(screen.getByLabelText('Allergier eller önskemål')).toHaveValue('Nötter')
  })

  it('keeps the cart after a cancelled payment', async () => {
    sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ pizza: 3, junk: 99 }))
    render(<WithSite config={config()} path="/bestall?avbruten=abc"><BestallPage /></WithSite>)
    expect(await screen.findByText(/Betalningen avbröts/)).toBeInTheDocument()
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(await within(cart).findByRole('group', { name: 'Antal Margherita i varukorgen' })).toBeInTheDocument()
  })
})

describe('BestallPage discount code', () => {
  function marketingConfig() {
    const c = config()
    c.tenant.features = { ...c.tenant.features, marketing: true }
    return c
  }

  it('applies the code from the email link and sends it with the order', async () => {
    const user = userEvent.setup()
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/m/code')) {
        return json({ code: 'ABCD-EFGH', percent: 10, minOrderOre: 0, expiresAt: '2026-11-18T10:00:00Z' })
      }
      return base(url, init)
    })
    render(<WithSite config={marketingConfig()} path="/bestall?kod=abcdefgh"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    const cart = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(await within(cart).findByText('Rabatt 10 % (ABCD-EFGH)')).toBeInTheDocument()
    expect(within(cart).getByText('-12,50 kr')).toBeInTheDocument()
    await fill(user)
    expect(screen.getByRole('checkbox', { name: /Skicka mig erbjudanden/ })).not.toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: /Skicka mig erbjudanden/ }))
    await user.click(screen.getByRole('button', { name: 'Till betalning · 112,50 kr' }))
    expect(postedOrder()).toMatchObject({ discountCode: 'ABCD-EFGH', marketingOptIn: true })
  })

  it('explains a code that cannot be used', async () => {
    const user = userEvent.setup()
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/m/code')) return json({ error: 'discount_used' }, 409)
      return base(url, init)
    })
    render(<WithSite config={marketingConfig()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByRole('button', { name: 'Har du en rabattkod?' }))
    await user.type(screen.getByLabelText('Rabattkod'), 'abcd-efgh')
    await user.click(screen.getByRole('button', { name: 'Använd' }))
    expect(await screen.findByText('Koden är redan använd.')).toBeInTheDocument()
  })
})

describe('BestallPage options, allergens and categories', () => {
  const OPTION_MENU = {
    items: [
      { menuItemId: 'pizza', name: 'Margherita', description: '', price: 125, category: 'cpizza', imageKey: null,
        allergens: ['gluten', 'milk'],
        options: [
          { name: 'Storlek', required: true, maxChoices: 1,
            choices: [{ name: 'Normal', price: 0 }, { name: 'Stor', price: 30 }] },
          { name: 'Extra', required: false, maxChoices: 2,
            choices: [{ name: 'Ost', price: 10.5 }, { name: 'Skinka', price: 15 }, { name: 'Oliver', price: 5 }] },
        ] },
      { menuItemId: 'ipa', name: 'IPA', description: '', price: 79, category: 'col', imageKey: 'k' },
    ],
    categories: [{ categoryId: 'cpizza', name: 'Pizzor' }, { categoryId: 'col', name: 'Öl' }],
  }

  it('groups by the restaurant\'s categories, shows allergens and sends the chosen options', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) return json(OPTION_MENU)
      if (url.endsWith('/order') && init?.method === 'POST') return orderResponse()
      return json({ error: 'not found' }, 404)
    })
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
        </Routes>
      </WithSite>,
    )
    expect(await screen.findByRole('heading', { name: 'Pizzor' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Öl' })).toBeInTheDocument()
    expect(screen.getByText('Innehåller: Gluten, Mjölk')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Välj tillval och lägg till Margherita' }))
    const dialog = screen.getByRole('dialog', { name: 'Margherita' })
    await user.click(within(dialog).getByRole('radio', { name: /Stor/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /Ost/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /Skinka/ }))
    // max two extras
    expect(within(dialog).getByRole('checkbox', { name: /Oliver/ })).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: /Lägg till · 180,50 kr/ }))

    expect(screen.getAllByText('Stor, Ost, Skinka').length).toBeGreaterThan(0)
    await fill(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await waitFor(() => expect(postedOrder()).not.toBeNull())
    expect(postedOrder().items).toEqual([{
      menuItemId: 'pizza', quantity: 1,
      options: [{ group: 'Storlek', choice: 'Stor' }, { group: 'Extra', choice: 'Ost' }, { group: 'Extra', choice: 'Skinka' }],
    }])
  })

  it('lets the guest pick and unpick a paid choice in an optional one-choice group', async () => {
    const user = userEvent.setup()
    const menu = {
      items: [{ menuItemId: 'burger', name: 'Burgare', description: '', price: 150, category: 'mains', imageKey: null,
        options: [{ name: 'Extra', required: false, maxChoices: 1,
          choices: [{ name: 'Extra ost', price: 15 }, { name: 'Bacon', price: 20 }] }] }],
    }
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) return json(menu)
      return json({ error: 'not found' }, 404)
    })
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Välj tillval och lägg till Burgare' }))
    const dialog = screen.getByRole('dialog', { name: 'Burgare' })
    expect(within(dialog).getByRole('radio', { name: 'Inget' })).toBeChecked()
    expect(within(dialog).getByRole('button', { name: /Lägg till · 150 kr/ })).toBeEnabled()
    await user.click(within(dialog).getByRole('radio', { name: /Extra ost/ }))
    expect(within(dialog).getByRole('button', { name: /Lägg till · 165 kr/ })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: 'Inget' }))
    expect(within(dialog).getByRole('radio', { name: /Extra ost/ })).not.toBeChecked()
    expect(within(dialog).getByRole('button', { name: /Lägg till · 150 kr/ })).toBeEnabled()
  })
})

describe('BestallPage dishes outside their serving times', () => {
  it('never offers a dish with availableNow false for ordering', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) {
        return json({ items: [...MENU.items, { menuItemId: 'lunch', name: 'Dagens lunch', description: '', price: 120,
          category: 'mains', imageKey: null, availableNow: false }] })
      }
      return json({ error: 'not found' }, 404)
    })
    // Rätten ligger kvar i varukorgen sedan den serverades.
    sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ lunch: 2 }))
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeInTheDocument()
    expect(screen.queryByText('Dagens lunch')).toBeNull()
    expect(screen.queryByRole('link', { name: /Visa beställning/ })).toBeNull()
  })
})

describe('BestallPage gift card, field errors and loading', () => {
  function giftConfig() {
    const c = config()
    c.tenant.features = { ...c.tenant.features, giftCards: true }
    return c
  }

  it('goes straight to the status page when the gift card covers the whole order', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', statusToken: 'tok', totalAmount: 12500,
      giftCard: { last4: '1234', debitedOre: 12500 }, chargedAmount: 0 }, 201)
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
          <Route path="bestallning/:locationId/:orderId" element={<p>Statussidan</p>} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(await screen.findByText('Statussidan')).toBeInTheDocument()
    expect(stripe.provider).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('order-cart:loc-1')).toBeNull()
    expect(sessionStorage.getItem(`order-token:${'o'.repeat(32)}`)).toBe('tok')
  })

  it('charges only the rest after a partial gift card and shows the card in the summary', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', clientSecret: 'cs_test_secret',
      stripeAccount: 'acct_1', statusToken: 'tok', totalAmount: 12500,
      giftCard: { last4: '1234', debitedOre: 10000 }, chargedAmount: 2500 }, 201)
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(await screen.findByRole('button', { name: 'Betala 25 kr' })).toBeInTheDocument()
    const side = screen.getByRole('complementary', { name: 'Din beställning' })
    expect(within(side).getByText('Presentkort ****1234').nextSibling).toHaveTextContent('-100 kr')
    expect(within(side).getByText('Totalt').nextSibling).toHaveTextContent('25 kr')
  })

  it('names a refused gift card and puts the guest back in the code field', async () => {
    const user = userEvent.setup()
    orderResponse = () => json({ error: 'gift_card_not_found' }, 409)
    render(<WithSite config={giftConfig()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await user.click(await screen.findByRole('button', { name: 'Har du ett presentkort?' }))
    await user.type(screen.getByLabelText(/Presentkortskod/), 'abcd-efgh-ijkl-mnop')
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Presentkortskoden känns inte igen. Kontrollera koden.')
    const field = screen.getByLabelText(/Presentkortskod/)
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAttribute('aria-describedby', 'order-error')
  })

  it('marks and focuses the field that is missing', async () => {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await forward(user)
    const send = () => user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await send()
    const name = screen.getByLabelText('Namn')
    expect(name).toHaveFocus()
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAttribute('aria-describedby', 'order-error-name')
    // Alla fel på en gång, under sina fält.
    expect(screen.getByLabelText(/Mobilnummer/)).toHaveAttribute('aria-invalid', 'true')
    await user.type(name, 'Anna')
    await send()
    const phone = screen.getByLabelText(/Mobilnummer/)
    expect(phone).toHaveFocus()
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    expect(name).not.toHaveAttribute('aria-invalid')
  })

  it('offers to try again in place when the menu cannot be loaded', async () => {
    const user = userEvent.setup()
    let menuFails = true
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/ordering')) return json(ordering)
      if (url.endsWith('/menu')) return menuFails ? json({ error: 'down' }, 503) : json(MENU)
      return json({ error: 'not found' }, 404)
    })
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    expect(await screen.findByRole('alert')).toHaveTextContent('Vi kunde inte hämta menyn just nu. Försök igen')
    menuFails = false
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not blame sending when the ordering state cannot be loaded', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/ordering')) return json({ error: 'boom' }, 500)
      if (url.endsWith('/menu')) return json(MENU)
      return json({ error: 'not found' }, 404)
    })
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Vi kunde inte hämta menyn just nu')
    expect(alert).not.toHaveTextContent('skickas')
    expect(within(alert).getByRole('button', { name: 'Försök igen' })).toBeInTheDocument()
  })

  it('shows the step rail and marks the first category chip as current', async () => {
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    const rail = screen.getByRole('list', { name: 'Beställning: steg 1 av 4' })
    expect(rail).toHaveClass('flow')
    const nav = await screen.findByRole('navigation', { name: 'Kategorier' })
    const chips = within(nav).getAllByRole('link')
    expect(chips[0]).toHaveClass('is-active')
    expect(chips[0]).toHaveAttribute('aria-current', 'true')
    expect(chips[1]).not.toHaveClass('is-active')
  })
})

describe('BestallPage: a resend never becomes a second order', () => {
  const posts = () => fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith('/order') && init?.method === 'POST')
    .map((call) => JSON.parse(String(call[1]!.body)) as Record<string, unknown>)
  const send = (user: User) => user.click(screen.getByRole('button', { name: /Till betalning/ }))
  const back = (user: User) => user.click(screen.getByRole('button', { name: 'Ändra beställningen' }))
  const ok = (orderId: string) => () => json({ orderId, locationId: 'loc-1', clientSecret: 'cs_test_secret',
    stripeAccount: 'acct_1', statusToken: `tok-${orderId[0]}`, totalAmount: 3550 }, 201)

  async function toConfirm() {
    const user = userEvent.setup()
    render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    return user
  }

  /** En Cola till från varukorgen och fram till sista steget igen. */
  async function addOneAndReturn(user: User) {
    await user.click(screen.getAllByRole('button', { name: 'En Cola till' })[0])
    await forward(user)
  }

  it.each([
    ['a 5xx', () => json({ error: 'payment_unavailable' }, 503)],
    ['a lost connection', () => { throw new TypeError('Failed to fetch') }],
    ['too many requests', () => json({ error: 'too_many_requests' }, 429)],
  ])('keeps the requestId after %s, so the server can answer with the stored order', async (_case, failure) => {
    orderResponse = failure as () => Response
    const user = await toConfirm()
    await send(user)
    await screen.findByRole('alert')
    const before = posts().length
    orderResponse = ok('a'.repeat(32))
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[0].requestId).toMatch(/^[0-9a-f]{32}$/)
    expect(posts()[before].requestId).toBe(posts()[0].requestId)
  })

  it.each([
    ['the server refused', () => json({ error: 'ordering_paused' }, 409), 'Köket har pausat beställningar en stund.'],
  ])('uses a new requestId after %s', async (_case, failure, text) => {
    orderResponse = failure
    const user = await toConfirm()
    await send(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    orderResponse = ok('a'.repeat(32))
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[1].requestId).not.toBe(posts()[0].requestId)
  })

  it('waits out order_in_progress with the same requestId, with no error shown', async () => {
    let calls = 0
    const alerts: (string | null)[] = []
    orderResponse = () => {
      alerts.push(document.querySelector('[role="alert"]')?.textContent ?? null)
      calls += 1
      return calls < 3 ? json({ error: 'order_in_progress' }, 503) : ok('a'.repeat(32))()
    }
    const user = await toConfirm()
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()).toHaveLength(3)
    expect(new Set(posts().map((p) => p.requestId)).size).toBe(1)
    expect(alerts).toEqual([null, null, null])
  })

  it('gives up on order_in_progress after a few tries, says so and keeps the requestId for the next press', async () => {
    orderResponse = () => json({ error: 'order_in_progress' }, 503)
    const user = await toConfirm()
    await send(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Din beställning behandlas fortfarande. Vänta några sekunder och tryck på knappen igen. Den skickas inte dubbelt.')
    expect(posts()).toHaveLength(4)
    expect(screen.getByRole('button', { name: /Till betalning/ })).toBeEnabled()
    orderResponse = ok('a'.repeat(32))
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(new Set(posts().map((p) => p.requestId)).size).toBe(1)
  })

  it('on changed_retry sends once more with a new requestId, replacing the unpaid order that expired', async () => {
    orderResponse = ok('a'.repeat(32))
    const user = await toConfirm()
    await send(user)
    await back(user)
    await forward(user)
    let calls = 0
    orderResponse = () => (++calls === 1 ? json({ error: 'changed_retry' }, 409) : ok('b'.repeat(32))())
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()).toHaveLength(3)
    expect(posts()[1].requestId).toBe(posts()[0].requestId)
    expect(posts()[2].requestId).toMatch(/^[0-9a-f]{32}$/)
    expect(posts()[2].requestId).not.toBe(posts()[1].requestId)
    expect(posts()[2]).toMatchObject({ replacesOrderId: 'a'.repeat(32), replacesOrderToken: 'tok-a' })
  })

  it('stops after the second changed_retry and tells the guest', async () => {
    orderResponse = () => json({ error: 'changed_retry' }, 409)
    const user = await toConfirm()
    await send(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Något ändrades sedan förra försöket.')
    expect(posts()).toHaveLength(2)
    expect(posts()[1].requestId).not.toBe(posts()[0].requestId)
  })

  it('an answer with nothing left to pay goes to the status page, which empties the cart once it is paid', async () => {
    orderResponse = () => json({ orderId: 'a'.repeat(32), locationId: 'loc-1', statusToken: 'tok', totalAmount: 3550,
      chargedAmount: 0 }, 201)
    const user = userEvent.setup()
    render(
      <WithSite config={config()} path="/bestall">
        <Routes>
          <Route path="bestall" element={<BestallPage />} />
          <Route path="bestallning/:locationId/:orderId" element={<p>Statussidan</p>} />
        </Routes>
      </WithSite>,
    )
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await send(user)
    expect(await screen.findByText('Statussidan')).toBeInTheDocument()
    expect(stripe.provider).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(`order-token:${'a'.repeat(32)}`)).toBe('tok')
    expect(loadCart('loc-1')).toEqual({ cola: 1 })
  })

  it('after Ändra beställningen: unchanged keeps the order, changed replaces it', async () => {
    orderResponse = ok('a'.repeat(32))
    const user = await toConfirm()
    await send(user)
    expect(posts()[0]).not.toHaveProperty('replacesOrderId')

    await back(user)
    await forward(user)
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[1].requestId).toBe(posts()[0].requestId)
    expect(posts()[1]).not.toHaveProperty('replacesOrderId')

    orderResponse = ok('b'.repeat(32))
    await back(user)
    await addOneAndReturn(user)
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[2].requestId).not.toBe(posts()[0].requestId)
    expect(posts()[2]).toMatchObject({ replacesOrderId: 'a'.repeat(32), replacesOrderToken: 'tok-a' })
  })

  it('still replaces the unpaid order after a reload, and stores nothing about the guest', async () => {
    orderResponse = ok('a'.repeat(32))
    const user = userEvent.setup()
    const page = <WithSite config={config()} path="/bestall"><BestallPage /></WithSite>
    const first = render(page)
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    const stored = JSON.parse(sessionStorage.getItem('order-unpaid:loc-1')!)
    expect(stored).toEqual({ requestId: posts()[0].requestId, orderId: 'a'.repeat(32), statusToken: 'tok-a', slotAt: expect.stringMatching(/^[\d-]+T\d\d:(00|15|30|45):00Z$/) })
    first.unmount()

    orderResponse = ok('b'.repeat(32))
    render(page)
    await screen.findByRole('button', { name: /^Till kassan/ })
    await fill(user)
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[1]).toMatchObject({ replacesOrderId: 'a'.repeat(32), replacesOrderToken: 'tok-a' })
    expect(loadUnpaid('loc-1')).toMatchObject({ orderId: 'b'.repeat(32) })

    clearCart('loc-1')
    expect(sessionStorage.getItem('order-unpaid:loc-1')).toBeNull()
  })

  it('orders and pays even when the browser refuses storage', async () => {
    const refuse = () => { throw new DOMException('denied', 'SecurityError') }
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((m) => vi.spyOn(Storage.prototype, m).mockImplementation(refuse))
    orderResponse = ok('a'.repeat(32))
    const user = await toConfirm()
    await send(user)
    expect(await screen.findByRole('heading', { name: 'Betala' })).toBeInTheDocument()
    spies.forEach((s) => s.mockRestore())
  })

  it('says the earlier order is already paid, links to it and stops replacing it', async () => {
    orderResponse = ok('a'.repeat(32))
    const user = await toConfirm()
    await send(user)
    await back(user)
    orderResponse = () => json({ error: 'previous_order_paid' }, 409)
    await addOneAndReturn(user)
    await send(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Din förra beställning är redan betald')
    expect(screen.getByRole('link', { name: 'Se din förra beställning' }))
      .toHaveAttribute('href', `/bestallning/loc-1/${'a'.repeat(32)}`)

    expect(loadUnpaid('loc-1')).toBeNull()

    orderResponse = ok('b'.repeat(32))
    await send(user)
    await screen.findByRole('heading', { name: 'Betala' })
    expect(posts()[2]).not.toHaveProperty('replacesOrderId')
  })
})

describe('BestallPage: dish sheet, cart and ready time', () => {
  const OPTIONS = [{ name: 'Sås', required: false, maxChoices: 1, choices: [{ name: 'Vitlök', price: 10 }] }]
  const menuWith = (items: object[]) => {
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      (url.endsWith('/menu') ? json({ items }) : base(url, init)))
  }
  const page = (path = '/bestall') => render(<WithSite config={config()} path={path}><BestallPage /></WithSite>)
  const kebab = { menuItemId: 'kebab', name: 'Kebab', description: 'Lång text', price: 165, category: 'mains', imageKey: 'k', options: OPTIONS }

  it('opens a dish from its name with allergens, quantity and price on the button', async () => {
    const user = userEvent.setup()
    page()
    await user.click(await screen.findByRole('button', { name: 'Margherita' }))
    const sheet = screen.getByRole('dialog', { name: 'Margherita' })
    expect(within(sheet).getByText('Fråga oss om allergener')).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Öka antalet' }))
    await user.click(within(sheet).getByRole('button', { name: 'Lägg till · 250 kr' }))
    expect(loadCart('loc-1')).toEqual({ pizza: 2 })
    expect(screen.getByText('Allergi? Fråga oss.')).toBeInTheDocument()
  })

  it('opens the dish asked for by ?ratt, so one more press adds it', async () => {
    const user = userEvent.setup()
    page('/bestall?ratt=cola')
    const sheet = await screen.findByRole('dialog', { name: 'Cola' })
    await user.click(within(sheet).getByRole('button', { name: 'Lägg till · 35,50 kr' }))
    expect(loadCart('loc-1')).toEqual({ cola: 1 })
  })

  it('merges two lines on Spara without losing the allergy', async () => {
    const user = userEvent.setup()
    const plain = 'kebab'
    const garlic = 'kebab#[["Sås","Vitlök"]]'
    sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ [plain]: 1, [garlic]: 1 }))
    sessionStorage.setItem('order-cart:loc-1:notes', JSON.stringify({ [garlic]: { note: '', allergy: 'jordnötter' } }))
    menuWith([kebab])
    page()
    await user.click((await screen.findAllByRole('button', { name: 'Ändra Kebab' }))[1])
    const sheet = screen.getByRole('dialog', { name: 'Kebab' })
    await user.click(within(sheet).getByRole('radio', { name: 'Inget' }))
    await user.click(within(sheet).getByRole('button', { name: 'Spara · 165 kr' }))
    expect(loadCart('loc-1')).toEqual({ [plain]: 2 })
    expect(screen.getByText('Allergi: jordnötter')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Till kassan · 330 kr' })).toBeInTheDocument()
  })

  it('shows when the food is ready only while ordering is open', async () => {
    const user = userEvent.setup()
    const view = page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Cola' }))
    expect(screen.getByText('Klar ca').nextSibling).toHaveTextContent('20 min efter betalning')
    view.unmount()
    ordering = { open: false, reason: 'closed', pickup: true, prepMinutes: 20 }
    page()
    expect(await screen.findByRole('button', { name: 'Till kassan · 35,50 kr' })).toBeDisabled()
    expect(screen.queryByText('Klar ca')).toBeNull()
  })

  it('refuses a merge that would cut an allergy or pass the largest quantity, and says why', async () => {
    const user = userEvent.setup()
    const garlic = 'kebab#[["Sås","Vitlök"]]'
    const notes = { kebab: { note: '', allergy: 'a'.repeat(100) }, [garlic]: { note: '', allergy: 'b'.repeat(100) } }
    sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ kebab: 1, [garlic]: 1 }))
    sessionStorage.setItem('order-cart:loc-1:notes', JSON.stringify(notes))
    menuWith([kebab])
    page()
    const merge = async () => {
      await user.click((await screen.findAllByRole('button', { name: 'Ändra Kebab' }))[1])
      const sheet = screen.getByRole('dialog', { name: 'Kebab' })
      await user.click(within(sheet).getByRole('radio', { name: 'Inget' }))
      return sheet
    }
    await user.click(within(await merge()).getByRole('button', { name: /^Spara/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('texterna om önskemål och allergi får inte plats')
    expect(loadCart('loc-1')).toEqual({ kebab: 1, [garlic]: 1 })
    expect(JSON.parse(sessionStorage.getItem('order-cart:loc-1:notes')!)).toEqual(notes)
    // Meddelandet försvinner när gästen ändrar varukorgen.
    await user.click(screen.getAllByRole('button', { name: 'En Kebab till' })[0])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when the sheet adds more than the largest quantity', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('order-cart:loc-1', JSON.stringify({ cola: 19 }))
    page()
    await user.click(await screen.findByRole('button', { name: 'Cola' }))
    const sheet = screen.getByRole('dialog', { name: 'Cola' })
    await user.click(within(sheet).getByRole('button', { name: 'Öka antalet' }))
    await user.click(within(sheet).getByRole('button', { name: /^Lägg till/ }))
    expect(loadCart('loc-1')).toEqual({ cola: 20 })
    expect(screen.getByRole('alert')).toHaveTextContent('Högst 20 av samma rätt')
  })

  it('keeps the sheet button off until the answer about ordering has come, and when it never comes', async () => {
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      (url.includes('/ordering') ? json({ error: 'down' }, 500) : base(url, init)))
    const user = userEvent.setup()
    page()
    await user.click(await screen.findByRole('button', { name: 'Margherita' }))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /^Lägg till/ })).toBeDisabled()
  })

  it('gives the reason in the sheet and the empty cart, and never turns "öppnar" into "har passerat" on an open page', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-11-16T09:00:00+01:00') })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      ordering = { open: false, reason: 'closed', pickup: true, prepMinutes: 20 }
      page()
      expect(await screen.findByText('Brickan är tom. Beställningen öppnar 11:00.')).toBeInTheDocument()
      vi.setSystemTime(new Date('2026-11-16T11:05:00+01:00'))
      await user.click(await screen.findByRole('button', { name: 'Margherita' }))
      const add = within(screen.getByRole('dialog')).getByRole('button', { name: /^Lägg till/ })
      expect(add).toBeDisabled()
      expect(add).toHaveAccessibleDescription('Beställningen öppnar 11:00')
      expect(screen.queryByText(/har passerat/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('BestallPage pickup later the same day', () => {
  // Stockholm, måndag 16 november: 11:30, 11:45, 18:00.
  const NOON = '2026-11-16T10:30:00Z'
  const QUARTER = '2026-11-16T10:45:00Z'
  const SIX = '2026-11-16T17:00:00Z'
  const allDays = (opensAt: string, closesAt: string) => Object.fromEntries(
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, [{ opensAt, closesAt }]]))
  const lunch = { menuItemId: 'lunch', name: 'Dagens lunch', description: '', price: 120, category: 'mains', imageKey: 'k',
    availability: allDays('11:00', '14:00'), availableNow: false }
  const page = () => render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
  const withMenu = (items: unknown[]) => {
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/menu') ? json({ items }) : base(url, init)))
  }
  const pickupBox = () => screen.findByRole('combobox', { name: 'Hämtas' })

  it('stays as soon as possible, with no pickupAt in the order, until the guest chooses a time', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, QUARTER, SIX] }
    page()
    expect(await pickupBox()).toHaveTextContent('Så snart som möjligt · ca 20 min')
    await user.click(screen.getByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    await screen.findByRole('heading', { name: 'Betala' })
    expect(postedOrder()).not.toHaveProperty('pickupAt')
    expect(screen.getByText(/klar ca 20 min efter betalning/)).toBeInTheDocument()
  })

  it('sends the chosen time and says it in the summary and on the pay screen', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, QUARTER, SIX] }
    page()
    await pickOption(user, await pickupBox(), '18:00')
    await user.click(screen.getByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    expect(screen.getAllByText('Hämtas')[0].nextSibling).toHaveTextContent('18:00')
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(await screen.findByText(/^Hämtas 18:00 hos /)).toBeInTheDocument()
    expect(screen.queryByText(/efter betalning/)).toBeNull()
    expect(postedOrder().pickupAt).toBe(SIX)
  })

  it('keeps the chosen time after a reload', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, SIX] }
    const first = page()
    await pickOption(user, await pickupBox(), '18:00')
    first.unmount()
    const second = page()
    expect(await pickupBox()).toHaveTextContent('18:00')
    second.unmount()
    clearCart('loc-1')
    page()
    expect(await pickupBox()).toHaveTextContent('Så snart som möjligt')
  })

  it('says so when the chosen time is gone after a reload, instead of changing it in silence', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, SIX] }
    const first = page()
    await pickOption(user, await pickupBox(), '11:30')
    await user.click(screen.getByRole('button', { name: 'Lägg till Margherita' }))
    first.unmount()
    ordering = { ...ordering, pickupTimes: [SIX] }
    page()
    expect(await screen.findByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten så snart som möjligt.')).toBeInTheDocument()
    await pickOption(user, await pickupBox(), '18:00')
    await waitFor(() => expect(screen.queryByText(/går inte att välja längre/)).toBeNull())
  })

  it('lets the guest order lunch in the morning, before opening', async () => {
    const user = userEvent.setup()
    ordering = { open: false, reason: 'closed', pickup: true, prepMinutes: 20, pickupTimes: [NOON, QUARTER, SIX] }
    withMenu([...MENU.items, lunch])
    page()
    expect(await screen.findByText('Beställ nu och hämta från 11:30.')).toBeInTheDocument()
    expect(screen.queryByText(/Beställningen öppnar/)).toBeNull()
    expect(await pickupBox()).toHaveTextContent('11:30')
    await user.click(await pickupBox())
    expect(screen.queryByRole('option', { name: /Så snart/ })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(await screen.findByRole('button', { name: 'Lägg till Dagens lunch' }))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 120 kr' }))
    await screen.findByRole('heading', { name: 'Betala' })
    expect(postedOrder().pickupAt).toBe(NOON)
  })

  it('says how to order while the kitchen has paused', async () => {
    ordering = { open: false, reason: 'paused', pausedUntil: NOON, pickup: true, prepMinutes: 20, pickupTimes: [SIX] }
    page()
    expect(await screen.findByText('Köket har fullt upp just nu. Beställ nu och hämta från 18:00.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeEnabled()
  })

  it('a dish served only at lunch moves the time with it, and blocks another time in words', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, QUARTER, SIX] }
    withMenu([...MENU.items, lunch])
    page()
    const add = await screen.findByRole('button', { name: 'Hämta 11:30 och lägg till Dagens lunch' })
    expect(add).toHaveTextContent('Välj 11:30')
    await user.click(add)
    expect(await pickupBox()).toHaveTextContent('11:30')
    expect(loadCart('loc-1')).toEqual({ lunch: 1 })
    await pickOption(user, await pickupBox(), '18:00')
    expect(await screen.findByText('Dagens lunch serveras inte kl. 18:00. Välj en annan tid eller ta bort rätten.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Till kassan/ })).toBeDisabled()
    await pickOption(user, await pickupBox(), '11:45')
    expect(screen.getByRole('button', { name: /^Till kassan/ })).toBeEnabled()
  })

  it('adds a lunch dish from its sheet with the time it is served', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, SIX] }
    withMenu([...MENU.items, lunch])
    page()
    await user.click(await screen.findByRole('button', { name: 'Dagens lunch' }))
    const add = within(screen.getByRole('dialog')).getByRole('button', { name: /^Lägg till/ })
    expect(add).toHaveAccessibleDescription('Hämtas 11:30, då rätten serveras.')
    await user.click(add)
    expect(await pickupBox()).toHaveTextContent('11:30')
  })

  it('leaves out a dish that is not served at any time left today', async () => {
    ordering = { ...ordering, pickupTimes: [SIX] }
    withMenu([...MENU.items, lunch])
    page()
    await pickupBox()
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeInTheDocument()
    expect(screen.queryByText('Dagens lunch')).toBeNull()
  })

  it('stays on the details with fresh times when the chosen one is gone', async () => {
    const user = userEvent.setup()
    ordering = { ...ordering, pickupTimes: [NOON, SIX] }
    orderResponse = () => json({ error: 'pickup_time_unavailable' }, 409)
    page()
    await pickOption(user, await pickupBox(), '11:30')
    await user.click(screen.getByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    ordering = { ...ordering, pickupTimes: [SIX] }
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(await screen.findByText('Den tiden går inte att välja längre. Välj en ny tid och försök igen.')).toBeInTheDocument()
    expect(screen.getByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten så snart som möjligt.')).toBeInTheDocument()
    await user.click(await pickupBox())
    expect(screen.queryByRole('option', { name: '11:30' })).toBeNull()
    await user.click(screen.getByRole('option', { name: '18:00' }))
    expect(screen.getByLabelText('Namn')).toHaveValue('Anna')
    expect(loadCart('loc-1')).toEqual({ pizza: 1 })
    orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', clientSecret: 'cs', stripeAccount: 'acct_1', statusToken: 'tok', totalAmount: 12500 }, 201)
    await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
    expect(await screen.findByText(/^Hämtas 18:00 hos /)).toBeInTheDocument()
  })

  // Egen obetald beställning räknas hos servern: den får inte ta gästens egen tid när gästen går tillbaka.
  it('going back from payment keeps the time whose last place is the guest\'s own unpaid order', async () => {
    const user = userEvent.setup()
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-16T10:00:00Z'))
    try {
      ordering = { ...ordering, pickupTimes: [NOON, SIX] }
      page()
      await pickOption(user, await pickupBox(), '11:30')
      await user.click(screen.getByRole('button', { name: 'Lägg till Margherita' }))
      await fill(user)
      await user.click(screen.getByRole('button', { name: 'Till betalning · 125 kr' }))
      await screen.findByRole('heading', { name: 'Betala' })
      const asked = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/ordering')).length
      const before = asked()
      ordering = { ...ordering, pickupTimes: [SIX] }
      await user.click(screen.getByRole('button', { name: /Ändra beställningen/ }))
      await waitFor(() => expect(asked()).toBeGreaterThan(before))
      expect(await pickupBox()).toHaveTextContent('11:30')
      expect(screen.queryByText(/går inte att välja längre/)).toBeNull()
      // Någon annan hann före: servern säger nej, och tiden erbjuds inte igen.
      orderResponse = () => json({ error: 'pickup_time_unavailable' }, 409)
      await user.click(screen.getAllByRole('button', { name: 'En Margherita till' })[0])
      await forward(user)
      await user.click(screen.getByRole('button', { name: /^Till betalning/ }))
      expect(await screen.findByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten så snart som möjligt.')).toBeInTheDocument()
    } finally {
      vi.mocked(Date.now).mockRestore()
    }
  })

  it('offers no times from an older server', async () => {
    const user = userEvent.setup()
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    expect(screen.queryByRole('combobox', { name: 'Hämtas' })).toBeNull()
    expect(screen.getByText('Klar ca').nextSibling).toHaveTextContent('20 min efter betalning')
  })
})

describe('BestallPage notices by itself when ordering changes', () => {
  const NOON = '2026-11-16T10:30:00Z'
  const SIX = '2026-11-16T17:00:00Z'
  const OPEN = { open: true, pickup: true, prepMinutes: 20 }
  const page = () => render(<WithSite config={config()} path="/bestall"><BestallPage /></WithSite>)
  const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(part)).length
  const visibility = (value: 'visible' | 'hidden') => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(value)
  /** Gästen kommer tillbaka till fliken. */
  const look = () => act(async () => {
    visibility('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((done) => setTimeout(done, 20))
  })
  afterEach(() => vi.restoreAllMocks())

  it('opens: the buttons work, the menu is fresh, and it says so', async () => {
    ordering = { open: false, reason: 'closed', pickup: true, prepMinutes: 20 }
    page()
    expect(await screen.findByRole('button', { name: 'Lägg till Margherita' })).toBeDisabled()
    ordering = OPEN
    await look()
    expect(screen.getByRole('button', { name: 'Lägg till Margherita' })).toBeEnabled()
    expect(screen.getByText('Nu går det att beställa.')).toBeInTheDocument()
    expect(calls('/menu')).toBe(2)
  })

  it('closes while the guest types: the cart, the text and the focus stay, and it opens again', async () => {
    const user = userEvent.setup()
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    const name = screen.getByLabelText('Namn')
    await user.type(name, ' Ek')
    ordering = { open: false, reason: 'paused', pausedUntil: SIX, pickup: true, prepMinutes: 20 }
    await look()
    expect(screen.getByText('Köket har fullt upp just nu - beställ igen efter 18:00. Varukorgen ligger kvar.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Till betalning/ })).toBeDisabled()
    expect(name).toHaveValue('Anna Ek')
    expect(name).toHaveFocus()
    expect(screen.getByRole('checkbox', { name: /inte kan ändras/ })).toBeChecked()
    expect(loadCart('loc-1')).toEqual({ pizza: 1 })
    ordering = OPEN
    await look()
    expect(screen.getByRole('button', { name: /Till betalning/ })).toBeEnabled()
    expect(screen.queryByText(/ligger kvar/)).toBeNull()
  })

  it('a time that runs out is said beside the time, also when the page had suggested it', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    expect(screen.getByRole('combobox', { name: 'Hämtas' })).toHaveTextContent('11:30')
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    await look()
    // Det öppnade: tiden gästen såg gäller fortfarande.
    expect(screen.getByRole('combobox', { name: 'Hämtas' })).toHaveTextContent('11:30')
    ordering = { ...OPEN, pickupTimes: [SIX] }
    await look()
    expect(screen.getByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten så snart som möjligt.')).toBeInTheDocument()
  })

  it('says so when it closes and as soon as possible becomes a later time', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    ordering = { ...OPEN, open: false, reason: 'paused', pickupTimes: [SIX] }
    await look()
    const text = 'Så snart som möjligt går inte att välja längre. Nu hämtas maten kl. 18:00.'
    expect(screen.getByText(text)).toBeInTheDocument()
    await look()
    expect(screen.getByText(text)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await screen.findByRole('heading', { name: 'Betala' })
    expect(postedOrder().pickupAt).toBe(SIX)
  })

  it('says a lost time until the guest chooses, however many times the page asks', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [NOON, SIX], prepMinutes: 25 }
    await look()
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [SIX] }
    await look()
    await look()
    await look()
    expect(screen.getByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten kl. 18:00.')).toBeInTheDocument()
  })

  it('a tab left open over night keeps the clock time the guest chose', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByRole('combobox', { name: 'Hämtas' }))
    await user.click(screen.getByRole('option', { name: '18:00' }))
    await fill(user)
    const nextDay = (at: string) => at.replace('-16T', '-17T')
    ordering = { ...OPEN, pickupTimes: [nextDay(NOON), nextDay(SIX)] }
    await look()
    expect(screen.getByRole('combobox', { name: 'Hämtas' })).toHaveTextContent('18:00')
    expect(screen.queryByText(/går inte att välja längre/)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await screen.findByRole('heading', { name: 'Betala' })
    expect(postedOrder().pickupAt).toBe(nextDay(SIX))
  })

  it('a short pause does not leave a later time behind', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    ordering = { ...OPEN, open: false, reason: 'paused', pickupTimes: [SIX] }
    await look()
    await look()
    ordering = { ...OPEN, pickupTimes: [SIX] }
    await look()
    expect(screen.getByRole('combobox', { name: 'Hämtas' })).toHaveTextContent(/Så snart som möjligt/)
    expect(screen.getByText('Nu hämtas maten så snart som möjligt igen.')).toBeInTheDocument()
  })

  it.each(['ordering_paused', 'ordering_closed'])('%s from the server: the later time is said, not only shown', async (code) => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    orderResponse = () => json({ error: code }, 409)
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    ordering = { ...OPEN, open: false, reason: 'paused', pickupTimes: [SIX] }
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    expect(await screen.findByText('Så snart som möjligt går inte att välja längre. Nu hämtas maten kl. 18:00.')).toBeInTheDocument()
    expect(screen.queryByText(/slutat ta emot|pausat beställningar/)).toBeNull()
  })

  it('a refused time never drops a dish from the order in silence', async () => {
    const user = userEvent.setup()
    const day = [{ opensAt: '11:00', closesAt: '14:00' }]
    const hours = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, day]))
    const lunch = { menuItemId: 'lunch', name: 'Dagens lunch', description: '', price: 120, category: 'mains', imageKey: 'k', availability: hours, availableNow: false }
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/menu') ? json({ items: [...MENU.items, lunch] }) : base(url, init)))
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [NOON, SIX] }
    orderResponse = () => json({ error: 'pickup_time_unavailable' }, 409)
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByRole('button', { name: 'Lägg till Dagens lunch' }))
    await fill(user)
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [SIX] }
    await user.click(screen.getByRole('button', { name: 'Till betalning · 245 kr' }))
    expect(await screen.findByText('Dagens lunch serveras inte kl. 18:00. Ta bort rätten för att gå vidare.')).toBeInTheDocument()
    expect(screen.getByText('Kl. 11:30 går inte att välja längre. Nu hämtas maten kl. 18:00.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Till betalning · 245 kr' })).toBeDisabled()
  })

  it('a dish taken off the menu leaves the cart, is said, and does not come back by itself', async () => {
    const user = userEvent.setup()
    let items = MENU.items
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/menu') ? json({ items }) : base(url, init)))
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await user.click(screen.getByRole('button', { name: 'Lägg till Cola' }))
    await fill(user)
    const now = Date.now()
    items = MENU.items.filter((d) => d.menuItemId !== 'cola')
    const clockNow = vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000)
    await look()
    expect(screen.getByText(/finns inte längre på menyn och har tagits bort/)).toBeInTheDocument()
    expect(screen.getByLabelText('Namn')).toHaveValue('Anna')
    items = MENU.items
    clockNow.mockReturnValue(now + 22 * 60_000)
    await look()
    expect(screen.getByRole('button', { name: 'Till betalning · 125 kr' })).toBeEnabled()
    expect(loadCart('loc-1')).toEqual({ pizza: 1 })
  })

  it('choosing another time keeps the errors under the fields', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await forward(user)
    await user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await user.click(screen.getByRole('combobox', { name: 'Hämtas' }))
    await user.click(screen.getByRole('option', { name: '18:00' }))
    expect(screen.getByText('Fyll i ditt namn.')).toBeInTheDocument()
  })

  it('keeps a dish that is no longer served today in the cart, and says what to do', async () => {
    const user = userEvent.setup()
    const lunch = (availableNow: boolean) => ({ menuItemId: 'lunch', name: 'Dagens lunch', description: '', price: 120, category: 'mains', imageKey: 'k', availableNow })
    let served = true
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/menu') ? json({ items: [...MENU.items, lunch(served)] }) : base(url, init)))
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Dagens lunch' }))
    served = false
    const later = Date.now() + 11 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await look()
    expect(screen.getByText('Dagens lunch serveras inte just nu. Ta bort rätten för att gå vidare.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Till kassan/ })).toBeDisabled()
    expect(loadCart('loc-1')).toEqual({ lunch: 1 })
  })

  it('a lost answer: the page changes nothing by itself, so sending again is the same order', async () => {
    const user = userEvent.setup()
    ordering = { ...OPEN, pickupTimes: [NOON, SIX] }
    orderResponse = () => { throw new TypeError('Failed to fetch') }
    page()
    await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
    await fill(user)
    const send = () => user.click(screen.getByRole('button', { name: /Till betalning/ }))
    await send()
    await waitFor(() => expect(screen.getByRole('button', { name: /Till betalning/ })).toBeEnabled())
    const first = postedOrder()
    const asked = calls('/ordering')
    // Nätet kommer tillbaka och köket har hunnit stänga.
    ordering = { ...OPEN, open: false, reason: 'closed', pickupTimes: [SIX] }
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await new Promise((done) => setTimeout(done, 20))
    })
    await look()
    expect(calls('/ordering')).toBe(asked)
    orderResponse = () => json({ orderId: 'o'.repeat(32), locationId: 'loc-1', clientSecret: 'cs', stripeAccount: 'acct_1', statusToken: 'tok', totalAmount: 12500 }, 201)
    await send()
    await screen.findByRole('heading', { name: 'Betala' })
    const posts = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith('/order') && init?.method === 'POST')
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
    expect(posts).toHaveLength(2)
    expect(posts[1]).toEqual(first)
  })

  it('closes the sheet of a dish that was taken off the menu', async () => {
    const user = userEvent.setup()
    let items = MENU.items
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.endsWith('/menu') ? json({ items }) : base(url, init)))
    page()
    await user.click(await screen.findByRole('button', { name: 'Margherita' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
    items = MENU.items.map((d) => ({ ...d }))
    await look()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    items = MENU.items.filter((d) => d.menuItemId !== 'pizza')
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 22 * 60_000)
    await look()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('never asks from a hidden tab or during payment, and a failed question changes nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      page()
      await user.click(await screen.findByRole('button', { name: 'Lägg till Margherita' }))
      const minute = () => act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      visibility('hidden')
      await minute()
      expect(calls('/ordering')).toBe(1)
      visibility('visible')
      await minute()
      expect(calls('/ordering')).toBe(2)
      const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (url.includes('/ordering') ? json({ error: 'down' }, 503) : base(url, init)))
      await minute()
      expect(calls('/ordering')).toBeGreaterThan(2)
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('button', { name: /Till kassan/ })).toBeEnabled()
      fetchMock.mockImplementation(base)
      await fill(user)
      await user.click(screen.getByRole('button', { name: /Till betalning/ }))
      await screen.findByRole('heading', { name: 'Betala' })
      const before = calls('/ordering')
      await minute()
      await minute()
      expect(calls('/ordering')).toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })
})
