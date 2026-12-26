import { apiGet, apiPost, ApiError } from '../../shared/api'
import { guestErrorPrelude, UNKNOWN_TEXT } from '../../shared/guestError'
import { clock } from '../../shared/clock'
import { openStatus } from '../../shared/locationApi'
import type { SiteLocation } from '../../shared/site'
import { formatOre } from '../../shared/money'
import { withAttribution } from '../../shared/visits'
import { CART_KEY_PREFIX, ORDER_TOKEN_PREFIX, ORDER_UNPAID_PREFIX } from '../../shared/storageRegistry'
import type { PaidWith } from '../../shared/payment/paidWith'
import type { PublicMenuItem } from '../meny/menuApi'

/**
 * Matbeställning (backend payment-intent / get-order, docs/ORDERS.md).
 *
 *   GET  /locations/{id}/ordering                öppet nu för avhämtning?
 *   POST /order                                  beställningen -> betalningen (Checkout
 *                                                Session som sajten visar själv, embedded)
 *   GET  /locations/{id}/order-status/{orderId}  gästens beställning (X-Order-Token)
 *
 * Priserna räknas alltid om av servern från menyn - sajten skickar bara
 * vilka rätter och hur många. Statustoken (gästens "nyckel" till sin
 * beställning) skickas som header, aldrig i URL:en.
 */

export const MAX_QUANTITY = 20
export const MAX_LINES = 30
export const NOTES_MAX = 300
/** Högsta belopp för en beställning (öre) - samma skrivfelsspärr som servern
 * (shared/orders.py MAX_ORDER_ORE). */
export const MAX_ORDER_ORE = 5_000_000

/** Nya beställningar är alltid avhämtning; 'table' finns bara på äldre
 * beställningar från QR-koden på bordet (borttagen 2026-11-17). */
export type OrderMode = 'pickup' | 'table'

export interface OrderingState {
  open: boolean
  /** full: så snart som möjligt har så många beställningar som köket tar; pickupTimes har de lediga tiderna. */
  reason?: 'disabled' | 'no_payments' | 'paused' | 'closed' | 'full'
  pickup?: boolean
  prepMinutes?: number
  closesAt?: string
  lastOrderAt?: string
  pausedUntil?: string
  /** Tider senare i dag gästen kan välja (UTC), även när det är stängt eller pausat just nu. Saknas från en äldre backend. */
  pickupTimes?: string[]
}

export interface OrderRequest {
  locationId: string
  mode: 'pickup'
  /** note ("ingen lök") och allergy ("jordnötsallergi") följer rätten till köksbongen. */
  items: { menuItemId: string; quantity: number; note?: string; allergy?: string; options?: OptionPick[] }[]
  name: string
  phone: string
  email: string
  notes?: string
  /** Vald hämtningstid senare i dag, en av pickupTimes. Utelämnad = så snart som möjligt. */
  pickupAt?: string
  /** SMS och mejl om beställningen (API:t har bara de två). */
  language: 'sv' | 'en'
  acceptTerms: true
  /** Välkomsterbjudandets kod (ABCD-EFGH). */
  discountCode?: string
  /** Presentkortets kod (bara med presentkort i planen). */
  giftCardCode?: string
  /** Gästen kryssade i "skicka mig erbjudanden" (äldre backend). */
  marketingOptIn?: boolean
  /** Frivilligt samtycke till erbjudanden (shared/MarketingConsent.tsx). */
  marketingConsent?: { channels: ('email' | 'sms')[]; textVersion: string }
  /** Betalningen visas på sajtens egen sida (Payment Element), inte hos Stripe. */
  embedded: true
  /** 32 hex: samma id och innehåll ger det redan sparade svaret (shared/requestId.ts). */
  requestId?: string
  /** Den obetalda beställningen gästen backade från: dess presentkort och rabattkod släpps. */
  replacesOrderId?: string
  replacesOrderToken?: string
}

export interface OrderCreated {
  orderId: string
  locationId: string
  /** Checkout Sessionens hemlighet för Payment Element (saknas när presentkortet täcker allt). */
  clientSecret?: string
  /** Restaurangens Stripe-konto (acct_...), saknas som ovan. */
  stripeAccount?: string
  /** Betalsätten Stripe erbjuder i sessionen ('card', 'swish', 'klarna'); saknas = okänt, texten nämner inget betalsätt. */
  methods?: string[]
  statusToken: string
  totalAmount: number
  /** Presentkortet som drogs: sista fyra tecknen och beloppet i öre. */
  giftCard?: { last4: string; debitedOre: number }
  /** Det som återstår att betala med kort (öre); 0 = inget kvar: presentkortet täckte allt, eller ett tidigare försök är redan betalt. */
  chargedAmount?: number
}

export interface GuestOrder {
  orderId: string
  locationId: string
  number?: number
  status: 'pending_payment' | 'confirmed' | 'preparing' | 'ready' | 'completed' | 'cancelled' | 'failed'
  paymentStatus?: 'processing' | 'paid' | 'failed' | 'partly_refunded' | 'refunded'
  mode: OrderMode
  tableLabel?: string
  lines: {
    menuItemId: string
    name: string
    unitPrice: number
    quantity: number
    total: number
    vatRate: number
    options?: { group: string; choice: string; price: number }[]
  }[]
  totalAmount: number
  /** Rabattkod (raderna är redan rabatterade). */
  discount?: { code: string; percent: number; amount: number }
  vat?: { rate: number; gross: number; net: number; vat: number }[]
  customerName?: string
  confirmedAt?: string
  /** Gästens valda hämtningstid; saknas = så snart som möjligt. */
  pickupAt?: string
  readyEstimate?: string
  readyAt?: string
  location?: { name?: string; address?: string; phoneNumber?: string | null }
  /** Hur gästen betalade (sätts när betalningen gått igenom). */
  paidWith?: PaidWith
  /** Delen som betalades med presentkort (öre). Äldre API skickar den inte. */
  giftCard?: { last4?: string; debitedOre?: number; refundedOre?: number }
  /** En återbetalning kom tillbaka till restaurangen (Swish nekade): restaurangen betalar tillbaka på annat sätt. */
  refundIssue?: boolean
  /** Med refundIssue: restaurangen säger att den har betalat. */
  refundHandled?: boolean
  /** Återbetalt samma väg som gästen betalade (öre), utan presentkortets del. Äldre API skickar den inte. */
  refundedOre?: number
  /** Obetald och betalningen är fortfarande öppen hos Stripe: gästen kan betala samma beställning här. */
  payment?: { clientSecret: string; stripeAccount: string; chargedAmount?: number }
  /** Betalningen kom in efter beställningens dag: maten lagas inte och restaurangen betalar tillbaka. */
  paidLate?: boolean
}

/**
 * Det läget betyder för gästen: tiderna som går att välja, tiden som gäller
 * ('' = så snart som möjligt) och om det alls går att beställa. En flik som
 * stått öppen över natten behåller klockslaget gästen valde.
 */
export function pickupState(ordering: OrderingState | null, wantedAt: string, timeZone?: string | null) {
  const open = Boolean(ordering?.open && ordering.pickup)
  const times = (ordering?.pickup && ordering.pickupTimes) || []
  const wanted = wantedAt && (times.includes(wantedAt) ? wantedAt
    : times.find((at) => clock(at, timeZone) === clock(wantedAt, timeZone)))
  const pickupAt = wanted || (open ? '' : times[0] ?? '')
  return { open, times, pickupAt, canOrder: open || Boolean(pickupAt) }
}

const path = (locationId: string) => `/locations/${encodeURIComponent(locationId)}`

export function getOrdering(locationId: string): Promise<OrderingState> {
  return apiGet<OrderingState>(`${path(locationId)}/ordering`)
}

/** Väntan före varje omförsök medan servern lägger samma beställning (Retry-After: 2, och varje försök räknas i spärren per gäst). */
const IN_PROGRESS_DELAYS_MS: readonly number[] = import.meta.env.MODE === 'test' ? [0, 0, 0] : [2_000, 4_000, 6_000]

/**
 * 503 order_in_progress: ett tidigare försök med samma requestId (svaret gick
 * förlorat) körs fortfarande. Samma anrop skickas då om några gånger; när det
 * första är klart svarar servern med den beställningen.
 */
export async function createOrder(request: OrderRequest): Promise<OrderCreated> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await apiPost<OrderCreated>('/order', withAttribution(request))
    } catch (err) {
      const running = err instanceof ApiError && err.message === 'order_in_progress'
      if (!running || attempt >= IN_PROGRESS_DELAYS_MS.length) throw err
      await new Promise((resolve) => setTimeout(resolve, IN_PROGRESS_DELAYS_MS[attempt]))
    }
  }
}

export function getOrder(locationId: string, orderId: string, token: string): Promise<GuestOrder> {
  return apiGet<GuestOrder>(`${path(locationId)}/order-status/${encodeURIComponent(orderId)}`, {
    'X-Order-Token': token,
  })
}

// --- status token: kvar i fliken mellan beställning och Stripes retur ---------

const tokenKey = (orderId: string) => `${ORDER_TOKEN_PREFIX}${orderId}`

export function rememberToken(orderId: string, token: string): void {
  try {
    sessionStorage.setItem(tokenKey(orderId), token)
  } catch {
    // Privat läge utan lagring: länken i sms/mejl fungerar ändå.
  }
}

export function recallToken(orderId: string): string | null {
  try {
    return sessionStorage.getItem(tokenKey(orderId))
  } catch {
    return null
  }
}

// --- den obetalda beställningen (per plats): nästa beställning ersätter den ----

export interface UnpaidOrder {
  requestId: string
  orderId: string
  statusToken: string
  /** Gästen har tryckt på Betala och kan vara hos Klarna eller banken. */
  left?: boolean
  /** Kvarten som beställningen räknas i hos servern, och tiden gästen valde (saknas = så snart som möjligt). */
  slotAt?: string
  pickupAt?: string
}

const SLOT_MS = 15 * 60_000
/** Kvarten då något beställt nu är klart (application shared/orders.py slot_of). */
const asapSlot = (now: number, prepMinutes = 20) =>
  new Date(Math.floor((now + prepMinutes * 60_000) / SLOT_MS) * SLOT_MS).toISOString().replace('.000Z', 'Z')

/** Platsen en ny beställning tar, sparad med den. */
export function placeOf(pickupAt: string, ordering: OrderingState | null, now = Date.now()): Pick<UnpaidOrder, 'slotAt' | 'pickupAt'> {
  return pickupAt ? { slotAt: pickupAt, pickupAt } : { slotAt: asapSlot(now, ordering?.prepMinutes) }
}

/**
 * Gästens egen obetalda beställning räknas i sin tid, men servern släpper den
 * när gästen skickar en ny: den tiden är aldrig full för gästen själv. Är den
 * ändå det säger servern nej när beställningen skickas.
 */
export function withOwnPlace(ordering: OrderingState, own: UnpaidOrder | null, now = Date.now()): OrderingState {
  if (!own?.slotAt || !ordering.pickup || ordering.reason === 'no_payments') return ordering
  const { slotAt, pickupAt } = own
  let mine = ordering
  if (ordering.reason === 'full' && asapSlot(now, ordering.prepMinutes) === slotAt) {
    mine = { ...ordering, open: true }
    delete mine.reason
  }
  const kitchen = Math.max(now, Date.parse(ordering.pausedUntil ?? '') || 0)
  const inTime = Date.parse(pickupAt ?? '') >= kitchen + (ordering.prepMinutes ?? 20) * 60_000
  if (pickupAt && inTime && ordering.pickupTimes && !ordering.pickupTimes.includes(pickupAt)) {
    mine = { ...mine, pickupTimes: [...ordering.pickupTimes, pickupAt].sort() }
  }
  return mine
}

const unpaidKey = (locationId: string) => `${ORDER_UNPAID_PREFIX}${locationId}`

export function saveUnpaid(locationId: string, order: UnpaidOrder | null): void {
  try {
    if (order) sessionStorage.setItem(unpaidKey(locationId), JSON.stringify(order))
    else sessionStorage.removeItem(unpaidKey(locationId))
  } catch {
    // Som ovan: utan lagring ersätts den bara tills sidan laddas om.
  }
}

export function loadUnpaid(locationId: string): UnpaidOrder | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(unpaidKey(locationId)) ?? 'null') as Partial<UnpaidOrder> | null
    return typeof raw?.requestId === 'string' && typeof raw.orderId === 'string' && typeof raw.statusToken === 'string'
      ? { requestId: raw.requestId, orderId: raw.orderId, statusToken: raw.statusToken, ...(raw.left ? { left: true } : {}),
        ...(typeof raw.slotAt === 'string' ? { slotAt: raw.slotAt } : {}), ...(typeof raw.pickupAt === 'string' ? { pickupAt: raw.pickupAt } : {}) }
      : null
  } catch {
    return null
  }
}

const LEFT_CHECK_MS = import.meta.env.MODE === 'test' ? 0 : 2_000

/**
 * Gästen gick till Klarna eller banken och tryckte på Tillbaka: är beställningen
 * obetald ('unpaid') eller har betalningen kommit fram ('paid')? Null = det går
 * inte att säga. En betalning som just godkänts kan stå som öppen några
 * sekunder, så "obetald" kräver två svar.
 */
export async function leftOrderState(locationId: string, order: UnpaidOrder): Promise<'unpaid' | 'paid' | null> {
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((done) => setTimeout(done, LEFT_CHECK_MS))
    const now = await getOrder(locationId, order.orderId, order.statusToken).catch(() => null)
    if (!now || now.status === 'cancelled') return null
    if (now.status === 'failed') return 'unpaid'
    if (now.status !== 'pending_payment') return 'paid'
    if (!now.payment) return null
  }
  return 'unpaid'
}

// --- varukorgen (per plats, finns kvar om gästen avbryter betalningen) ---------

/** Nyckeln är rättens id, eller lineKey(id, val) för en rätt med tillval. */
export type Cart = Record<string, number>

/** Ett val gästen gjort i en tillvalsgrupp. */
export interface OptionPick {
  group: string
  choice: string
}

/**
 * Varukorgens nyckel för en rad: samma rätt med olika tillval blir olika
 * rader ("Pizza, stor" och "Pizza, normal"). Utan tillval är det bara id:t
 * (servern tillåter aldrig # i ett menuItemId).
 */
export function lineKey(menuItemId: string, picks: OptionPick[] = []): string {
  if (!picks.length) return menuItemId
  const sorted = picks.slice().sort((a, b) => a.group.localeCompare(b.group) || a.choice.localeCompare(b.choice))
  return `${menuItemId}#${JSON.stringify(sorted.map((p) => [p.group, p.choice]))}`
}

export function parseLineKey(key: string): { menuItemId: string; picks: OptionPick[] } {
  const at = key.indexOf('#')
  if (at < 0) return { menuItemId: key, picks: [] }
  try {
    const raw = JSON.parse(key.slice(at + 1)) as unknown
    const picks = Array.isArray(raw)
      ? raw.filter((p): p is [string, string] => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string')
        .map(([group, choice]) => ({ group, choice }))
      : []
    return { menuItemId: key.slice(0, at), picks }
  } catch {
    return { menuItemId: key.slice(0, at), picks: [] }
  }
}

const cartKey = (locationId: string) => `${CART_KEY_PREFIX}${locationId}`

export function loadCart(locationId: string): Cart {
  try {
    const raw = JSON.parse(sessionStorage.getItem(cartKey(locationId)) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object') return {}
    const cart: Cart = {}
    for (const [id, qty] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof qty === 'number' && Number.isInteger(qty) && qty >= 1 && qty <= MAX_QUANTITY) cart[id] = qty
    }
    return cart
  } catch {
    return {}
  }
}

export function saveCart(locationId: string, cart: Cart): void {
  try {
    sessionStorage.setItem(cartKey(locationId), JSON.stringify(cart))
  } catch {
    // Som ovan.
  }
}

// --- hämtningstiden (per plats, som varukorgen) ---------------------------------

const pickupKey = (locationId: string) => `${cartKey(locationId)}:pickup`

/** Vald tid (UTC); '' = så snart som möjligt. */
export function loadPickup(locationId: string): string {
  try {
    return sessionStorage.getItem(pickupKey(locationId)) ?? ''
  } catch {
    return ''
  }
}

export function savePickup(locationId: string, pickupAt: string): void {
  try {
    if (pickupAt) sessionStorage.setItem(pickupKey(locationId), pickupAt)
    else sessionStorage.removeItem(pickupKey(locationId))
  } catch {
    // Som ovan.
  }
}

/** Serveras rätten då? '' = just nu, som servern svarade när menyn hämtades. */
export function servedAt(dish: PublicMenuItem, at: string, timeZone?: string | null): boolean {
  if (!at || !dish.availability) return dish.availableNow !== false
  return openStatus(dish.availability, [], timeZone || undefined, new Date(at)).open
}

/** Önskemål och allergi per rätt i varukorgen (gäller alla av den rätten). */
export type LineNote = { note?: string; allergy?: string }
export type LineNotes = Record<string, LineNote>
export const LINE_TEXT_MAX = 140

const notesKey = (locationId: string) => `${cartKey(locationId)}:notes`

export function loadLineNotes(locationId: string): LineNotes {
  try {
    const raw = JSON.parse(sessionStorage.getItem(notesKey(locationId)) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object') return {}
    const out: LineNotes = {}
    for (const [id, v] of Object.entries(raw as Record<string, LineNote>)) {
      if (v && typeof v === 'object') out[id] = { note: String(v.note ?? ''), allergy: String(v.allergy ?? '') }
    }
    return out
  } catch {
    return {}
  }
}

export function saveLineNotes(locationId: string, notes: LineNotes): void {
  try {
    sessionStorage.setItem(notesKey(locationId), JSON.stringify(notes))
  } catch {
    // Som ovan.
  }
}

/** Det som skickas: trimmat, tomt utelämnat. */
export function lineExtras(n: LineNote | undefined): LineNote {
  const note = n?.note?.trim().slice(0, LINE_TEXT_MAX)
  const allergy = n?.allergy?.trim().slice(0, LINE_TEXT_MAX)
  return { ...(note ? { note } : {}), ...(allergy ? { allergy } : {}) }
}

export function clearCart(locationId: string): void {
  saveUnpaid(locationId, null)
  savePickup(locationId, '')
  try {
    sessionStorage.removeItem(notesKey(locationId))
  } catch {
    // Som ovan.
  }
  try {
    sessionStorage.removeItem(cartKey(locationId))
  } catch {
    // Som ovan.
  }
}

/** Antal av en rätt efter +/-: alltid 0-20 (0 = bort ur varukorgen). */
export function stepQuantity(current: number, delta: number): number {
  return Math.min(MAX_QUANTITY, Math.max(0, current + delta))
}

// --- gamla QR-koder på borden -------------------------------------------------

/** En gammal QR-kod från ett bord (/bestall?bord=<kod>): leder till KassanPage. */
export function isTableQrLink(search: string): boolean {
  return new URLSearchParams(search).has('bord')
}

// --- text ------------------------------------------------------------------------

/** 28550 (öre) -> "285,50 kr". */
/** Dagens datum i Sverige (YYYY-MM-DD), det datum servern sätter moms efter. */
export function stockholmDate(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)
}

/**
 * Momssatsen för en rad, samma regel som servern (shared/orders.py):
 * alkohol 25 %, vid bordet 12 % (äldre beställningar), avhämtning 6 % under
 * den tillfälliga matmomsen 2026-04-01 till 2027-12-31 och annars 12 %.
 */
export function vatRate(alcohol: boolean, mode: OrderMode, today = stockholmDate()): number {
  if (alcohol) return 25
  if (mode === 'table') return 12
  return today >= '2026-04-01' && today <= '2027-12-31' ? 6 : 12
}

/** Momsen per sats i öre; priserna är inklusive moms (moms = brutto * sats / (100 + sats)). */
export function vatBreakdown(lines: { rate: number; total: number }[]): { rate: number; vat: number }[] {
  const byRate = new Map<number, number>()
  for (const l of lines) byRate.set(l.rate, (byRate.get(l.rate) ?? 0) + l.total)
  return [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, gross]) => ({ rate, vat: Math.round((gross * rate) / (100 + rate)) }))
}

export const kronor = formatOre
export { clock }

export function closedMessage(state: OrderingState, phone: string): string {
  switch (state.reason) {
    case 'paused':
      return `Köket har fullt upp just nu - beställ igen efter ${clock(state.pausedUntil)}.`
    case 'closed':
      return 'Vi tar inte emot beställningar just nu (utanför öppettiderna).'
    case 'full':
      return 'Alla tider är fulla idag.'
    default:
      return `Det går inte att beställa online just nu.${phone ? ` Ring oss på ${phone}.` : ''}`
  }
}

const WEEKDAYS: Record<string, string> = {
  mån: 'måndag', tis: 'tisdag', ons: 'onsdag', tor: 'torsdag', fre: 'fredag', lör: 'lördag', sön: 'söndag',
}

/** Morgondagens veckodag på platsen, räknad på datumet (ett dygn är 23 eller 25 timmar när klockan ställs om). */
function tomorrow(now: Date, timeZone: string): string {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now)
  return new Intl.DateTimeFormat('sv-SE', { weekday: 'long', timeZone: 'UTC' })
    .format(new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000))
}

/**
 * Stängt för dagen eller inte öppnat än, sagt efter platsens öppettider:
 * "Beställningen öppnar 12:00" (med veckodag om det inte är i dag), eller
 * "Sista beställning har passerat" medan restaurangen fortfarande är öppen.
 * Null utan öppettider.
 */
export function openingText(location: SiteLocation, now = new Date()): string | null {
  const timeZone = location.timezone || 'Europe/Stockholm'
  const status = openStatus(location.businessHours ?? {}, location.specialDays ?? [], timeZone, now)
  if (status.open) return 'Sista beställning har passerat'
  const match = /^Öppnar (?:(.+) )?(\d{2}:\d{2})$/.exec(status.text)
  if (!match) return null
  const [, when, time] = match
  const day = when === 'i morgon' ? tomorrow(now, timeZone) : when && (WEEKDAYS[when] ?? when)
  return `Beställningen öppnar ${day ? `${day} ` : ''}${time}`
}

/**
 * Två rader som blir en: båda textererna följer med. Null när de inte ryms
 * tillsammans: hellre två rader än en avklippt allergi.
 */
export function mergeLineNotes(a: LineNote | undefined, b: LineNote | undefined): LineNote | null {
  const join = (x = '', y = '') => [...new Set([x.trim(), y.trim()].filter(Boolean))].join(', ')
  const merged = { note: join(a?.note, b?.note), allergy: join(a?.allergy, b?.allergy) }
  return merged.note.length > LINE_TEXT_MAX || merged.allergy.length > LINE_TEXT_MAX ? null : merged
}

/** När menyn hämtats om och rätten faktiskt plockats ur varukorgen. */
export const MENU_ITEM_REMOVED =
  'En rätt i varukorgen finns inte längre på menyn och har tagits bort. Kontrollera beställningen och försök igen.'

const ORDER_ERRORS: Record<string, string> = {
  changed_retry: 'Något ändrades sedan förra försöket. Tryck på knappen igen för att skicka beställningen på nytt.',
  order_in_progress:
    'Din beställning behandlas fortfarande. Vänta några sekunder och tryck på knappen igen. Den skickas inte dubbelt.',
  previous_order_paid:
    'Din förra beställning är redan betald och har gått till köket, så den här skickades inte. Se den förra innan du beställer igen.',
  ordering_closed: 'Vi har precis slutat ta emot beställningar för idag.',
  pickup_time_unavailable: 'Den tiden går inte att välja längre. Välj en ny tid och försök igen.',
  ordering_paused: 'Köket har pausat beställningar en stund. Försök igen om en liten stund.',
  ordering_disabled: 'Det går inte att beställa online just nu.',
  ordering_no_payments: 'Betalningen är inte tillgänglig just nu.',
  ordering_no_site: 'Det går inte att beställa online just nu.',
  ordering_pickup_off: 'Avhämtning går inte att beställa just nu.',
  table_ordering_off: 'Beställ och betala i kassan i restaurangen.',
  menu_item_unavailable: 'En rätt i varukorgen finns inte längre på menyn. Ta bort den och försök igen.',
  alcohol_not_for_pickup: 'Drycker med alkohol går inte att beställa för avhämtning. Ta bort dem och försök igen.',
  option_invalid: 'Ett tillval i varukorgen finns inte längre. Ta bort rätten och lägg till den igen.',
  option_required: 'Välj de tillval som krävs, till exempel storlek, och försök igen.',
  payment_unavailable: 'Betalningen är inte tillgänglig just nu. Försök igen om en stund.',
  verification_unavailable: 'Säkerhetskontrollen svarar inte just nu. Försök igen om en stund.',
  too_many_requests: 'För många försök. Vänta en stund och försök igen.',
  'order total is too large': 'Beställningen är för stor för att betalas online (högst 50 000 kr). Kontakta restaurangen.',
  'order total must be more than 0 kr': 'Varukorgen är tom. Lägg till en rätt först.',
  'items must be a non-empty list': 'Varukorgen är tom. Lägg till en rätt först.',
  'acceptTerms must be true': 'Godkänn villkoren för att betala.',
  discount_invalid: 'Rabattkoden känns inte igen. Kontrollera den i mejlet.',
  discount_expired: 'Rabattkoden har gått ut.',
  discount_used: 'Rabattkoden är redan använd.',
  discount_min_order: 'Beställningen är under minsta beloppet för rabattkoden.',
  discount_other_email: 'Rabattkoden gäller bara med e-postadressen den skickades till.',
  gift_card_not_found: 'Presentkortskoden känns inte igen. Kontrollera koden.',
  card_expired: 'Presentkortet har gått ut. Ta bort koden och betala med kort.',
  card_void: 'Presentkortet är spärrat. Ta bort koden och betala med kort, eller kontakta restaurangen.',
  insufficient_balance:
    'Presentkortet har inget saldo kvar (det kan vara reserverat för en obetald beställning i upp till 30 minuter). Ta bort koden och betala med kort.',
  gift_card_min_order:
    'Presentkortet kan inte användas för det här beloppet: det som blir kvar att betala måste vara minst 3 kr. Lägg till något mer eller ta bort koden.',
  gift_card_refused: 'Presentkortet kan inte användas. Kontrollera koden eller ta bort den och betala med kort.',
  gift_cards_off: 'Presentkort kan inte användas här just nu. Ta bort koden och betala med kort.',
  'giftCardCode must be text': 'Presentkortskoden känns inte igen. Kontrollera koden.',
  gift_card_unavailable:
    'Presentkort går inte att använda just nu (Booqys fel). Försök igen om en stund, eller ta bort koden och betala med kort.',
}

const GIFT_CARD_ERRORS = new Set([
  'gift_card_not_found', 'card_expired', 'card_void', 'insufficient_balance', 'gift_card_min_order',
  'gift_card_refused', 'gift_cards_off', 'giftCardCode must be text', 'gift_card_unavailable',
])

/** Felet gäller presentkortskoden (fältet ska markeras). */
export function isGiftCardError(err: unknown): boolean {
  return err instanceof ApiError && GIFT_CARD_ERRORS.has(err.message)
}

/** Ett fel från servern med eget svar (t.ex. pausat); null = hämtningen misslyckades. */
export function knownOrderError(err: unknown): string | null {
  return err instanceof ApiError && ORDER_ERRORS[err.message] ? ORDER_ERRORS[err.message] : null
}

export function orderErrorMessage(err: unknown): string {
  const prelude = guestErrorPrelude(err)
  if (prelude) return prelude
  if (!(err instanceof ApiError)) return UNKNOWN_TEXT
  if (ORDER_ERRORS[err.message]) return ORDER_ERRORS[err.message]
  if (/^phone/.test(err.message)) return 'Fyll i ett giltigt mobilnummer, t.ex. 070-123 45 67.'
  if (/^email/.test(err.message)) return 'Fyll i en giltig e-postadress.'
  if (/^name/.test(err.message)) return 'Fyll i ditt namn.'
  if (/^quantity|^items may have/.test(err.message)) return `Högst ${MAX_QUANTITY} av varje rätt och ${MAX_LINES} olika rätter per beställning.`
  if (err.status === 404) return 'Beställningen hittades inte. Kontrollera länken.'
  if (err.status === 429) return ORDER_ERRORS.too_many_requests
  return 'Beställningen kunde inte skickas just nu. Försök igen om en stund.'
}
