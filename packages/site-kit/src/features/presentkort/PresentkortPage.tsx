import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Bar, Button, Printing } from '@booqy/brand'
import './presentkort.css'
import { ApiError } from '../../shared/api'
import { PhoneLink } from '../../shared/PhoneLink'
import { useLocationInfo } from '../../shared/useLocationInfo'
import { useSite } from '../../shared/SiteContext'
import { useRequestId } from '../../shared/requestId'
import { PaidStamp } from '../../shared/payment/PaymentTicket'
import { PaymentIntentForm } from '../../shared/payment/PaymentIntentForm'
import type { IntentPaid } from '../../shared/payment/PaymentIntentForm'
import { NOT_PAID_TEXT, UNSURE_TEXT, leftPaymentState } from '../../shared/payment/leftPayment'
import { validEmail } from '../boka/bookingApi'
import {
  getOffer,
  giftErrorMessage,
  kr,
  rememberPurchase,
  rememberedPurchase,
  startCheckout,
  type Checkout,
  type Offer,
} from './giftApi'

type Paid = IntentPaid
/** Det gästen fyllt i för köpet som ska betalas: bara i minnet, aldrig sparat. */
interface Gift { amountSek: number; name: string; greeting: string; sendTo: string }
const CUSTOM = 'custom'

/**
 * Efter 3-D Secure skickar Stripe tillbaka hit med `redirect_status`
 * (succeeded, processing eller failed). Tack-sidan visas bara när Stripe säger
 * att betalningen gick igenom eller behandlas, aldrig bara för att `?klart=1` finns.
 */
function returnedFromStripe(): { paid: Paid | null; failed: boolean } {
  if (typeof window === 'undefined') return { paid: null, failed: false }
  const params = new URLSearchParams(window.location.search)
  if (params.get('klart') !== '1') return { paid: null, failed: false }
  const status = params.get('redirect_status')
  if (status === 'succeeded' || status === 'processing') return { paid: status, failed: false }
  return { paid: null, failed: true }
}

/** Presentkortet som det blir: vitt, rivet, med det gästen har skrivit. */
function GiftCard({ amountSek, name, greeting, months }: { amountSek: number; name: string; greeting: string; months: number }) {
  const { config } = useSite()
  return (
    <div className="guest-receipt gift-card" role="group" aria-label="Så här ser presentkortet ut">
      <p className="guest-receipt__label">Presentkort hos <strong translate="no">{config.tenant.name}</strong></p>
      <p className="guest-receipt__big">{amountSek > 0 ? kr(amountSek) : '- kr'}</p>
      {name ? <p className="gift-card__to" translate="no">{`Till ${name}`}</p> : null}
      {greeting ? <p className="gift-card__greeting" translate="no">{greeting}</p> : null}
      <p className="guest-receipt__label">{`Gäller i ${months} månader`}</p>
    </div>
  )
}

/** /presentkort: välj belopp, fyll i, betala. Koden kommer via e-post när Stripe har bekräftat betalningen. */
export default function PresentkortPage() {
  const { config, location } = useSite()
  const [offer, setOffer] = useState<Offer | null>(null)
  const [missing, setMissing] = useState(false)
  // Tillfälligt fel (nät, 429, 5xx): gästen får försöka igen, vi säger inte att presentkort saknas.
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pay, setPay] = useState<{ checkout: Checkout; gift: Gift; notice?: string } | null>(null)
  const checkout = pay?.checkout
  // Betalsteget börjar med kortet och "Skickas till", inte mitt i betalformuläret.
  const payRef = useRef<HTMLDivElement>(null)
  const [returned] = useState(returnedFromStripe)
  const [paid, setPaid] = useState<Paid | null>(returned.paid)
  const info = useLocationInfo()
  // Köpet gästen lämnade för Klarna eller banken utan att betala.
  const [stored] = useState(rememberedPurchase)
  const left = paid ? undefined : stored?.left
  const [notice, setNotice] = useState<string | null>(
    returned.failed ? 'Betalningen gick inte igenom och inget har dragits. Försök igen, gärna med ett annat betalsätt.' : null)

  useEffect(() => {
    if (!left || !stored) return
    let live = true
    void leftPaymentState(config.stripe?.publishableKey, left).then((state) => {
      if (!live) return
      rememberPurchase({ ...stored, left: undefined })
      if (state === 'succeeded' || state === 'processing') return setPaid(state)
      if (state !== 'open') return setNotice((n) => n ?? (state ? NOT_PAID_TEXT : UNSURE_TEXT))
      // Samma betalning igen, så att gästen slipper fylla i allt. Namn, hälsning och adress sparas aldrig i webbläsaren.
      setPay((now) => now ?? {
        checkout: { ...left, amountSek: stored.amountSek, expiresAt: stored.expiresAt },
        gift: { amountSek: stored.amountSek, name: '', greeting: '', sendTo: '' },
        notice: NOT_PAID_TEXT,
      })
    })
    return () => {
      live = false
    }
    // Bara när sidan öppnas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    getOffer(location.locationId)
      .then((o) => (Array.isArray(o?.amountsSek) ? setOffer(o) : setMissing(true)))
      .catch((err) => (err instanceof ApiError && err.status === 404 ? setMissing(true) : setLoadFailed(true)))
  }, [location.locationId, attempt])

  useEffect(() => {
    if (!returned.failed) return
    // Ta bort Stripes parametrar så att en omladdning inte visar felet igen.
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`)
  }, [returned.failed])

  if (paid) return <ThankYou status={paid} gift={pay?.gift} />
  if (missing || !config.tenant.features?.giftCards) {
    return (
      <section className="page-hero page-prose presentkort-page" data-bq-theme="restaurant">
        <h1>Presentkort</h1>
        <p>{`${config.tenant.name} säljer inga presentkort på hemsidan just nu.`}</p>
      </section>
    )
  }
  if (loadFailed) {
    return (
      <section className="page-hero page-prose presentkort-page" data-bq-theme="restaurant">
        <h1>Presentkort</h1>
        <p role="alert">
          {`Vi kunde inte hämta presentkorten just nu. Försök igen, eller ring ${info.name}`}
          {info.phone ? <> på <PhoneLink phone={info.phone} /></> : null}.
        </p>
        <Button variant="primary" onClick={() => { setLoadFailed(false); setAttempt((n) => n + 1) }}>Försök igen</Button>
      </section>
    )
  }
  if (!offer) {
    return (
      <section className="page-hero page-prose presentkort-page" data-bq-theme="restaurant">
        <h1>Presentkort</h1>
        <Printing label="Hämtar presentkorten" />
      </section>
    )
  }

  return (
    <section className="page-hero page-prose presentkort-page presentkort-page--buy" data-bq-theme="restaurant">
      <h1>Presentkort</h1>
      {notice && !checkout ? <Bar variant="banner" tone="danger">{notice}</Bar> : null}
      <p>{`Ge bort en middag hos ${config.tenant.name}. Presentkortet gäller i ${offer.validityMonths} månader och kan användas både i restaurangen och när man beställer här på hemsidan.`}</p>
      {pay ? (
        <div ref={payRef} className="gift-layout">
          <GiftCard {...pay.gift} months={offer.validityMonths} />
          <div className="gift-main">
            {pay.gift.sendTo ? <p className="gift-sendto">Skickas till <strong translate="no">{pay.gift.sendTo}</strong></p> : null}
            <PaymentIntentForm
              clientSecret={pay.checkout.clientSecret}
              stripeAccount={pay.checkout.stripeAccount}
              payLabel={`Betala ${kr(pay.checkout.amountSek)}`}
              returnUrl={`${window.location.origin}${window.location.pathname}?klart=1${window.location.hash}`}
              onPaid={setPaid}
              onBack={() => setPay(null)}
              backLabel="Ändra"
              topRef={payRef}
              notice={pay.notice}
              onLeaving={(leaving) => {
                const purchase = rememberedPurchase()
                if (purchase) rememberPurchase({ ...purchase, left: leaving ? { clientSecret: pay.checkout.clientSecret, stripeAccount: pay.checkout.stripeAccount } : undefined })
              }}
            />
          </div>
        </div>
      ) : null}
      {/* Ligger kvar dold under betalningen, så att Ändra har kvar det gästen fyllt i. */}
      <div hidden={Boolean(checkout)}>
        <Details offer={offer} startSek={left ? stored?.amountSek : undefined} onCheckout={(checkout, gift) => setPay({ checkout, gift })} />
      </div>
      <p><Link to="/presentkort/saldo">Se saldot på ett presentkort</Link></p>
    </section>
  )
}

function Details({ offer, startSek, onCheckout }: { offer: Offer; /** Beloppet i köpet gästen lämnade. */ startSek?: number; onCheckout: (c: Checkout, gift: Gift) => void }) {
  const { config, location } = useSite()
  // Ett id per köp: samma belopp, adresser och hälsning får samma id (shared/requestId.ts).
  const purchaseIds = useRequestId()
  // The chosen tab: one of the fixed amounts, or "custom" (the amount field below).
  const [choice, setChoice] = useState<string>(() => {
    if (startSek && !offer.amountsSek.includes(startSek)) return CUSTOM
    return offer.amountsSek.length ? String(startSek ?? offer.amountsSek[0]) : CUSTOM
  })
  const [custom, setCustom] = useState(choice === CUSTOM && startSek ? String(startSek) : '')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [recipientEmail, setRecipientEmail] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Fältfelen visas först när gästen har försökt gå vidare, inte medan hen skriver.
  const [tried, setTried] = useState(false)
  const customRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const recipientRef = useRef<HTMLInputElement>(null)
  const chosen = choice === CUSTOM ? Number(custom || 0) : Number(choice)
  const customOk = choice !== CUSTOM || (chosen >= offer.customMinSek && chosen <= offer.customMaxSek && Number.isInteger(chosen))
  const emailOk = validEmail(buyerEmail)
  const recipientOk = !recipientEmail.trim() || validEmail(recipientEmail)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!customOk || !emailOk || !recipientOk) {
      setTried(true)
      ;(!customOk ? customRef : !emailOk ? emailRef : recipientRef).current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    const purchase = {
      amountSek: chosen, buyerEmail: buyerEmail.trim(),
      ...(recipientName.trim() ? { recipientName: recipientName.trim() } : {}),
      ...(recipientEmail.trim() ? { recipientEmail: recipientEmail.trim() } : {}),
      ...(message.trim() ? { message: message.trim() } : {}),
    }
    const start = async () => {
      const purchaseId = purchaseIds.for(purchase)
      try {
        const out = await startCheckout(location.locationId, { purchaseId, ...purchase })
        return { purchaseId, out }
      } catch (err) {
        purchaseIds.failed(err)
        throw err
      }
    }
    try {
      // changed_retry: id:t hör till ett annat sparat köp. Ett nytt id, en gång.
      const { purchaseId, out } = await start().catch((err: unknown) => {
        if (err instanceof ApiError && err.message === 'changed_retry') return start()
        throw err
      })
      rememberPurchase({ purchaseId, amountSek: out.amountSek, expiresAt: out.expiresAt })
      onCheckout(out, {
        amountSek: out.amountSek, name: purchase.recipientName ?? '', greeting: purchase.message ?? '',
        sendTo: purchase.recipientEmail ?? purchase.buyerEmail,
      })
    } catch (err) {
      setError(giftErrorMessage(err, 'Det gick inte att starta köpet. Försök igen.'))
    } finally {
      setBusy(false)
    }
  }

  const amountTabs = [...offer.amountsSek.map((a) => ({ key: String(a), label: kr(a) })), { key: CUSTOM, label: 'Eget belopp' }]
  const customError = tried && !customOk
  const emailError = tried && !emailOk
  const recipientError = tried && !recipientOk
  return (
    <div className="gift-layout">
    <GiftCard amountSek={customOk ? chosen : 0} name={recipientName.trim()} greeting={message.trim()} months={offer.validityMonths} />
    <form className="gift-main" onSubmit={submit} noValidate>
      <Bar variant="tab" label="Välj belopp" items={amountTabs} value={choice}
        onChange={(key) => { setChoice(key); if (key !== CUSTOM) setCustom('') }} />
      <div className="booking-grid">
        {choice === CUSTOM ? (
          <label className="booking-field">
            <span>Belopp ({offer.customMinSek}-{offer.customMaxSek} kr)</span>
            <input ref={customRef} inputMode="numeric" value={custom} aria-invalid={customError || undefined}
              aria-describedby={customError ? 'gift-custom-error' : undefined}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} />
            {customError ? (
              <small id="gift-custom-error" className="field-hint error">
                {`Välj ett belopp mellan ${offer.customMinSek} och ${offer.customMaxSek} kr.`}
              </small>
            ) : null}
          </label>
        ) : null}
        <label className="booking-field">
          <span>Mottagarens namn (valfritt)</span>
          <input maxLength={80} value={recipientName} onChange={(e) => setRecipientName(e.target.value)} />
        </label>
        <label className="booking-field booking-field--wide">
          <span>Hälsning (valfritt)</span>
          <textarea maxLength={300} rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <label className="booking-field">
          <span>Mottagarens e-post (valfritt)</span>
          <input ref={recipientRef} type="email" value={recipientEmail}
            aria-invalid={recipientError || undefined}
            aria-describedby={recipientError ? 'gift-recipient-error' : 'gift-recipient-hint'}
            onChange={(e) => setRecipientEmail(e.target.value)} />
          {recipientError
            ? <small id="gift-recipient-error" className="field-hint error">Kontrollera e-postadressen.</small>
            : <small id="gift-recipient-hint" className="field-hint">{recipientEmail.trim() ? 'Koden skickas hit.' : 'Tomt: koden kommer till dig.'}</small>}
        </label>
        <label className="booking-field">
          <span>Din e-post</span>
          <input ref={emailRef} type="email" autoComplete="email" required value={buyerEmail}
            aria-invalid={emailError || undefined} aria-describedby={emailError ? 'gift-email-error' : undefined}
            onChange={(e) => setBuyerEmail(e.target.value)} />
          {emailError ? (
            <small id="gift-email-error" className="field-hint error">
              {buyerEmail.trim() ? 'Kontrollera e-postadressen.' : 'Fyll i din e-post.'}
            </small>
          ) : null}
        </label>
      </div>
      <p className="guest-notice">
        Vi använder e-postadresserna för att skicka presentkortet och kvittot. Kontaktuppgifterna tas bort 24 månader
        efter att kortet har använts eller gått ut; beloppen sparas i 7 år enligt bokföringslagen.{' '}
        {`${config.tenant.name} är personuppgiftsansvarig.`}{' '}
        <Link to="/integritetspolicy" target="_blank" rel="noopener">Läs integritetspolicyn</Link>
      </p>
      {error ? <Bar variant="banner" tone="danger">{error}</Bar> : null}
      <Button type="submit" variant="primary" busy={busy} busyLabel="Startar…">
        {choice === CUSTOM && !customOk ? 'Till betalning' : `Till betalning, ${kr(chosen)}`}
      </Button>
    </form>
    </div>
  )
}

/** "14 nov 2028". */
const dayMonthYear = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  .toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm' }).replace(/\./g, '')

function ThankYou({ status, gift }: { status: Paid; gift?: Gift }) {
  const purchase = rememberedPurchase()
  useEffect(() => {
    // Betalt: nästa besök i fliken ska inte fråga om den betalningen igen.
    const now = rememberedPurchase()
    if (now?.left) rememberPurchase({ ...now, left: undefined })
    return () => rememberPurchase(null)
  }, [])
  return (
    <section className="page-hero page-prose presentkort-page" data-bq-theme="restaurant" aria-live="polite">
      <h1>Tack för köpet!</h1>
      {purchase ? (
        <div className="guest-receipt gift-card">
          <p className="guest-receipt__label">Presentkort</p>
          <p className="guest-receipt__big">{kr(purchase.amountSek)}</p>
          {gift?.name ? <p className="gift-card__to" translate="no">{`Till ${gift.name}`}</p> : null}
          {gift?.sendTo ? <p>Skickas till <span translate="no">{gift.sendTo}</span></p> : null}
          <p className="guest-receipt__label">{`Gäller till och med ${dayMonthYear(purchase.expiresAt)}`}</p>
        </div>
      ) : null}
      <PaidStamp pending={status === 'processing'} text={status === 'processing' ? 'Behandlas' : 'Betalt'} />
      <p>
        {status === 'processing'
          ? 'Betalningen behandlas av banken. Koden kommer via e-post så snart den är klar.'
          : 'Koden kommer via e-post inom några minuter.'}
      </p>
      <p className="cell-muted">Hittar du inte mejlet? Titta i skräpposten. Den som har koden kan använda presentkortet.</p>
    </section>
  )
}
