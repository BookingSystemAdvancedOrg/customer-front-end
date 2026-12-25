import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { useTheme } from '../../shared/theme'
import { paymentAppearance, paymentFonts } from '../../shared/payment/appearance'
import { PaymentLoading, SecureNote } from '../../shared/payment/PaymentTicket'
import { stripeFor } from '../../shared/payment/stripe'
import {
  feeLines, formatDeadline, formatKr, fromSnapshot, hours, lateCancelApplies, NOTHING_CHARGED, persons, WAIVER,
} from '../../shared/bookingTerms'
import type { GuaranteeTerms } from '../../shared/site'
import { MachineTranslationNote } from '../../shared/lang/MachineTranslationNote'
import { ApiError } from '../../shared/api'
import { bookingErrorMessage, confirmGuestReservation } from './bookingApi'
import type { GuestReservation } from './bookingApi'

/**
 * Kortgaranti: Stripes inbäddade kortformulär (Payment Element) på
 * restaurangens eget Stripe-konto. 0 kr dras nu - kortet sparas för en
 * eventuell avgift vid utebliven gäst eller sen avbokning, enligt villkoren
 * som visas här. 3-D Secure sker direkt i formuläret. När Stripe bekräftat
 * kortet bokar backend bordet (POST .../confirm).
 *
 * Kortuppgifterna går direkt från webbläsaren till Stripe i en iframe -
 * de passerar aldrig vår server.
 *
 * Apple Pay och Google Pay visas där enheten har dem (wallets 'auto'):
 * de sparar ett kort som vilket annat. Stripe Link är avstängt här
 * (wallets.link = 'never'): Link skickar en sms-kod till numret på
 * gästens Link-konto - inte till numret i bokningen - vilket bara
 * förvirrar när det enda som händer är att ett kort sparas. Namn, e-post och telefon från bokningsformuläret fylls i hos
 * Stripe (defaultValues), så kortet och en eventuell 3-D Secure-kontroll
 * hör till samma person och nummer som bokningen.
 */

/** Gästens uppgifter från bokningsformuläret. */
export interface GuaranteeGuest {
  name: string
  email: string
  /** E.164 (+46701234567). */
  phone: string | null
}

function minutesLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60000))
}

/** Avgifterna och sista tiden för kostnadsfri avbokning från bokningens ögonblicksbild. */
export function GuaranteeTermsText({ booking }: { booking: GuestReservation }) {
  const g = booking.guarantee
  if (!g) return null
  const until = g.freeCancelUntil ? formatDeadline(g.freeCancelUntil, booking.timezone) : null
  return (
    <>
      <MachineTranslationNote />
      <ul className="guarantee-terms">
        {booking.status === 'pending' && <li>{NOTHING_CHARGED}</li>}
        {feeLines(fromSnapshot(g, booking.partySize), booking.partySize, until).map((line) => <li key={line}>{line}</li>)}
        <li>{WAIVER}</li>
      </ul>
    </>
  )
}

/** Före bokningen: platsens villkor räknade för just det här sällskapet. */
export function GuaranteeNotice({ terms, partySize }: { terms: GuaranteeTerms; partySize: number }) {
  return (
    <div className="guarantee-notice" role="note">
      <strong>Kortgaranti krävs</strong>
      {`${terms.minPartySize > 1 ? ` för sällskap om ${persons(terms.minPartySize)} eller fler` : ''}. ${NOTHING_CHARGED}`}
      <ul className="guarantee-terms">
        {feeLines(terms, partySize).map((line) => <li key={line}>{line}</li>)}
        <li>{WAIVER}</li>
      </ul>
    </div>
  )
}

/** Under antal personer, när sällskapet kräver kort: en rad, villkoren bakom den. */
export function CardNeeded({ terms, partySize }: { terms: GuaranteeTerms; partySize: number }) {
  return (
    <details className="card-needed">
      <summary>Kort krävs · 0 kr dras nu</summary>
      <ul className="guarantee-terms">
        {feeLines(terms, partySize).map((line) => <li key={line}>{line}</li>)}
        <li>{WAIVER}</li>
      </ul>
    </details>
  )
}

/** Raden över bokningsknappen: "Uteblivet besök 400 kr · fri avbokning till 24 timmar före". */
export function cardLine(terms: GuaranteeTerms, partySize: number): string {
  const late = lateCancelApplies(terms)
  const fee = terms.noShowFeePerPerson > 0
    ? `Uteblivet besök ${formatKr(terms.noShowFeePerPerson * partySize)}`
    : late ? `Sen avbokning ${formatKr(terms.lateCancelFeePerPerson * partySize)}` : null
  const free = late ? `fri avbokning till ${hours(terms.cancelCutoffHours)} före` : 'fri avbokning till bokad tid'
  return fee ? `${fee} · ${free}` : free.charAt(0).toUpperCase() + free.slice(1)
}

/** Bekräftelsen: kortet är sparat, och vad som gäller för bokningen. */
export function GuaranteeConfirmation({ booking }: { booking: GuestReservation }) {
  if (!booking.guarantee?.cardOnFile) return null
  return (
    <div className="guarantee-confirmation">
      <p className="booking-sent">Kortgarantin är sparad - inget har dragits från kortet.</p>
      <GuaranteeTermsText booking={booking} />
    </div>
  )
}

/** Kortsteget i en ny bokning eller i en ändring av en bokning (bokningssidan). */
export type GuaranteeMode = 'booking' | 'change'

const MODE_TEXT: Record<GuaranteeMode, {
  lede: (left: string) => string
  busy: string
  saving: string
  submit: string
  expired: string
  unavailable: string
  loadFailed: string
}> = {
  booking: {
    lede: (left) =>
      `Restaurangen tar kortgaranti för den här bokningen. Lägg in ditt kort (Apple Pay och Google Pay går också) så är bordet bokat - det hålls åt dig ${left}.`,
    busy: 'Kortet kontrolleras hos Stripe och bordet bokas. Det tar bara en liten stund - stäng inte sidan.',
    saving: 'Sparar kortet…',
    submit: 'Spara kortet och boka',
    expired: 'Tiden gick ut och bordet släpptes. Gör en ny bokning.',
    unavailable: 'Kortbetalningen är inte tillgänglig just nu. Ring restaurangen för att boka.',
    loadFailed: 'Kortformuläret kunde inte laddas. Försök igen, eller ring restaurangen för att boka.',
  },
  change: {
    lede: (left) =>
      `Restaurangen tar kortgaranti för ert nya sällskap. Lägg in ditt kort (Apple Pay och Google Pay går också) så ändras bokningen - den nya tiden hålls åt dig ${left}.`,
    busy: 'Kortet kontrolleras hos Stripe och bokningen ändras. Det tar bara en liten stund - stäng inte sidan.',
    saving: 'Sparar kortet…',
    submit: 'Spara kortet och ändra',
    expired: 'Tiden gick ut. Din bokning är kvar som förut.',
    unavailable: 'Kortbetalningen är inte tillgänglig just nu. Din bokning är kvar som förut; ring restaurangen för att ändra.',
    loadFailed: 'Kortformuläret kunde inte laddas. Försök igen, eller ring restaurangen för att ändra.',
  },
}

function CardForm({
  booking,
  guest,
  locationId,
  returnUrl,
  onConfirmed,
  initialError,
  mode,
  confirm,
  onConfirmError,
  onLoadFailed,
}: {
  booking: GuestReservation
  guest?: GuaranteeGuest
  locationId: string
  returnUrl: string
  onConfirmed: (b: GuestReservation) => void
  initialError?: string | null
  mode: GuaranteeMode
  confirm?: () => Promise<GuestReservation>
  onConfirmError?: (err: unknown) => boolean
  onLoadFailed: () => void
}) {
  const text = MODE_TEXT[mode]
  const stripe = useStripe()
  const elements = useElements()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [ready, setReady] = useState(false)
  /** Stripe har sparat kortet: ett nytt försök bekräftar bara hos oss (SetupIntent är redan klar). */
  const [cardDone, setCardDone] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!stripe || !elements || busy) return
    setBusy(true)
    setError(null)
    if (!cardDone) {
      const result = await stripe.confirmSetup({
        elements,
        redirect: 'if_required',
        confirmParams: { return_url: returnUrl },
      })
      if (result.error) {
        setError(result.error.message ?? 'Kortet kunde inte sparas. Försök igen.')
        setBusy(false)
        return
      }
    }
    try {
      onConfirmed(await (confirm ? confirm() : confirmGuestReservation(locationId, booking.reservationId, booking.manageToken!)))
    } catch (err) {
      if (onConfirmError?.(err)) return
      const notConfirmed = err instanceof ApiError && err.message === 'card_not_confirmed'
      // Kortet är sparat hos Stripe utom när backend säger att det inte är bekräftat.
      setCardDone(!notConfirmed)
      setError(bookingErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="guarantee-form" aria-busy={busy || undefined}>
      {!ready && (
        // Inget råd att ladda om sidan: då tappas det hållna bordet.
        <PaymentLoading label="Skriver ut kortformuläret"
          slowText="Kortformuläret tar ovanligt lång tid att ladda. Kontrollera anslutningen." />
      )}
      <div className={`pay-element${ready ? ' is-ready' : ''}`}>
      <PaymentElement
        onReady={() => setReady(true)}
        onLoadError={onLoadFailed}
        options={{
          layout: { type: 'tabs' },
          wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' },
          defaultValues: guest
            ? {
                billingDetails: {
                  name: guest.name,
                  email: guest.email,
                  ...(guest.phone ? { phone: guest.phone } : {}),
                },
              }
            : undefined,
        }}
      />
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {busy && (
        <p className="notice is-ok" role="status">
          {text.busy}
        </p>
      )}
      <button type="submit" className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={!stripe || !ready || busy}>
        {busy ? <><span className="spinner" aria-hidden="true" />{text.saving}</> : text.submit}
      </button>
    </form>
  )
}

export function GuaranteeStep({
  booking,
  guest,
  locationId,
  publishableKey,
  returnUrl,
  onConfirmed,
  children,
  initialError,
  mode = 'booking',
  confirm,
  onConfirmError,
}: {
  booking: GuestReservation
  guest?: GuaranteeGuest
  locationId: string
  publishableKey: string | null
  returnUrl: string
  onConfirmed: (b: GuestReservation) => void
  /** Visas under ingressen, t.ex. bokningens uppgifter på bokningssidan. */
  children?: ReactNode
  /** Ett fel att visa vid formuläret direkt, t.ex. nekad 3-D Secure efter omdirigering. */
  initialError?: string | null
  /** 'change': kortsteget i en ändring av bokningen (andra ord, egen bekräftelse). */
  mode?: GuaranteeMode
  /** Anropas när Stripe sparat kortet, i stället för POST .../confirm. */
  confirm?: () => Promise<GuestReservation>
  /** Ett fel från bekräftelsen efter kortet: true när anroparen tog hand om det (annars visas det vid formuläret). */
  onConfirmError?: (err: unknown) => boolean
}) {
  const text = MODE_TEXT[mode]
  const setup = booking.setup!
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  // Ett Stripe som inte går att ladda blir null, så att Elements aldrig får ett avvisat löfte.
  const stripePromise = useMemo(
    () => (publishableKey ? stripeFor(publishableKey, setup.stripeAccount).catch(() => null) : null),
    // attempt: "Försök igen" hämtar Stripe på nytt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [publishableKey, setup.stripeAccount, attempt],
  )
  useEffect(() => {
    let live = true
    void stripePromise?.then((stripe) => live && !stripe && setFailed(true))
    return () => {
      live = false
    }
  }, [stripePromise])
  function retry() {
    setFailed(false)
    setAttempt((n) => n + 1)
  }
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(id)
  }, [])
  const left = minutesLeft(setup.expiresAt, now)
  // Formuläret byter färger med ljust/mörkt läge (Stripe läser inte sajtens CSS).
  const { theme } = useTheme()
  const fonts = useMemo(() => paymentFonts(), [])
  const appearance = useMemo(() => paymentAppearance(theme), [theme])

  return (
    <section className="booking-confirmation guarantee-step step-enter" aria-live="polite">
      <p className="hero-kicker">Nästan klart</p>
      <h1>Kortgaranti</h1>
      <p>{text.lede(left > 0 ? `i ${left} min till` : 'en kort stund till')}</p>
      {children}
      <GuaranteeTermsText booking={booking} />
      {!stripePromise ? (
        <p className="notice error" role="alert">
          {text.unavailable}
        </p>
      ) : left === 0 ? (
        <p className="notice error" role="alert">
          {text.expired}
        </p>
      ) : failed ? (
        // Ingen omladdning av sidan: då tappas det hållna bordet.
        <>
          <p className="notice error" role="alert">
            {text.loadFailed}
          </p>
          <button type="button" className="btn-primary" onClick={retry}>
            Försök igen
          </button>
        </>
      ) : (
        // key: ritas om när ljust/mörkt byts (Stripe uppdaterar inte ett öppet formulär).
        <Elements
          key={`${theme}-${attempt}`}
          stripe={stripePromise}
          options={{
            clientSecret: setup.clientSecret,
            appearance,
            fonts,
            loader: 'never',
          }}
        >
          <CardForm booking={booking} guest={guest} locationId={locationId} returnUrl={returnUrl} onConfirmed={onConfirmed}
            initialError={initialError} mode={mode} confirm={confirm} onConfirmError={onConfirmError}
            onLoadFailed={() => setFailed(true)} />
        </Elements>
      )}
      <SecureNote>Kortuppgifterna går direkt till Stripe och sparas aldrig hos oss.</SecureNote>
    </section>
  )
}
