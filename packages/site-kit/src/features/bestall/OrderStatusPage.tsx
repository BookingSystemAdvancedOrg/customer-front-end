import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { clearCart, clock, getOrder, kronor, loadUnpaid, orderErrorMessage, recallToken } from './orderApi'
import type { GuestOrder } from './orderApi'
import { FlowSteps } from '../../shared/FlowSteps'
import { Celebrate } from '../../shared/Celebrate'
import { PhoneLink } from '../../shared/PhoneLink'
import { useSite } from '../../shared/SiteContext'
import { mapsHref } from '../../shared/maps'
import { PaidWithNote } from '../../shared/payment/PaidWithNote'
import { PaymentTicket } from '../../shared/payment/PaymentTicket'
import { paidWithLabel, refundWay } from '../../shared/payment/paidWith'

/** Hur ofta sidan frågar om beställningen medan gästen väntar. */
export const STATUS_POLL_MS = 5_000
/** Betald för en tid mer än en timme bort: köket börjar inte än, så sidan frågar mer sällan. */
const LATER_POLL_MS = 60_000

function pollDelay(order: GuestOrder): number {
  const later = order.status === 'confirmed' && order.pickupAt && Date.parse(order.pickupAt) - Date.now() > 3_600_000
  return later ? LATER_POLL_MS : STATUS_POLL_MS
}

/** Den valda hämtningstiden, så länge den kan hållas (betalades det för sent gäller readyEstimate). */
function pickupTime(order: GuestOrder): string | null {
  if (!order.pickupAt) return null
  return order.readyEstimate && Date.parse(order.readyEstimate) > Date.parse(order.pickupAt) ? null : clock(order.pickupAt)
}
/** Så länge sidan väntar på att betalningen bekräftas innan den ger upp. */
const PAYMENT_WAIT_MS = 3 * 60_000

const FINAL = new Set<GuestOrder['status']>(['completed', 'cancelled', 'failed'])

/** Token ur länkens #-del (kvittomejlet), annars den fliken fick vid beställningen. */
function tokenFor(orderId: string): string {
  try {
    const fromHash = decodeURIComponent(window.location.hash.replace(/^#/, ''))
    if (fromHash) return fromHash
  } catch {
    // Trasig länk - prova fliken.
  }
  return recallToken(orderId) ?? ''
}

/** Bordet på en äldre beställning från QR-koden: "Bord 7", ett namngivet bord, eller "Ditt bord". */
function placeTitle(order: GuestOrder): string {
  const label = order.tableLabel ?? ''
  if (!label) return 'Ditt bord'
  return /^\d/.test(label) ? `Bord ${label}` : label
}

/** Bordet inne i en mening: "bord 7", ett eget namn som det är, annars "ditt bord". */
function tableInText(order: GuestOrder): string {
  const label = order.tableLabel?.trim() ?? ''
  if (!label) return 'ditt bord'
  return /^\d/.test(label) ? `bord ${label}` : label
}

/** Betald efter beställningens dag: köket får den aldrig, så inget på sidan får lova mat. */
function isLate(order: GuestOrder): boolean {
  return Boolean(order.paidLate) && order.status !== 'cancelled'
}

/** Svaret först: statusen som sidans rubrik. */
function headline(order: GuestOrder): string {
  if (isLate(order)) return 'Betalningen kom för sent'
  const pickup = order.mode === 'pickup'
  switch (order.status) {
    case 'pending_payment':
      return 'Väntar på betalning'
    case 'confirmed':
      return 'Mottagen'
    case 'preparing':
      return 'Tillagas'
    case 'ready':
      return pickup ? 'Klar att hämta' : 'På väg till bordet'
    case 'completed':
      return pickup ? 'Hämtad' : 'Serverad'
    case 'cancelled':
      return 'Avbruten'
    case 'failed':
      return 'Betalningen gick inte igenom'
  }
}

const STEPS: { status: GuestOrder['status']; label: string }[] = [
  { status: 'confirmed', label: 'Betald' },
  { status: 'preparing', label: 'Tillagas' },
  { status: 'ready', label: 'Klar' },
  { status: 'completed', label: 'Hämtad' },
]

/** Vad som händer härnäst, under rubriken. */
function nextUp(order: GuestOrder): string | null {
  if (isLate(order)) return null
  const table = tableInText(order)
  switch (order.status) {
    case 'pending_payment':
      return 'Oftast några sekunder, ibland längre. Sidan uppdateras av sig själv.'
    case 'confirmed':
      if (pickupTime(order)) return `Maten lagas till ${pickupTime(order)}. Vi sms:ar när köket börjar och när den är klar att hämta.`
      return order.mode === 'pickup'
        ? 'Köket har fått beställningen. Vi sms:ar när maten lagas och när den är klar att hämta.'
        : `Köket har fått beställningen. Vi sms:ar när maten lagas och kommer till ${table}.`
    case 'cancelled':
      return 'Beställningen är avbruten av restaurangen.'
    case 'failed':
      return 'Betalningen godkändes inte, så inget har dragits. Varukorgen finns kvar.'
    case 'preparing':
      return order.mode === 'pickup' ? 'Snart klart. Du får ett sms när maten går att hämta.' : 'Snart klart. Maten kommer till bordet.'
    case 'ready':
      return order.mode === 'pickup' ? `Säg ditt namn eller ${order.number ? `#${order.number}` : 'beställningsnumret'} när du hämtar.` : null
    default:
      return null
  }
}

/** Presentkortets del, när API:t skickar den. */
function giftPart(order: GuestOrder): { name: string; paid: number; back: number } | null {
  const paid = order.giftCard?.debitedOre ?? 0
  if (!(paid > 0)) return null
  const last4 = order.giftCard?.last4
  return { name: `presentkort${last4 ? ` ****${last4}` : ''}`, paid, back: order.giftCard?.refundedOre ?? 0 }
}

/** Det som är tillbaka, med samma ord som mejlet (application shared/order_messages.py). Null = inget, eller ett äldre API. */
function returnedText(order: GuestOrder): string | null {
  const gift = giftPart(order)
  const parts = [
    ...(gift?.back ? [`${kronor(gift.back)} till ditt ${gift.name}`] : []),
    ...(order.refundedOre ? [`${kronor(order.refundedOre)}${refundWay(order.paidWith)}`] : []),
  ]
  if (!parts.length) return null
  const total = parts.length > 1 ? `${kronor((gift?.back ?? 0) + (order.refundedOre ?? 0))}: ` : ''
  return `Restaurangen har betalat tillbaka ${total}${parts.join(' och ')}.`
}

/** Vart pengarna går när beställningen är avbruten eller betald för sent. */
function refundText(order: GuestOrder, late: boolean): string {
  const gift = giftPart(order)
  const way = refundWay(order.paidWith)
  if (order.refundIssue) {
    return `${order.refundHandled ? 'Återbetalningen gick inte fram, så restaurangen har betalat tillbaka på annat sätt.'
      : 'Återbetalningen gick inte fram. Restaurangen betalar tillbaka på annat sätt och hör av sig.'}${
      order.refundedOre ? ` ${kronor(order.refundedOre)} har betalats tillbaka${way}.` : ''}${
      gift?.back ? ` ${kronor(gift.back)} har förts tillbaka till ditt ${gift.name}.` : ''}`
  }
  const returned = returnedText(order)
  if (late && returned && (order.refundedOre || gift?.paid === order.totalAmount)) {
    return `Betalningen kom in efter beställningens dag, så maten lagas inte. ${returned}`
  }
  if (late) {
    // Äldre API: 'refunded' utan avbokning gäller bara det som drogs vid betalningen, aldrig ett presentkorts del.
    const rest = !gift ? 'Betalade du en del med presentkort, kontakta restaurangen om den delen.'
      : gift.back ? `${kronor(gift.back)} har förts tillbaka till ditt ${gift.name}.`
        : `Kontakta restaurangen om de ${kronor(gift.paid)} du betalade med ${gift.name}.`
    return `Betalningen kom in efter beställningens dag, så maten lagas inte. Det som drogs vid betalningen betalas tillbaka${way}. ${rest}`
  }
  if (!gift) return `Hela beloppet, ${kronor(order.totalAmount)}, betalas tillbaka${way}.`
  // Samma ord och belopp som mejlet om avbokningen (application shared/order_messages.py).
  const card = order.totalAmount - gift.paid
  const back = kronor(gift.back || gift.paid)
  return card > 0
    ? `Hela beloppet betalas tillbaka: ${back} till ditt ${gift.name} och ${kronor(card)}${way}.`
    : `Hela beloppet, ${back}, förs tillbaka till ditt ${gift.name}.`
}

/** Vad presentkortet och kortet betalade, under summan; utan presentkort en rad om betalsättet. */
function PaidParts({ order }: { order: GuestOrder }) {
  const gift = giftPart(order)
  if (!gift) return <PaidWithNote paidWith={order.paidWith} />
  const card = order.totalAmount - gift.paid
  const way = paidWithLabel(order.paidWith)
  return (
    <>
      <div className="order-paid-part"><span>{gift.name.replace('p', 'P')}</span><span>{kronor(gift.paid)}</span></div>
      {card > 0 && (
        <div className="order-paid-part"><span translate={way ? 'no' : undefined}>{way ?? 'Kort'}</span><span>{kronor(card)}</span></div>
      )}
    </>
  )
}

/** Ögonblicken som firas: betalningen gick igenom och maten är klar. */
const CELEBRATE = new Set<GuestOrder['status']>(['confirmed', 'ready'])

/**
 * Gästens beställning: /bestallning/<plats>/<id>. Hit går gästen när
 * betalningen på beställningssidan gått igenom (eller kommer tillbaka från
 * Swish, Klarna eller banken), och hit leder länken i kvittomejlet.
 * Sidan frågar var femte sekund tills beställningen är klar.
 *
 * Kom gästen tillbaka utan att betala (avbröt Swish eller gick bakåt) visas
 * formuläret för samma betalning. Det visas, och tas bort, först när två
 * svar i rad säger det: en betalning som just godkänts kan stå som öppen
 * några sekunder, och ett enstaka svar får inte tömma ett halvskrivet kort.
 */
export default function OrderStatusPage() {
  const { locationId = '', orderId = '' } = useParams()
  const [token] = useState(() => tokenFor(orderId))
  const [order, setOrder] = useState<GuestOrder | null>(null)
  const [error, setError] = useState<string | null>(
    token ? null : 'Länken är ofullständig. Använd länken i ditt kvitto (mejlet).',
  )
  const [gaveUp, setGaveUp] = useState(false)
  const { config } = useSite()
  const navigate = useNavigate()
  const [payment, setPayment] = useState<GuestOrder['payment'] | null>(null)
  // Räknas upp när gästen betalat här: då frågar sidan på nytt direkt.
  const [round, setRound] = useState(0)
  const paidHere = useCallback(() => {
    setPayment(null)
    setRound((n) => n + 1)
    // Statusen och tiden står överst, ovanför betalknappen gästen just tryckte på.
    window.scrollTo({ top: 0 })
  }, [])

  useEffect(() => {
    if (!token) return
    let cancelled = false
    let timer: number | undefined
    let waitingSince = Date.now()
    let shown = false
    let differs = 0
    const poll = async () => {
      try {
        const next = await getOrder(locationId, orderId, token)
        if (cancelled) return
        setOrder(next)
        setError(null)
        // Betald (även efter Swish/Klarna utanför sidan): varukorgen är förbrukad.
        // Bara för flikens senaste beställning; en äldre får inte tömma en ny varukorg.
        if (next.paymentStatus === 'paid' && loadUnpaid(locationId)?.orderId === orderId) clearCart(locationId)
        const pending = next.status === 'pending_payment'
        const open = pending ? next.payment : undefined
        differs = Boolean(open) === shown ? 0 : differs + 1
        if (differs === 2 || (shown && !pending)) {
          shown = Boolean(open)
          differs = 0
          waitingSince = Date.now()
          setPayment(open ?? null)
        }
        const waitingTooLong = pending && !open && !shown && Date.now() - waitingSince > PAYMENT_WAIT_MS
        setGaveUp(waitingTooLong)
        if (!FINAL.has(next.status) && !isLate(next) && !waitingTooLong) timer = window.setTimeout(poll, pollDelay(next))
      } catch (err) {
        if (cancelled) return
        setError(orderErrorMessage(err))
        timer = window.setTimeout(poll, STATUS_POLL_MS * 3)
      }
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [locationId, orderId, token, round])

  const stepIndex = order ? STEPS.findIndex((s) => s.status === order.status) : -1
  const reachedAll = order?.status === 'completed'
  const steps = order?.mode === 'table' ? STEPS.map((s) => (s.status === 'completed' ? { ...s, label: 'Serverad' } : s)) : STEPS
  const hint = payment ? 'Beställningen finns kvar. Betala här, så går den till köket.' : order ? nextUp(order) : null
  const toPay = order ? payment?.chargedAmount ?? order.totalAmount : 0
  const late = order ? isLate(order) : false
  const celebrate = order && !late && CELEBRATE.has(order.status)
  const refunded = order?.status === 'cancelled' || (late && order?.paymentStatus === 'refunded')
  // Återbetald utan att vara avbruten: en del, eller allt efter hämtning.
  const kept = order && !refunded ? (order.refundIssue ? refundText(order, false) : returnedText(order)) : null

  return (
    <section className={`booking-confirmation order-status${celebrate ? ' is-success' : ''}`}>
      {celebrate && <Celebrate key={order.status} />}
      <div className="order-head">
        {order ? <span>Beställning</span> : <h1>Din beställning</h1>}
        {order?.number ? (
          <span translate="no" className={`order-code${order.status === 'cancelled' ? ' order-code--muted'
            : !late && ['ready', 'completed'].includes(order.status) ? '' : ' order-code--waiting'}`}>#{order.number}</span>
        ) : null}
      </div>
      {!order && !error && (
        <div className="printing printing--inline" role="status" aria-label="Hämtar beställningen">
          <span className="printing__label">Hämtar beställningen</span>
          <i /><i /><i />
        </div>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      {order && (
        <>
          {order.mode === 'table' && <p className="order-table-chip order-place">{placeTitle(order)}</p>}
          <h1 className={`booking-status order-state${!late && ['ready', 'completed'].includes(order.status) ? ' stamp-ok' : ''}`} aria-live="polite" key={order.status}>
            {payment ? 'Betalningen blev inte klar' : headline(order)}
          </h1>
          {!late && order.mode === 'pickup' && ['confirmed', 'preparing'].includes(order.status) && order.readyEstimate && (
            <p className="order-eta">
              {pickupTime(order) ? 'Hämtas' : 'Klar ca'} <strong>{pickupTime(order) ?? clock(order.readyEstimate)}</strong>
            </p>
          )}
          {hint && <p className="order-next" aria-live="polite">{hint}</p>}
          {payment && (
            <PaymentTicket
              publishableKey={config.stripe.publishableKey}
              stripeAccount={payment.stripeAccount}
              clientSecret={payment.clientSecret}
              summary={toPay < order.totalAmount && (
                <>
                  <div className="cart-discount"><span>Presentkort</span><span>-{kronor(order.totalAmount - toPay)}</span></div>
                  <div className="cart-total"><span>Att betala</span><span>{kronor(toPay)}</span></div>
                </>
              )}
              payLabel={`Betala ${kronor(toPay)}`}
              onPaid={paidHere}
              onBack={() => navigate('/bestall')}
              backLabel="Ändra beställningen"
            />
          )}
          {!late && !['pending_payment', 'failed', 'cancelled'].includes(order.status) && (
            <FlowSteps steps={steps} current={stepIndex + 1} done={reachedAll} label="Beställning" />
          )}
          {!late && order.status === 'ready' && order.mode === 'pickup' && order.location?.address && (
            <>
              <p className="order-hint">{`Hämta hos ${order.location.name} - ${order.location.address}.`}</p>
              <a className="btn-primary order-cta" href={mapsHref(order.location.address)} target="_blank" rel="noreferrer">
                Visa vägen
              </a>
            </>
          )}
          {order.status === 'pending_payment' && gaveUp && (
            <p className="notice" role="status">
              Vi har inte fått besked om betalningen än. Har du betalat kommer ett kvitto via mejl
              så snart den är bekräftad.
            </p>
          )}
          {order.status === 'failed' && (
            <Link className="btn-primary order-cta" to="/bestall">Försök betala igen</Link>
          )}
          {late && !refunded && (
            <p className="notice" role="status">
              Betalningen kom in efter beställningens dag, så maten lagas inte. Kontakta restaurangen för att få
              pengarna tillbaka.
            </p>
          )}
          {refunded && (
            <p className="notice" role="status">
              {refundText(order, late)}
            </p>
          )}
          {kept && <p className="notice" role="status">{kept}</p>}
          <ul className="cart-list order-status-lines">
            {order.lines.map((line, i) => (
              <li key={`${line.menuItemId}-${i}`}>
                <span className="cart-item-name">
                  <span translate="no">{`${line.quantity} × ${line.name}`}</span>
                  {line.options?.length ? (
                    <span className="cart-item-options">{line.options.map((o) => o.choice).join(', ')}</span>
                  ) : null}
                </span>
                <span />
                <span className="cart-item-price">{kronor(line.total)}</span>
              </li>
            ))}
          </ul>
          {order.discount && (
            <div className="cart-discount">
              <span>{`Rabatt ${order.discount.percent} %`} (<span translate="no">{order.discount.code}</span>)</span>
              <span>-{kronor(order.discount.amount)}</span>
            </div>
          )}
          <div className="cart-total">
            <span>Totalt</span>
            <span>{kronor(order.totalAmount)}</span>
          </div>
          {!['pending_payment', 'failed'].includes(order.status) && <PaidParts order={order} />}
          {order.location?.phoneNumber && (
            <p className="cell-muted">Frågor? Ring <PhoneLink phone={order.location.phoneNumber} />.</p>
          )}
        </>
      )}
    </section>
  )
}
