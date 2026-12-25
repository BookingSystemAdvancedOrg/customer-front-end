import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Bar, Button, Chip, Printing } from '@booqy/brand'
import './evenemang.css'
import { useSite } from '../../shared/SiteContext'
import AddToCalendar from '../../shared/AddToCalendar'
import { StickyBar } from '../../shared/StickyBar'
import { validEmail } from '../boka/bookingApi'
import { PaymentIntentForm } from '../../shared/payment/PaymentIntentForm'
import type { IntentPaid } from '../../shared/payment/PaymentIntentForm'
import { NOT_PAID_TEXT, UNSURE_TEXT, leftPaymentState } from '../../shared/payment/leftPayment'
import { ApiError } from '../../shared/api'
import {
  checkout,
  clampQty,
  codeOf,
  eventImage,
  eventsErrorMessage,
  getEvent,
  isNotFound,
  isPublicEvent,
  kr,
  listingsFor,
  maxFor,
  newId,
  rememberPurchase,
  rememberedPurchase,
  resaleMax,
  time,
  when,
  withOwnHold,
  type PublicEvent,
  type PublicOccurrence,
  type RememberedPurchase,
  type TicketCheckout,
} from './eventsApi'

type Paid = IntentPaid | 'free'
type Load = { kind: 'loading' } | { kind: 'ready'; event: PublicEvent } | { kind: 'missing' } | { kind: 'error' }

/**
 * Efter 3-D Secure skickar Stripe tillbaka hit med `redirect_status`. Tack-
 * sidan visas bara när Stripe säger att betalningen gick igenom eller
 * behandlas, aldrig bara för att `?klart=1` finns.
 */
function returnedFromStripe(): { paid: Paid | null; failed: boolean } {
  if (typeof window === 'undefined') return { paid: null, failed: false }
  const params = new URLSearchParams(window.location.search)
  if (params.get('klart') !== '1') return { paid: null, failed: false }
  const status = params.get('redirect_status')
  if (status === 'succeeded' || status === 'processing') return { paid: status, failed: false }
  return { paid: null, failed: true }
}

/**
 * /evenemang/:eventId: läs om evenemanget, välj datum och biljetter, fyll i
 * namn och e-post, betala med kort (Stripe på restaurangens konto) och få
 * biljetterna via e-post. Platserna hålls i 15 minuter från "Till
 * betalning". Biljetterna utfärdas först när Stripe har bekräftat
 * betalningen (webhook), därför visar tack-sidan inga QR-koder: de finns på
 * biljettsidan som mejlet länkar till. Gratisbiljetter skickas direkt.
 *
 * Biljetter som andra gäster lagt ut (vidareförsäljning till samma pris, om
 * restaurangen tillåter det) köps i en egen beställning med
 * `resaleTransferIds`: samma betalning, men inga nya platser hålls. Ett
 * slutsålt tillfälle går därför att välja när det finns sådana biljetter.
 */
export default function EvenemangDetaljPage() {
  const { eventId = '' } = useParams()
  const { location } = useSite()
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [returned] = useState(returnedFromStripe)
  const [paid, setPaid] = useState<Paid | null>(returned.paid)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let live = true
    getEvent(location.locationId, eventId)
      .then((ev) => live && setLoad(isPublicEvent(ev) ? { kind: 'ready', event: withOwnHold(ev) } : { kind: 'missing' }))
      .catch((err) => live && setLoad(isNotFound(err) ? { kind: 'missing' } : { kind: 'error' }))
    return () => {
      live = false
    }
  }, [location.locationId, eventId, reloadKey])

  useEffect(() => {
    if (!returned.failed) return
    // Ta bort Stripes parametrar så att en omladdning inte visar felet igen.
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`)
  }, [returned.failed])

  const reload = useCallback(() => setReloadKey((n) => n + 1), [])

  if (paid) return <ThankYou status={paid} />
  if (load.kind !== 'ready') {
    return (
      <section className="page-hero page-prose evenemang-page" data-bq-theme="restaurant">
        <h1>Evenemang</h1>
        {load.kind === 'loading' ? <Printing label="Hämtar evenemanget" /> : null}
        {load.kind === 'missing' ? <p>Evenemanget finns inte eller säljs inte längre här.</p> : null}
        {load.kind === 'error' ? (
          <>
            <Bar variant="banner" tone="danger">Evenemanget gick inte att hämta just nu. Kontrollera anslutningen och försök igen.</Bar>
            <Button variant="primary" onClick={() => { setLoad({ kind: 'loading' }); reload() }}>Försök igen</Button>
          </>
        ) : null}
        <p><Link to="/evenemang">Alla evenemang</Link></p>
      </section>
    )
  }
  const ev = load.event
  const image = eventImage(ev)
  return (
    <section className="page-hero page-prose evenemang-page" data-bq-theme="restaurant">
      <p className="hero-kicker"><Link to="/evenemang">Alla evenemang</Link></p>
      <h1>{ev.title}</h1>
      {image ? <img className="evenemang-hero-img" src={image.src} alt={image.alt} width={1200} height={675} /> : null}
      {ev.description ? <p className="evenemang-description">{ev.description}</p> : null}
      <Purchase event={ev} failed={returned.failed} onPaid={setPaid} onStale={reload} />
    </section>
  )
}

function occurrenceText(o: PublicOccurrence, tz?: string | null): string {
  const end = o.endAt ? `-${time(o.endAt, tz)}` : ''
  return `${when(o.startAt, tz)}${end}`
}

function occurrenceStatus(o: PublicOccurrence, listed: number): string {
  if (o.soldOut) return listed ? `Slutsålt, ${listed === 1 ? '1 biljett' : `${listed} biljetter`} från andra gäster` : 'Slutsålt'
  if (o.salesOpen === false) return 'Försäljningen är stängd'
  return o.left === 1 ? '1 plats kvar' : o.left <= 10 ? `${o.left} platser kvar` : 'Biljetter finns'
}

const bookable = (o: PublicOccurrence) => !o.soldOut && o.salesOpen !== false && o.left > 0

function Purchase({ event, failed, onPaid, onStale }: { event: PublicEvent; /** Stripe skickade tillbaka gästen med en betalning som inte gick igenom. */ failed: boolean; onPaid: (p: Paid) => void; onStale: () => void }) {
  const { config, location } = useSite()
  const tz = location.timezone
  const listedFor = (o: PublicOccurrence) => listingsFor(event, o.occurrenceId).length
  const selectable = (o: PublicOccurrence) => bookable(o) || listedFor(o) > 0
  const firstOpen = event.occurrences.find(bookable) ?? event.occurrences.find(selectable)
  const [occurrenceId, setOccurrenceId] = useState(firstOpen?.occurrenceId ?? '')
  // Ett datum, en biljettsort och inget från andra gäster: en biljett är redan vald.
  const [chosen, setQty] = useState<Record<string, number>>((): Record<string, number> => {
    const [type] = event.ticketTypes
    const only = event.occurrences.length === 1 && event.ticketTypes.length === 1 && !listingsFor(event, event.occurrences[0].occurrenceId).length
    return only && type.available && bookable(event.occurrences[0]) ? { [type.typeId]: 1 } : {}
  })
  const [pickedIds, setPicked] = useState<string[]>([])
  const [buyerName, setBuyerName] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [buyerPhone, setBuyerPhone] = useState('')
  const [orderId, setOrderId] = useState(newId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [gaps, setGaps] = useState<{ tickets?: string; name?: string; email?: string }>({})
  const nameRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [button, setButton] = useState<Element | null>(null)
  // Köpet som håller platser utan att vara betalt (även före en omladdning): nästa köp ersätter det.
  const [stored] = useState(rememberedPurchase)
  const unpaid = useRef(stored?.eventId === event.eventId ? stored.orderId : undefined)
  // Försöket vars svar försvann: servern kan ha sparat det med de här kontaktuppgifterna.
  const unanswered = useRef<{ orderId: string; contact: string } | null>(null)
  const [held, setHeld] = useState<TicketCheckout | null>(null)
  // Köpet gästen lämnade för Klarna eller banken utan att betala: samma betalning igen medan platserna hålls.
  const [resumed, setResumed] = useState<RememberedPurchase | null>(null)
  // Står vid betalningen när den visas igen (sidan rullar dit), annars överst i formuläret.
  const [notice, setNotice] = useState<string | null>(
    failed ? 'Betalningen gick inte igenom och inget har dragits. Försök igen, gärna med ett annat betalsätt.' : null)
  // Betalsteget börjar med rubriken, antalet och hur länge platserna hålls, inte mitt i betalformuläret.
  const payRef = useRef<HTMLDivElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)

  const occurrence = event.occurrences.find((o) => o.occurrenceId === occurrenceId)
  const listings = listingsFor(event, occurrenceId)
  // Efter en omladdning (sold_out, resale_taken, changed_retry) kan färre finnas: valet hålls inom det som finns.
  const picked = listings.filter((r) => pickedIds.includes(r.transferId))
  const resaleSek = picked.reduce((sum, r) => sum + r.priceSek, 0)
  const qty = picked.length ? {} : clampQty(chosen, event.ticketTypes, occurrence, event.perOrderMax)
  const seats = Object.values(qty).reduce((a, b) => a + b, 0)
  const total = picked.length || seats
  const amountSek = picked.length ? resaleSek : event.ticketTypes.reduce((sum, t) => sum + (qty[t.typeId] ?? 0) * t.priceSek, 0)
  const lines = event.ticketTypes.filter((t) => (qty[t.typeId] ?? 0) > 0).map((t) => ({ typeId: t.typeId, qty: qty[t.typeId] }))

  // Ett nytt val är en ny beställning (servern svarar changed_retry på samma id med andra rader).
  const change = (fn: () => void) => {
    fn()
    setOrderId(newId())
    setError(null)
    setGaps((g) => ({ ...g, tickets: undefined }))
  }
  // Andrahandsbiljetter och nya platser är olika beställningar: det ena valet nollar det andra.
  const pick = (transferId: string, on: boolean) => change(() => {
    setQty({})
    setPicked((ids) => (on ? [...ids.filter((i) => i !== transferId), transferId] : ids.filter((i) => i !== transferId)))
  })
  const chooseSeats = (fn: () => void) => change(() => { setPicked([]); fn() })

  useEffect(() => {
    const left = stored?.eventId === event.eventId ? stored.left : undefined
    if (!stored || !left) return
    let live = true
    void leftPaymentState(config.stripe?.publishableKey, left).then((state) => {
      if (!live) return
      rememberPurchase({ ...stored, left: undefined })
      if (state === 'succeeded' || state === 'processing') return onPaid(state)
      if (!failed) setNotice(state ? NOT_PAID_TEXT : UNSURE_TEXT)
      if (state !== 'open' || Date.parse(left.until) <= Date.now()) return
      setResumed(stored)
      setHeld((now) => now ?? { clientSecret: left.clientSecret, stripeAccount: left.stripeAccount, amountSek: stored.amountSek, expiresAt: left.until })
    })
    return () => {
      live = false
    }
    // Bara när sidan öppnas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])
  useEffect(() => {
    if (emailError) emailRef.current?.focus()
  }, [emailError])

  if (!event.occurrences.length) {
    return (
      <>
        {notice ? <Bar variant="banner" tone="danger">{notice}</Bar> : null}
        <p>Det finns inga kommande tillfällen just nu.</p>
      </>
    )
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    // Allt som saknas sägs på en gång, och fokus går till det första.
    const missing = {
      tickets: !occurrence || (!lines.length && !picked.length) ? 'Välj minst en biljett' : undefined,
      name: buyerName.trim() ? undefined : 'Fyll i ditt namn',
      email: validEmail(buyerEmail) ? undefined : 'Fyll i din e-post',
    }
    setGaps(missing)
    if (missing.tickets || missing.name || missing.email) {
      const first = missing.tickets
        // Ett slutsålt datum har bara andra gästers biljetter att välja.
        ? formRef.current?.querySelector<HTMLElement>('.evenemang-types :is(button, input):not(:disabled)')
        : missing.name ? nameRef.current : emailRef.current
      first?.focus()
      return
    }
    if (!occurrence) return
    setBusy(true)
    setError(null)
    setEmailError(null)
    const buyer = {
      buyerName: buyerName.trim(), buyerEmail: buyerEmail.trim(),
      ...(buyerPhone.trim() ? { buyerPhone: buyerPhone.trim() } : {}),
    }
    const contact = JSON.stringify(buyer)
    let id = orderId
    const send = () => checkout(location.locationId, {
      orderId: id, occurrenceId,
      ...(picked.length ? { resaleTransferIds: picked.map((r) => r.transferId) } : { lines }),
      ...buyer,
      ...(unpaid.current && unpaid.current !== id ? { replacesOrderId: unpaid.current } : {}),
    })
    const times = { startAt: occurrence.startAt, ...(occurrence.endAt ? { endAt: occurrence.endAt } : {}) }
    try {
      const out = await send().catch((err: unknown) => {
        // Bara kontaktuppgifterna skiljer från det sparade köpet: ett nytt köp ersätter det, en gång.
        const last = unanswered.current
        if (codeOf(err) !== 'changed_retry' || last?.orderId !== id || last.contact === contact) throw err
        unpaid.current = id
        id = newId()
        setOrderId(id)
        return send()
      })
      if (!out.clientSecret) {
        rememberPurchase({ eventId: event.eventId, title: event.title, amountSek: out.amountSek, qty: total, ...times })
        onPaid('free')
        return
      }
      unpaid.current = id
      rememberPurchase({ orderId: id, eventId: event.eventId, title: event.title, amountSek: out.amountSek, qty: total, ...times,
        hold: { occurrenceId, lines: picked.length ? [] : lines, resale: picked, until: out.expiresAt } })
      setHeld(out)
    } catch (err) {
      const lost = !(err instanceof ApiError) || err.status >= 500
      if (lost && unanswered.current?.orderId !== id) unanswered.current = { orderId: id, contact }
      // Det kan ändå hålla platser: väljer gästen om ersätter nästa köp det (servern bortser från ett okänt id).
      if (lost) unpaid.current ??= id
      const code = codeOf(err)
      const msg = eventsErrorMessage(err, 'Det gick inte att starta köpet. Försök igen.')
      if (code === 'invalid_email') setEmailError(msg)
      else setError(msg)
      if (code === 'previous_order_paid') {
        unpaid.current = undefined
        rememberPurchase(null)
      }
      if (code && ['sold_out', 'type_sold_out', 'sales_closed', 'changed_retry', 'resale_taken'].includes(code)) {
        setOrderId(newId())
        if (code === 'resale_taken') setPicked([])
        onStale()
      }
    } finally {
      setBusy(false)
    }
  }

  if (held && held.clientSecret) {
    const { clientSecret, stripeAccount } = held
    const account = stripeAccount ?? config.stripe?.accountId ?? null
    const count = resumed?.qty ?? total
    const at = resumed?.startAt ? { startAt: resumed.startAt, endAt: resumed.endAt } as PublicOccurrence : occurrence
    return (
      <div ref={payRef} className="evenemang-pay">
        <h2>Betala</h2>
        <p>
          {`${count} ${count === 1 ? 'biljett' : 'biljetter'}${picked.length ? ' från andra gäster' : ''}, ${at ? occurrenceText(at, tz) : ''}. `}
          {`${picked.length ? 'Biljetterna' : 'Platserna'} hålls till kl. ${time(held.expiresAt, tz)}.`}
        </p>
        <PaymentIntentForm
          clientSecret={clientSecret}
          stripeAccount={account}
          payLabel={`Betala ${kr(held.amountSek)}`}
          returnUrl={`${window.location.origin}${window.location.pathname}?klart=1`}
          onPaid={onPaid}
          onBack={() => { setHeld(null); setResumed(null); setNotice(null); setOrderId(newId()) }}
          backLabel="Ändra biljetterna"
          topRef={payRef}
          notice={notice}
          onLeaving={(leaving) => {
            const purchase = rememberedPurchase()
            if (purchase) rememberPurchase({ ...purchase, left: leaving && account ? { clientSecret, stripeAccount: account, until: held.expiresAt } : undefined })
          }}
        />
      </div>
    )
  }

  const onSale = event.occurrences.some(selectable)
  const resaleOnly = listings.length > 0 && !(occurrence && bookable(occurrence))
  const ticketsError = <small id="evenemang-tickets-error" className="field-hint error">{gaps.tickets}</small>
  const count = `${total} ${total === 1 ? 'biljett' : 'biljetter'}`
  const label = amountSek > 0 ? `Till betalning · ${kr(amountSek)}` : total > 0 ? 'Hämta biljetterna' : 'Till betalning'
  const busyLabel = picked.length ? 'Reserverar biljetterna…' : 'Reserverar platser…'
  // Slutsålt sist.
  const dates = [...event.occurrences].sort((a, b) => Number(!selectable(a)) - Number(!selectable(b)))
  const gone = (t: PublicEvent['ticketTypes'][number]) => !t.available && !qty[t.typeId]
  const types = [...event.ticketTypes].sort((a, b) => Number(gone(a)) - Number(gone(b)))
  return (
    <form ref={formRef} id="biljettkop" onSubmit={submit} noValidate className="evenemang-form">
      {notice ? <Bar variant="banner" tone="danger">{notice}</Bar> : null}
      <fieldset className="evenemang-fieldset">
        <legend>{event.occurrences.length > 1 ? 'Välj datum' : 'Datum'}</legend>
        <div className="evenemang-dates">
          {dates.map((o) => {
            const open = selectable(o)
            return (
              <label key={o.occurrenceId} className={`evenemang-date${open ? '' : ' is-closed'}`}>
                <input type="radio" name="occurrence" value={o.occurrenceId} disabled={!open}
                  checked={occurrenceId === o.occurrenceId}
                  onChange={() => change(() => { setOccurrenceId(o.occurrenceId); setQty({}); setPicked([]) })} />
                <span className="evenemang-date__when">{occurrenceText(o, tz)}</span>
                <span className="evenemang-date__left">{occurrenceStatus(o, listedFor(o))}</span>
              </label>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="evenemang-fieldset" disabled={!occurrence || !bookable(occurrence)}
        aria-describedby={gaps.tickets ? 'evenemang-tickets-error' : undefined}>
        <legend>Biljetter</legend>
        <ul className="evenemang-types">
          {types.map((t) => {
            const n = qty[t.typeId] ?? 0
            const max = maxFor(t, occurrence, event.perOrderMax, seats - n)
            const id = `typ-${t.typeId}`
            return (
              <li key={t.typeId} className={`evenemang-type${!t.available && n === 0 ? ' is-sold-out' : ''}`}>
                <div className="evenemang-type__info">
                  <span className="evenemang-type__name" id={`${id}-namn`}>{t.name}</span>
                  <span className="evenemang-type__price">{t.priceSek ? kr(t.priceSek) : 'Gratis'}</span>
                  {t.includes ? <span className="cell-muted">{t.includes}</span> : null}
                </div>
                {!t.available && n === 0 ? (
                  <Chip tone="warning" className="evenemang-type__sold-out">Slutsåld</Chip>
                ) : (
                  <div className="evenemang-qty" role="group" aria-labelledby={`${id}-namn`}>
                    <Button size="sm" aria-label={`En ${t.name} färre`} disabled={n === 0}
                      onClick={() => chooseSeats(() => setQty((q) => ({ ...q, [t.typeId]: n - 1 })))}>−</Button>
                    <output className="evenemang-qty__n" aria-live="polite" aria-label={`Antal ${t.name}`}>{n}</output>
                    <Button size="sm" aria-label={`En ${t.name} till`} disabled={n >= max}
                      onClick={() => chooseSeats(() => setQty((q) => ({ ...q, [t.typeId]: n + 1 })))}>+</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <p className="cell-muted">{`Högst ${event.perOrderMax} biljetter per beställning.`}</p>
        {gaps.tickets && !resaleOnly ? ticketsError : null}
      </fieldset>

      {listings.length ? (
        <fieldset className="evenemang-fieldset" disabled={!occurrence || occurrence.salesOpen === false}>
          <legend>Biljetter från andra gäster</legend>
          <p className="cell-muted evenemang-resale-intro">
            Gäster som fått förhinder säljer sina biljetter här, alltid till samma pris som de betalade. Du betalar till
            restaurangen som vanligt och får en egen biljett med QR-kod via e-post. Andrahandsbiljetter köps i en egen
            beställning, högst {resaleMax(event)} åt gången.
          </p>
          <ul className="evenemang-types">
            {listings.map((r) => {
              const on = pickedIds.includes(r.transferId)
              const full = !on && picked.length >= resaleMax(event)
              return (
                <li key={r.transferId} className={`evenemang-type evenemang-resale${on ? ' is-picked' : ''}`}>
                  <label className="evenemang-resale__pick">
                    <input type="checkbox" checked={on} disabled={full} aria-label={`${r.typeName}, ${kr(r.priceSek)}`}
                      onChange={(e) => pick(r.transferId, e.target.checked)} />
                    <span className="evenemang-type__info">
                      <span className="evenemang-type__name">{r.typeName}</span>
                      <span className="evenemang-type__price">{kr(r.priceSek)}</span>
                    </span>
                  </label>
                  <Chip tone="info">Från en annan gäst</Chip>
                </li>
              )
            })}
          </ul>
          {gaps.tickets && resaleOnly ? ticketsError : null}
        </fieldset>
      ) : null}

      <fieldset className="evenemang-fieldset">
        <legend>Dina uppgifter</legend>
        <div className="booking-grid">
          <div className="catering-field">
            <label className="booking-field">
              <span>Namn</span>
              <input ref={nameRef} autoComplete="name" maxLength={80} required value={buyerName}
                aria-invalid={gaps.name ? true : undefined} aria-describedby={gaps.name ? 'evenemang-name-error' : undefined}
                onChange={(e) => { setBuyerName(e.target.value); setGaps((g) => ({ ...g, name: undefined })) }} />
            </label>
            {gaps.name ? <small id="evenemang-name-error" className="field-hint error">{gaps.name}</small> : null}
          </div>
          <label className="booking-field">
            <span>E-post</span>
            <input ref={emailRef} type="email" autoComplete="email" required value={buyerEmail}
              aria-invalid={emailError || gaps.email ? true : undefined} aria-describedby={emailError || gaps.email ? 'evenemang-email-error' : 'evenemang-email-hint'}
              onChange={(e) => { setBuyerEmail(e.target.value); setEmailError(null); setGaps((g) => ({ ...g, email: undefined })) }} />
            {emailError || gaps.email
              ? <small id="evenemang-email-error" className="field-hint error">{emailError ?? gaps.email}</small>
              : <small id="evenemang-email-hint" className="field-hint">Biljetterna och kvittot skickas hit.</small>}
          </label>
          <label className="booking-field">
            <span>Telefon (valfritt)</span>
            <input type="tel" autoComplete="tel" maxLength={20} value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} />
          </label>
        </div>
      </fieldset>

      <p className="guest-notice">
        Vi använder ditt namn och din e-post för att skicka biljetterna och kvittot och för att släppa in dig. Namn och
        kontaktuppgifter tas bort 24 månader efter evenemanget; beloppen sparas i 7 år enligt bokföringslagen.{' '}
        {`${config.tenant.name} är personuppgiftsansvarig.`}{' '}
        <Link to="/integritetspolicy" target="_blank" rel="noopener">Läs integritetspolicyn</Link>
      </p>
      <div ref={errorRef} tabIndex={-1} className="evenemang-error">
        {error ? <Bar variant="banner" tone="danger">{error}</Bar> : null}
      </div>
      {event.refundPolicy ? (
        <div className="evenemang-refund">
          <h2>Återbetalning</h2>
          <p>{event.refundPolicy}</p>
        </div>
      ) : null}
      <p className="evenemang-total" aria-live="polite">{`Totalt ${kr(amountSek)}`}</p>
      {!onSale ? <p className="cell-muted">Alla biljetter är slut, eller så är försäljningen stängd.</p> : null}
      <div ref={setButton} className="evenemang-submit">
        <Button type="submit" variant="primary" busy={busy} busyLabel={busyLabel} disabled={!onSale}>{label}</Button>
      </div>
      {total > 0 ? (
        <StickyBar targets={[button]}>
          <p><span>{count}</span><strong>{kr(amountSek)}</strong></p>
          <button type="submit" form="biljettkop" className="btn-primary" disabled={busy}>{busy ? busyLabel : label}</button>
        </StickyBar>
      ) : null}
    </form>
  )
}

function ThankYou({ status }: { status: Paid }) {
  const [purchase] = useState(rememberedPurchase)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    // Betalt: köpet får inte längre ersättas av nästa, och nästa besök ska inte fråga om betalningen.
    if (purchase) rememberPurchase({ ...purchase, orderId: undefined, left: undefined })
    return () => rememberPurchase(null)
  }, [purchase])
  const { config, location } = useSite()
  const tz = location.timezone
  const tickets = purchase ? `${purchase.qty} ${purchase.qty === 1 ? 'biljett' : 'biljetter'}` : ''
  const calendar = useMemo(() => {
    if (!purchase?.startAt) return null
    const start = new Date(purchase.startAt)
    return {
      uid: `${purchase.eventId}-${start.getTime()}@booqy.se`,
      title: `${purchase.title}, ${config.tenant.name}`,
      start,
      // Utan sluttid: två timmar.
      end: purchase.endAt ? new Date(purchase.endAt) : new Date(start.getTime() + 2 * 3_600_000),
      location: location.address || undefined,
    }
  }, [purchase, config.tenant.name, location.address])
  return (
    <section className="page-hero page-prose evenemang-page" data-bq-theme="restaurant" aria-live="polite">
      <h1 ref={heading} tabIndex={-1}>{status === 'free' ? 'Klart!' : 'Tack för köpet!'}</h1>
      {status === 'processing' ? <p>Betalningen behandlas av banken. Biljetterna skickas när den är klar.</p> : null}
      {purchase ? (
        <div className="guest-receipt evenemang-receipt">
          <p><strong translate="no">{purchase.title}</strong></p>
          {purchase.startAt ? <p className="evenemang-receipt__when">{occurrenceText({ startAt: purchase.startAt, endAt: purchase.endAt } as PublicOccurrence, tz)}</p> : null}
          <p>{tickets}</p>
          <p className="guest-receipt__big">{purchase.amountSek > 0 ? kr(purchase.amountSek) : 'Gratis'}</p>
        </div>
      ) : null}
      <p>Biljetterna kommer till din e-post. Visa QR-koden i dörren.</p>
      <p className="cell-muted">Hittar du inte mejlet? Titta i skräpposten. Den som har länken kan visa biljetterna.</p>
      {calendar ? <AddToCalendar event={calendar} fileName="evenemang.ics" /> : null}
      <p><Link to="/evenemang">Fler evenemang</Link></p>
    </section>
  )
}
