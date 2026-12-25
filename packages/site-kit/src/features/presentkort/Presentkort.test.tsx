import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WithSite } from '../../test/siteFixture'
import { siteConfig } from '../../test/siteData'
import GiftCardField from './GiftCardField'
import PresentkortPage from './PresentkortPage'
import SaldoPage from './SaldoPage'
import * as api from './giftApi'
import { ApiError } from '../../shared/api'

vi.mock('./giftApi', async (orig) => ({
  ...(await orig<typeof import('./giftApi')>()),
  getOffer: vi.fn(), startCheckout: vi.fn(), checkBalance: vi.fn(),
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

const FEATURES = { reservations: true, ordering: true, catering: false, terminal: false, giftCards: true }
const site = (ui: React.ReactNode, features: Record<string, boolean> = FEATURES) =>
  render(<WithSite config={siteConfig({ features })}>{ui}</WithSite>)

beforeEach(() => {
  vi.clearAllMocks()
  pay.stripe = null
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/presentkort')
  vi.mocked(api.getOffer).mockResolvedValue({ amountsSek: [250, 500], customMinSek: 100, customMaxSek: 5000, validityMonths: 24 })
})

describe('PresentkortPage', () => {
  it('starts the checkout with the chosen amount and remembers the purchase', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 500, expiresAt: '2028-11-04T12:00:00Z', stripeAccount: 'acct_1' })
    site(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('tab', { name: '500 kr' }))
    expect(screen.getByRole('tab', { name: '500 kr' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.change(screen.getByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.change(screen.getByLabelText(/Mottagarens e-post/), { target: { value: 'sara@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 500 kr' }))
    await waitFor(() => expect(api.startCheckout).toHaveBeenCalled())
    const [, body] = vi.mocked(api.startCheckout).mock.calls[0]
    expect(body).toMatchObject({ amountSek: 500, buyerEmail: 'kopare@example.se', recipientEmail: 'sara@example.se' })
    expect(window.sessionStorage.getItem('booqy-giftcard-purchase')).toContain(body.purchaseId)
    expect(await screen.findByText('Betalningen är inte tillgänglig just nu.')).toBeInTheDocument()
  })

  it('names no single method on the pay step: Swish and Klarna can be offered too', async () => {
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockResolvedValue({ paymentIntent: { status: 'requires_payment_method' } })
    vi.mocked(api.startCheckout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 250, expiresAt: '2028-11-04T12:00:00Z', stripeAccount: 'acct_1' })
    render(<WithSite config={{ ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } }}><PresentkortPage /></WithSite>)
    fireEvent.change(await screen.findByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    expect(await screen.findByText('Betalningen sker hos Stripe. Dina betaluppgifter går direkt dit och sparas aldrig hos oss.')).toBeInTheDocument()
    expect(screen.queryByText(/Kortuppgifterna/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Betala 250 kr' }))
    expect(await screen.findByText('Betalningen gick inte igenom. Försök igen, gärna med ett annat betalsätt.')).toBeInTheDocument()
    expect(pay.confirmPayment).toHaveBeenCalledWith(expect.objectContaining({ redirect: 'if_required' }))
  })

  it('shows the thank you page from its heading, not where the pay button was', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockResolvedValue({ paymentIntent: { status: 'succeeded' } })
    vi.mocked(api.startCheckout).mockResolvedValue({ clientSecret: 'pi_1_secret', amountSek: 250, expiresAt: '2028-11-04T12:00:00Z', stripeAccount: 'acct_1' })
    render(<WithSite config={{ ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } }}><PresentkortPage /></WithSite>)
    fireEvent.change(await screen.findByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    const payButton = await screen.findByRole('button', { name: 'Betala 250 kr' })
    await waitFor(() => expect(payButton).toBeEnabled())
    expect(scrollTo).not.toHaveBeenCalled()
    fireEvent.click(payButton)
    expect(await screen.findByRole('heading', { name: 'Tack för köpet!' })).toBeInTheDocument()
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0 }))
    scrollTo.mockRestore()
  })

  describe('back from Klarna without paying (the page loads again)', () => {
    const LEFT = { purchaseId: 'p1', amountSek: 500, expiresAt: '2028-11-04T12:00:00Z', left: { clientSecret: 'pi_1_secret', stripeAccount: 'acct_1' } }
    const back = (status: string) => {
      pay.stripe = Promise.resolve({ retrievePaymentIntent: async () => ({ paymentIntent: { status } }) })
      api.rememberPurchase(LEFT)
      return render(<WithSite config={{ ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } }}><PresentkortPage /></WithSite>)
    }

    it('says nothing was charged and shows the same payment again', async () => {
      back('requires_action')
      expect(await screen.findByText('Betalningen blev inte klar och inget har dragits.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Betala 500 kr' })).toBeInTheDocument()
      expect(screen.queryByText(/Skickas till/)).toBeNull()
      expect(api.rememberedPurchase()).not.toHaveProperty('left')
    })

    it('a payment that has expired: the message and the form with the same amount', async () => {
      back('canceled')
      expect(await screen.findByText('Betalningen blev inte klar och inget har dragits.')).toBeInTheDocument()
      expect(await screen.findByRole('tab', { name: '500 kr' })).toHaveAttribute('aria-selected', 'true')
    })

    it('a payment that went through is thanked for, never offered again', async () => {
      back('succeeded')
      expect(await screen.findByRole('heading', { name: 'Tack för köpet!' })).toBeInTheDocument()
      expect(screen.queryByText(/inget har dragits/)).toBeNull()
    })
  })

  it('shows the custom amount field only for Eget belopp and refuses an amount outside the limits', async () => {
    site(<PresentkortPage />)
    await screen.findByRole('tab', { name: '250 kr' })
    expect(screen.queryByLabelText(/^Belopp/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Eget belopp' }))
    fireEvent.change(screen.getByLabelText(/^Belopp/), { target: { value: '50' } })
    fireEvent.change(screen.getByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning' }))
    expect(await screen.findByText('Välj ett belopp mellan 100 och 5000 kr.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Belopp/)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(/^Belopp/)).toHaveFocus()
    expect(api.startCheckout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('tab', { name: '500 kr' }))
    expect(screen.queryByLabelText(/^Belopp/)).not.toBeInTheDocument()
  })

  const CHECKOUT = { clientSecret: 'pi_1_secret', amountSek: 250, expiresAt: '2028-11-04T12:00:00Z', stripeAccount: 'acct_1' }
  const sentIds = () => vi.mocked(api.startCheckout).mock.calls.map(([, body]) => body.purchaseId)

  it('keeps the purchaseId for an identical retry and makes a new one when anything is edited', async () => {
    vi.mocked(api.startCheckout).mockRejectedValue(new TypeError('Failed to fetch'))
    site(<PresentkortPage />)
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    await screen.findByLabelText(/Din e-post/)
    const press = async () => {
      const calls = vi.mocked(api.startCheckout).mock.calls.length
      fireEvent.click(screen.getByRole('button', { name: /^Till betalning/ }))
      await waitFor(() => expect(api.startCheckout).toHaveBeenCalledTimes(calls + 1))
      await screen.findByRole('button', { name: /^Till betalning/ })
    }
    type(/Din e-post/, 'kopare@example.se')
    await press()
    await press()
    const edits = [
      () => type(/Mottagarens e-post/, 'sara@example.se'),
      () => type(/Mottagarens namn/, 'Sara'),
      () => type(/Hälsning/, 'Grattis'),
      () => type(/Din e-post/, 'annan@example.se'),
      () => fireEvent.click(screen.getByRole('tab', { name: '500 kr' })),
    ]
    for (const edit of edits) {
      edit()
      await press()
    }
    const ids = sentIds()
    expect(ids[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(ids[1]).toBe(ids[0])
    expect(new Set(ids.slice(1)).size).toBe(edits.length + 1)
  })

  it('on changed_retry starts once more with a new purchaseId', async () => {
    vi.mocked(api.startCheckout)
      .mockRejectedValueOnce(new ApiError(409, 'changed_retry', { error: 'changed_retry' }))
      .mockResolvedValue(CHECKOUT)
    site(<PresentkortPage />)
    fireEvent.change(await screen.findByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    expect(await screen.findByText('Betalningen är inte tillgänglig just nu.')).toBeInTheDocument()
    const [first, second] = sentIds()
    expect(second).not.toBe(first)
    expect(window.sessionStorage.getItem('booqy-giftcard-purchase')).toContain(second)
  })

  it('says so in Swedish when changed_retry comes back a second time, and stops there', async () => {
    vi.mocked(api.startCheckout).mockRejectedValue(new ApiError(409, 'changed_retry', { error: 'changed_retry' }))
    site(<PresentkortPage />)
    fireEvent.change(await screen.findByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    expect(await screen.findByText('Något ändrades sedan förra försöket. Tryck på Till betalning igen.')).toBeInTheDocument()
    expect(api.startCheckout).toHaveBeenCalledTimes(2)
  })

  it('Ändra on the payment step keeps everything the guest typed, and the same purchase', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue(CHECKOUT)
    site(<PresentkortPage />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Eget belopp' }))
    const values: [RegExp, string][] = [[/^Belopp/, '350'], [/Din e-post/, 'kopare@example.se'],
      [/Mottagarens namn/, 'Sara'], [/Mottagarens e-post/, 'sara@example.se'], [/Hälsning/, 'Grattis']]
    for (const [label, value] of values) fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 350 kr' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ändra' }))
    expect(screen.queryByRole('button', { name: 'Ändra' })).toBeNull()
    for (const [label, value] of values) expect(screen.getByLabelText(label)).toHaveValue(value)
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 350 kr' }))
    await waitFor(() => expect(api.startCheckout).toHaveBeenCalledTimes(2))
    expect(sentIds()[1]).toBe(sentIds()[0])
  })

  it('shows the card as it will be, and the corrected e-mail is what is sent', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue(CHECKOUT)
    site(<PresentkortPage />)
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    await screen.findByLabelText(/Din e-post/)
    type(/Mottagarens namn/, 'Kim')
    type(/Din e-post/, 'fel@example.se')
    expect(screen.getByRole('group', { name: 'Så här ser presentkortet ut' })).toHaveTextContent('Till Kim')
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    expect(await screen.findByText('fel@example.se')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    type(/Din e-post/, 'ratt@example.se')
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    expect(await screen.findByText('ratt@example.se')).toBeInTheDocument()
    const [first, second] = vi.mocked(api.startCheckout).mock.calls.map(([, body]) => body)
    expect(second.buyerEmail).toBe('ratt@example.se')
    expect(second.purchaseId).not.toBe(first.purchaseId)
  })

  it('stops the spinner and says so when confirmPayment itself throws', async () => {
    pay.stripe = Promise.resolve({})
    pay.confirmPayment.mockRejectedValue(new Error('IntegrationError'))
    vi.mocked(api.startCheckout).mockResolvedValue(CHECKOUT)
    render(<WithSite config={{ ...siteConfig({ features: FEATURES }), stripe: { publishableKey: 'pk_test_1', accountId: null } }}><PresentkortPage /></WithSite>)
    fireEvent.change(await screen.findByLabelText(/Din e-post/), { target: { value: 'kopare@example.se' } })
    fireEvent.click(screen.getByRole('button', { name: 'Till betalning, 250 kr' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Betala 250 kr' }))
    expect(await screen.findByText('Betalningen gick inte att slutföra. Kontrollera anslutningen och försök igen.'))
      .toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Betala 250 kr' })).toBeEnabled()
  })

  it('keeps the button active and says the e-mail is missing', async () => {
    site(<PresentkortPage />)
    const button = await screen.findByRole('button', { name: 'Till betalning, 250 kr' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(await screen.findByText('Fyll i din e-post.')).toBeInTheDocument()
    expect(screen.getByLabelText(/Din e-post/)).toHaveFocus()
    fireEvent.change(screen.getByLabelText(/Din e-post/), { target: { value: 'inte-en-adress' } })
    expect(screen.getByText('Kontrollera e-postadressen.')).toBeInTheDocument()
    expect(api.startCheckout).not.toHaveBeenCalled()
  })

  it('shows the thank-you page after the 3-D Secure redirect', () => {
    window.history.replaceState(null, '', '/presentkort?klart=1&payment_intent=pi_1&redirect_status=succeeded')
    // Sidan lämnades för Klarna eller banken: `left` finns kvar när svaret kommer hit.
    window.sessionStorage.setItem('booqy-giftcard-purchase', JSON.stringify({ purchaseId: 'p', amountSek: 250, expiresAt: '2028-11-04T12:00:00Z',
      left: { clientSecret: 'pi_1_secret', stripeAccount: 'acct_1' } }))
    site(<PresentkortPage />)
    // Betalt: nästa besök i fliken frågar inte om samma betalning och tackar inte igen.
    expect(window.sessionStorage.getItem('booqy-giftcard-purchase')).not.toContain('pi_1_secret')
    expect(screen.getByText('250 kr')).toBeInTheDocument()
    expect(screen.getByText('Gäller till och med 4 nov 2028')).toBeInTheDocument()
    expect(screen.getByText('Betalt')).toBeInTheDocument()
  })

  it('never thanks for a payment Stripe reports as failed', async () => {
    window.history.replaceState(null, '', '/presentkort?klart=1&payment_intent=pi_1&redirect_status=failed')
    window.sessionStorage.setItem('booqy-giftcard-purchase', JSON.stringify({ purchaseId: 'p', amountSek: 250, expiresAt: '2028-11-04T12:00:00Z' }))
    site(<PresentkortPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Betalningen gick inte igenom')
    expect(screen.getByRole('alert')).toHaveTextContent('Försök igen, gärna med ett annat betalsätt.')
    expect(screen.queryByText('Tack för köpet!')).not.toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('needs redirect_status, not just ?klart=1', async () => {
    window.history.replaceState(null, '', '/presentkort?klart=1')
    site(<PresentkortPage />)
    expect(await screen.findByRole('tab', { name: '250 kr' })).toBeInTheDocument()
    expect(screen.queryByText('Tack för köpet!')).not.toBeInTheDocument()
  })

  it('says the bank is still processing when Stripe says processing', () => {
    window.history.replaceState(null, '', '/presentkort?klart=1&redirect_status=processing')
    site(<PresentkortPage />)
    expect(screen.getByText(/behandlas av banken/)).toBeInTheDocument()
  })

  it('says no gift cards are sold when the feature is off', async () => {
    site(<PresentkortPage />, { ...FEATURES, giftCards: false })
    expect(await screen.findByText(/säljer inga presentkort/)).toBeInTheDocument()
  })

  it('prints a receipt while the offer loads', () => {
    vi.mocked(api.getOffer).mockReturnValue(new Promise(() => {}))
    site(<PresentkortPage />)
    expect(screen.getByRole('status')).toHaveTextContent('Hämtar presentkorten')
  })

  it('offers a retry, not "no gift cards", when the offer fails to load', async () => {
    vi.mocked(api.getOffer).mockRejectedValueOnce(new ApiError(503, 'unavailable', { error: 'unavailable' }))
    site(<PresentkortPage />)
    expect(await screen.findByText(/Vi kunde inte hämta presentkorten just nu/)).toBeInTheDocument()
    expect(screen.queryByText(/säljer inga presentkort/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('tab', { name: '250 kr' })).toBeInTheDocument()
  })

  it('says no gift cards are sold when the offer is missing (404)', async () => {
    vi.mocked(api.getOffer).mockRejectedValueOnce(new ApiError(404, 'not_found', { error: 'not_found' }))
    site(<PresentkortPage />)
    expect(await screen.findByText(/säljer inga presentkort/)).toBeInTheDocument()
  })

  it('tells where the code goes under the recipient e-mail field', async () => {
    site(<PresentkortPage />)
    const input = await screen.findByLabelText(/^Mottagarens e-post \(valfritt\)/)
    expect(input).toHaveAccessibleDescription('Tomt: koden kommer till dig.')
    fireEvent.change(input, { target: { value: 'sara@example.se' } })
    expect(input).toHaveAccessibleDescription('Koden skickas hit.')
  })
})

describe('SaldoPage', () => {
  it('shows the balance for a code', async () => {
    vi.mocked(api.checkBalance).mockResolvedValue({ balanceSek: 380, balanceOre: 38000, expiresAt: '2028-11-04T12:00:00Z', status: 'active' })
    site(<SaldoPage />)
    fireEvent.change(screen.getByLabelText(/Kod/), { target: { value: 'abcd-efgh-jkmn-pqrs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visa saldo' }))
    expect(await screen.findByText(/380 kr/)).toBeInTheDocument()
    expect(vi.mocked(api.checkBalance).mock.calls[0][1]).toBe('ABCD-EFGH-JKMN-PQRS')
  })

  it('can try again after a failed check, with no bot check step', async () => {
    vi.mocked(api.checkBalance).mockRejectedValue(new ApiError(404, 'not_found', { error: 'not_found' }))
    site(<SaldoPage />)
    fireEvent.change(screen.getByLabelText(/Kod/), { target: { value: 'abcd-efgh-jkmn-pqrs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visa saldo' }))
    expect(await screen.findByText(/Vi hittar inget presentkort/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Visa saldo' })).toBeEnabled()
    expect(vi.mocked(api.checkBalance).mock.calls[0]).toHaveLength(2)
  })

  it('says who acts when the bot check cannot load or does not pass', async () => {
    vi.mocked(api.checkBalance).mockRejectedValueOnce(new ApiError(0, 'bot_check_unavailable'))
    site(<SaldoPage />)
    fireEvent.change(screen.getByLabelText(/Kod/), { target: { value: 'abcd-efgh-jkmn-pqrs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visa saldo' }))
    expect(await screen.findByText(/stäng av blockerande tillägg/)).toBeInTheDocument()
    vi.mocked(api.checkBalance).mockRejectedValueOnce(new ApiError(400, 'x', { code: 'bot_check_failed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Visa saldo' }))
    expect(await screen.findByText(/Fungerar det ändå inte, kontakta restaurangen/)).toBeInTheDocument()
  })
})

describe('GiftCardField', () => {
  it('opens and reports the code', () => {
    const onChange = vi.fn()
    render(<GiftCardField value="" onChange={onChange} totalOre={10000} />)
    fireEvent.click(screen.getByRole('button', { name: 'Har du ett presentkort?' }))
    fireEvent.change(screen.getByLabelText(/Presentkortskod/), { target: { value: 'abcd' } })
    expect(onChange).toHaveBeenCalledWith('ABCD')
  })
})
