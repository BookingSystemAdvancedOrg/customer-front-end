import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { siteConfig } from '../../test/siteData'
import { WithSite } from '../../test/siteFixture'
import { PaymentIntentForm } from './PaymentIntentForm'
import { SLOW_MS } from './PaymentTicket'

const pay = vi.hoisted(() => ({
  stripe: null as Promise<object> | null,
  element: null as { onReady: () => void; onLoadError: () => void } | null,
  confirm: vi.fn(),
}))
vi.mock('./stripe', () => ({ stripeFor: () => pay.stripe }))
vi.mock('@stripe/react-stripe-js', () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PaymentElement: (props: { onReady: () => void; onLoadError: () => void }) => {
    pay.element = props
    return <div>Stripes betalformulär</div>
  },
  useStripe: () => ({ confirmPayment: pay.confirm }),
  useElements: () => ({}),
}))

const onBack = vi.fn()
const onPaid = vi.fn()
const onLeaving = vi.fn()
function open(publishableKey: string | null = 'pk_test_1') {
  return render(
    <WithSite config={{ ...siteConfig(), stripe: { publishableKey, accountId: null } }}>
      <PaymentIntentForm clientSecret="pi_1_secret" stripeAccount="acct_1" payLabel="Betala 250 kr"
        returnUrl="https://example.test/?klart=1" onPaid={onPaid} onLeaving={onLeaving} onBack={onBack} backLabel="Ändra" />
    </WithSite>,
  )
}
const payButton = () => screen.getByRole('button', { name: 'Betala 250 kr' })

beforeEach(() => {
  vi.clearAllMocks()
  pay.stripe = Promise.resolve({})
  pay.element = null
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('PaymentIntentForm', () => {
  it('prints until the form is ready, and only then can the guest pay', async () => {
    open()
    expect(await screen.findByRole('status', { name: 'Skriver ut betalningen' })).toBeInTheDocument()
    expect(payButton()).toBeDisabled()
    fireEvent.submit(payButton().closest('form')!)
    expect(pay.confirm).not.toHaveBeenCalled()
    act(() => pay.element!.onReady())
    expect(screen.queryByRole('status', { name: 'Skriver ut betalningen' })).toBeNull()
    expect(payButton()).toBeEnabled()
  })

  it('scrolls itself into view, also when the form has grown: the longer form it replaces leaves a phone below it', async () => {
    // Chrome svarar med ett löfte: det får inte bli effektens städning.
    const scroll = vi.fn(() => Promise.resolve())
    Element.prototype.scrollIntoView = scroll
    try {
      const { unmount } = open()
      expect(scroll).toHaveBeenCalledTimes(1)
      expect(scroll.mock.contexts[0]).toHaveClass('pay-step')
      await screen.findByRole('status', { name: 'Skriver ut betalningen' })
      act(() => pay.element!.onReady())
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2))
      expect(unmount).not.toThrow()
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('says so when it takes unusually long', async () => {
    vi.useFakeTimers()
    open()
    await act(async () => { await vi.advanceTimersByTimeAsync(SLOW_MS - 1) })
    expect(screen.queryByText(/ovanligt lång tid/)).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(screen.getByText(/ovanligt lång tid/)).toBeInTheDocument()
  })

  async function expectStartFailed() {
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Betalningen kunde inte startas.')
    expect(screen.getByRole('link', { name: /08/ })).toHaveAttribute('href', expect.stringMatching(/^tel:/))
    expect(screen.queryByRole('button', { name: 'Betala 250 kr' })).toBeNull()
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    fireEvent.click(screen.getByRole('button', { name: 'Ladda om' }))
    expect(reload).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(onBack).toHaveBeenCalled()
  }

  it('says who to call and offers a reload when the form cannot load', async () => {
    open()
    await screen.findByText('Stripes betalformulär')
    act(() => pay.element!.onLoadError())
    await expectStartFailed()
  })

  it('does the same when Stripe itself cannot be loaded', async () => {
    pay.stripe = Promise.reject(new Error('Failed to load Stripe.js'))
    open()
    await expectStartFailed()
  })

  it('without a Stripe key it says so and leads back', () => {
    open(null)
    expect(screen.getByText('Betalningen är inte tillgänglig just nu.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ändra' }))
    expect(onBack).toHaveBeenCalled()
  })

  describe('back from Klarna with the page as it was left', () => {
    const NOT_PAID = 'Betalningen blev inte klar och inget har dragits.'
    async function leaveAndReturn(retrieve: () => Promise<unknown>) {
      pay.stripe = Promise.resolve({ retrievePaymentIntent: retrieve })
      pay.confirm.mockReturnValue(new Promise(() => {}))
      open()
      await screen.findByText('Stripes betalformulär')
      act(() => pay.element!.onReady())
      fireEvent.click(payButton())
      expect(onLeaving).toHaveBeenLastCalledWith(true)
      act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) })
      await screen.findByText('Stripes betalformulär')
      act(() => pay.element!.onReady())
    }

    it('says nothing was charged and lets the guest pay again', async () => {
      await leaveAndReturn(async () => ({ paymentIntent: { status: 'requires_action' } }))
      expect(await screen.findByText(NOT_PAID)).toBeInTheDocument()
      expect(payButton()).toBeEnabled()
      expect(onLeaving).toHaveBeenLastCalledWith(false)
    })

    it('goes on when the payment did go through', async () => {
      await leaveAndReturn(async () => ({ paymentIntent: { status: 'succeeded' } }))
      await waitFor(() => expect(onPaid).toHaveBeenCalledWith('succeeded'))
      expect(screen.queryByText(NOT_PAID)).toBeNull()
    })

    it('never promises that nothing was charged when Stripe cannot be asked', async () => {
      await leaveAndReturn(() => Promise.reject(new Error('offline')))
      expect(await screen.findByText(/Vi kan inte se om betalningen gick igenom/)).toBeInTheDocument()
      expect(screen.queryByText(NOT_PAID)).toBeNull()
    })
  })
})
