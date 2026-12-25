import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { Bar, Button } from '@booqy/brand'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { BackButton } from '../BackButton'
import { PhoneLink } from '../PhoneLink'
import { useSite } from '../SiteContext'
import { useLocationInfo } from '../useLocationInfo'
import { useTheme } from '../theme'
import { paymentAppearance, paymentFonts } from './appearance'
import { paymentElementOptions } from './checkout'
import { NOT_PAID_TEXT, UNSURE_TEXT, leftPaymentState, useRestored } from './leftPayment'
import { PaymentLoading, SecureNote } from './PaymentTicket'
import { stripeFor } from './stripe'

/**
 * Betalsteget för biljetter och presentkort: en PaymentIntent på
 * restaurangens Stripe-konto (beställning och catering har en Checkout
 * Session, PaymentTicket). Utskriften visas tills formuläret är klart, och
 * går det inte att starta säger sidan det och hur gästen kommer vidare.
 */
export type IntentPaid = 'succeeded' | 'processing'

interface Props {
  clientSecret: string
  stripeAccount: string | null
  payLabel: string
  /** Hit skickar Stripe gästen efter 3-D Secure, Swish eller Klarna (`redirect_status` läggs till). */
  returnUrl: string
  onPaid: (status: IntentPaid) => void
  onBack: () => void
  backLabel: string
  /** Betalstegets början (rubrik, kvitto) när den ligger ovanför formuläret: dit rullar sidan. */
  topRef?: RefObject<HTMLElement | null>
  /** Visas ovanför betalknappen från början, t.ex. när gästen kommit tillbaka utan att betala. */
  notice?: string | null
  /** true när gästen tryckt på Betala (och kan skickas till Klarna eller banken), false när svaret kom här. */
  onLeaving?: (leaving: boolean) => void
}

export function PaymentIntentForm({ topRef, onPaid, ...props }: Props) {
  const step = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(false)
  // Formuläret innan var längre: på en telefon hamnar betalningen annars ovanför
  // skärmen. En gång till när Stripes formulär är klart och steget har vuxit:
  // webbläsaren kan då ha flyttat sidan så att rubriken hamnat under sidhuvudet.
  useEffect(() => {
    if (topRef?.current) topRef.current.scrollIntoView?.({ block: 'start' })
    else step.current?.scrollIntoView?.({ block: 'nearest' })
  }, [shown, topRef])
  // Tack-sidan tar över och är kortare: gästen ska se den från rubriken, inte där betalknappen satt.
  const paid = (status: IntentPaid) => {
    onPaid(status)
    window.scrollTo({ top: 0 })
  }
  return <div ref={step} className="pay-step"><Step {...props} onPaid={paid} onShown={() => setShown(true)} /></div>
}

interface StepProps extends Props {
  onShown: () => void
}

function Step({ stripeAccount, ...form }: StepProps) {
  const { config } = useSite()
  const { theme } = useTheme()
  const publishableKey = config.stripe?.publishableKey ?? null
  const [failed, setFailed] = useState(false)
  // Ett Stripe som inte går att ladda blir null, så att Elements aldrig får ett avvisat löfte.
  const stripePromise = useMemo(
    () => (publishableKey && stripeAccount ? stripeFor(publishableKey, stripeAccount).catch(() => null) : null),
    [publishableKey, stripeAccount],
  )
  const fonts = useMemo(() => paymentFonts(), [])
  const appearance = useMemo(() => paymentAppearance(theme), [theme])
  const [notice, setNotice] = useState(form.notice ?? null)
  const leaving = useRef(false)
  const onLeaving = (on: boolean) => {
    leaving.current = on
    form.onLeaving?.(on)
  }
  const restored = useRestored(() => {
    if (!leaving.current) return
    onLeaving(false)
    void leftPaymentState(publishableKey, { clientSecret: form.clientSecret, stripeAccount: stripeAccount ?? '' }).then((state) => {
      if (state === 'succeeded' || state === 'processing') form.onPaid(state)
      else setNotice(state ? NOT_PAID_TEXT : UNSURE_TEXT)
    })
  })

  useEffect(() => {
    let live = true
    void stripePromise?.then((stripe) => live && setFailed(!stripe))
    return () => {
      live = false
    }
  }, [stripePromise])

  if (!stripePromise) {
    return (
      <>
        <Bar variant="banner" tone="danger">Betalningen är inte tillgänglig just nu.</Bar>
        <BackButton onClick={form.onBack}>{form.backLabel}</BackButton>
      </>
    )
  }
  if (failed) return <StartFailed onBack={form.onBack} backLabel={form.backLabel} />
  return (
    <>
      <Elements key={`${theme}-${restored}`} stripe={stripePromise} options={{ clientSecret: form.clientSecret, appearance, fonts, loader: 'never' }}>
        <PayForm {...form} notice={notice} onLeaving={onLeaving} onLoadFailed={() => setFailed(true)} />
      </Elements>
      <SecureNote />
    </>
  )
}

function StartFailed({ onBack, backLabel }: { onBack: () => void; backLabel: string }) {
  const { name, phone } = useLocationInfo()
  return (
    <>
      <Bar variant="banner" tone="danger">
        Betalningen kunde inte startas. Kontrollera anslutningen och ladda om sidan
        {phone ? <>, eller ring <span translate="no">{name}</span> på <PhoneLink phone={phone} /></> : null}.
      </Bar>
      <div className="pay-actions">
        <Button variant="primary" onClick={() => window.location.reload()}>Ladda om</Button>
        <BackButton onClick={onBack}>{backLabel}</BackButton>
      </div>
    </>
  )
}

function PayForm({ payLabel, returnUrl, onPaid, onBack, backLabel, onShown, onLoadFailed, notice, onLeaving }: Omit<StepProps, 'clientSecret' | 'stripeAccount'> & {
  onLoadFailed: () => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [elementOptions] = useState(() => paymentElementOptions())

  async function pay(e: FormEvent) {
    e.preventDefault()
    if (!stripe || !elements || !ready || busy) return
    setBusy(true)
    setError(null)
    onLeaving?.(true)
    try {
      const result = await stripe.confirmPayment({ elements, redirect: 'if_required', confirmParams: { return_url: returnUrl } })
      if (result.error) {
        setError(result.error.message ?? 'Betalningen gick inte igenom. Försök igen.')
        return
      }
      const status = result.paymentIntent?.status
      if (status === 'succeeded' || status === 'processing') {
        onPaid(status)
        return
      }
      setError('Betalningen gick inte igenom. Försök igen, gärna med ett annat betalsätt.')
    } catch {
      setError('Betalningen gick inte att slutföra. Kontrollera anslutningen och försök igen.')
    } finally {
      onLeaving?.(false)
      setBusy(false)
    }
  }

  return (
    <form className="pay-form" onSubmit={pay} aria-busy={busy || undefined}>
      {!ready && <PaymentLoading />}
      <div className={`pay-element${ready ? ' is-ready' : ''}`}>
        <PaymentElement options={elementOptions} onReady={() => { setReady(true); onShown() }} onLoadError={onLoadFailed} />
      </div>
      {error ? <Bar variant="banner" tone="danger">{error}</Bar>
        : notice && !busy ? <Bar variant="banner" tone="warning">{notice}</Bar> : null}
      <div className="pay-actions">
        <Button type="submit" variant="primary" disabled={!stripe || !ready} busy={busy} busyLabel="Betalar…">{payLabel}</Button>
        <BackButton disabled={busy} onClick={onBack}>{backLabel}</BackButton>
      </div>
    </form>
  )
}
