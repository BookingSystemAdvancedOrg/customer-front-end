import { apiGet, apiPost, ApiError } from '../../shared/api'
import { botCheckMessage } from '../../shared/botCheckMessage'
import { prefetchTexts } from '../../shared/lang/loads'
import { withAttribution } from '../../shared/visits'
import { CATERING_RETURN_PREFIX, CATERING_TOKEN_PREFIX } from '../../shared/storageRegistry'
import type { PaidWith } from '../../shared/payment/paidWith'

/**
 * Catering för gäster (backend: catering-settings, catering-discount-tiers,
 * catering-requests, catering-customer - infrastructure docs/CATERING-FLOW.md).
 *
 *   1. Kalkylen: gästen anger antal gäster, väljer paket och rätter (och kan
 *      fördela mängden i procent), Leverans (datum och tid), avhämtning eller
 *      leverans. Priset kommer alltid från servern (POST .../catering/quote)
 *      och bara som tre summor: pris exkl. moms, moms och totalt. Gästen ser
 *      aldrig ett pris per rätt (servern skickar inga).
 *   2. Restaurangen skickar en offert (eller tackar nej). Gästen får länken
 *      /catering/<plats>/<id>#t=<token> i mejl och sms.
 *   3. Gästen signerar först (BankID eller ett enkelt godkännande), sedan signerar
 *      restaurangen; då är avtalet bindande (status customer_signed däremellan).
 *      Äldre offerter (utan signOrder) signerades av restaurangen först.
 *   4. Privatperson betalar direkt (Stripe), företag får en faktura med
 *      "Fakturan ska vara betald senast" (invoiceDueDate).
 *
 * Länkens token skickas som header (X-Order-Token), aldrig i URL:en.
 */

export interface CateringSettings {
  enabled: boolean
  minPortions: number
  maxPortions: number
  advanceDays: number
  pickup: boolean
  delivery: boolean
  deliveryArea: string
  maxDistanceKm: number
  priceWithinLimit: number
  priceBeyondLimit: number
  allowOutsideArea: boolean
  /** Kronor inkl. moms per bleck när utrustningen lämnas tillbaka ej rengjord (saknas hos äldre API). */
  cleaningFeePerTray?: number
  /** Äldre API: en fast avgift i kronor (ersatt av cleaningFeePerTray). */
  cleaningFee?: number
  terms: string
  offerValidDays: number
  paymentTermsDays: number
  /** Saknas hos äldre API. */
  minGuests?: number
  allowSimpleAcceptance?: boolean
}

export interface CateringDish {
  dishId: string
  name: string
  description?: string
  allergens?: string[]
  dietary?: string[]
  /** Rättens foto (menybildernas nyckel, menu-images/...); saknas utan foto och hos äldre API. */
  imageKey?: string | null
  /** Fotots fokuspunkt, x och y 0-100 (menuImagePosition). */
  imageFocus?: { x: number; y: number } | null
}

export interface CateringPackage {
  packageId: string
  name: string
  description?: string
  dishIds: string[]
  minGuests?: number
}

export interface CateringMenu {
  dishes: CateringDish[]
  packages: CateringPackage[]
}

/** En rätt: antal portioner, eller (med split) en andel i procent. */
export type Share = { quantity: number; percent?: never } | { percent: number; quantity?: never }

export interface QuoteInput {
  guests: number
  /** "Fördela mängden": rätterna får procent (heltal, 100 tillsammans) i stället för antal. */
  split?: boolean
  packages?: { packageId: string; quantity: number }[]
  dishes?: ({ dishId: string } & Share)[]
  /** Rätter från den vanliga menyn, tills restaurangen har en egen cateringmeny. */
  items?: ({ menuItemId: string } & Share)[]
  fulfilment: 'pickup' | 'delivery'
  deliveryAddress?: { street: string; postalCode: string; city: string }
  equipmentReturn?: EquipmentReturn
  deliveryDate?: string
}

export interface Quote extends Totals {
  lines: Line[]
  guests: number
  portions: number
  split?: boolean
  tierName: string | null
  vatRate: number
  equipmentReturn?: EquipmentReturn
  serviceIncluded: boolean
  distanceKm: number | null
  /** Adressen gick inte att hitta: restaurangen sätter leveranspriset i offerten. */
  deliveryFeeManual: boolean
  earliestDate: string
}

export interface Tier {
  tierId: string
  name: string
  fromPortions: number
  toPortions: number | null
  discountPercent: number
  active: boolean
}

/** En rad som gästen ser: namn och antal, aldrig ett pris (D4). */
export interface Line {
  menuItemId?: string
  dishId?: string
  packageId?: string
  kind?: 'package' | 'dish' | 'menu' | 'custom'
  name: string
  /** Portioner (rätter) eller gäster (paket). */
  quantity: number
  /** Gästens andel i procent, när mängden är fördelad. */
  percent?: number
}

/** Summorna gästen ser: avgifterna var för sig och tre summor. */
export interface Totals {
  discountPercent: number
  deliveryFee: number
  /** Öre; saknas på offerter från innan valet fanns. */
  cleaningFee?: number
  /** Antal bleck och pris per bleck (öre); saknas på äldre offerter med en fast avgift. */
  cleaningTrays?: number
  cleaningFeePerTray?: number
  /** Pris exkl. moms (öre); äldre API: räkna total - vat. */
  totalExVat?: number
  total: number
  vat: number
  /** Saknas på offerter från innan momsen per rad. */
  vatRate?: number
}

/** En offertversion som gästen ser den. */
export interface GuestOffer extends Totals {
  version: number
  lines: Line[]
  equipmentReturn?: EquipmentReturn
  /** Sista dag att signera (YYYY-MM-DD). */
  validUntil: string
  /** Företag: Fakturan ska vara betald senast. */
  invoiceDueDate?: string
  /** Leverans som offerten gäller (restaurangen kan ha ändrat den). */
  deliveryDate?: string
  deliveryTime?: string
  message?: string
  terms?: string
  documentHash?: string
  sentAt?: string
}

/** Hur fat och utrustning kommer tillbaka till restaurangen. */
export type EquipmentReturn = 'cleaned' | 'not_cleaned'

export type Status =
  | 'requested'
  | 'offer_sent'
  /** Gästen har signerat, restaurangen inte än. */
  | 'customer_signed'
  | 'change_requested'
  | 'signed'
  | 'confirmed'
  | 'delivered'
  | 'closed'
  | 'declined'
  | 'rejected'
  | 'expired'
  | 'cancelled'

export interface GuestRequest {
  requestId: string
  locationId: string
  status: Status
  customerType: 'private' | 'company'
  customerName: string
  companyName?: string
  deliveryDate: string
  deliveryTime: string
  fulfilment: 'pickup' | 'delivery'
  deliveryAddress?: { street: string; postalCode: string; city: string }
  request: { lines: Line[]; portions: number; guests?: number; split?: boolean; tierName?: string | null } & Totals
  offer?: GuestOffer
  equipmentReturn?: EquipmentReturn
  validUntil?: string
  signedAt?: string
  signedBy?: string
  paid?: boolean
  /** Hur en privatperson betalade (sätts när betalningen gått igenom). */
  paidWith?: PaidWith
  invoiceNumber?: string
  invoiceUrl?: string
  declineReason?: string
  cancelReason?: string
  changeMessage?: string
  paymentTermsDays?: number
  location?: { name?: string; address?: string; phoneNumber?: string; email?: string }
  /** Äldre ordning: restaurangen har signerat; först då kan gästen signera. */
  restaurantSignedAt?: string
  /** 'customer_first': gästen signerar först. Saknas = äldre ordning (restaurangen först). */
  signOrder?: 'customer_first'
  /** Gästen har signerat (avtalet blir bindande när restaurangen också har gjort det). */
  customerSigned?: boolean
  customerSignedAt?: string
  /** Företag: Fakturan ska vara betald senast. */
  invoiceDueDate?: string
  /** Privatperson: sista dag att betala, när båda har signerat. */
  payBy?: string
  canSign: boolean
  /** Godkänna utan BankID (om restaurangen tillåter det). */
  canAccept?: boolean
  /**
   * En BankID-order som gästen startade för under 3 minuter sedan är fortfarande
   * öppen (kanske signerad i appen utan att någon sida frågat): sidan frågar
   * sign/status när den laddas och när den blir synlig igen.
   */
  signingOpen?: boolean
  canPay: boolean
  signedMethod?: 'bankid' | 'simulator' | 'simple_acceptance' | 'provider'
  /** Dokument som går att ladda ner: offerten och den signerade kopian. */
  documents?: ('offer' | 'signed')[]
}

export interface RequestInput extends QuoteInput {
  customerType: 'private' | 'company'
  name: string
  email: string
  phone: string
  companyName?: string
  orgNumber?: string
  invoiceReference?: string
  /** Företag: vem som signerar och att hen får göra det. */
  signatoryName?: string
  signatoryRole?: string
  signatoryAuthority?: true
  deliveryDate: string
  deliveryTime: string
  equipmentReturn: EquipmentReturn
  notes?: string
  acceptTerms: true
  language: 'sv'
  /** Gästen kryssade i "skicka mig erbjudanden" (äldre backend). */
  marketingOptIn?: boolean
  /** Frivilligt samtycke till erbjudanden (shared/MarketingConsent.tsx). */
  marketingConsent?: { channels: ('email' | 'sms')[]; textVersion: string }
}

/**
 * Start och status. Start svarar 'complete' (med request) när gästens förra
 * BankID-order redan var signerad i appen: den registreras då i stället för
 * att en ny order startas.
 */
export interface SignState {
  status: 'pending' | 'failed' | 'complete' | 'none'
  /** Start: BankID här på sidan, eller signeringstjänstens egen sida. */
  kind?: 'bankid' | 'redirect'
  url?: string
  hintCode?: string
  qrData?: string
  autoStartToken?: string
  request?: GuestRequest
}

export interface AcceptInput {
  /** Versionen gästen ser (409 offer_changed om en nyare finns). */
  offerVersion?: number
  name: string
  role?: string
  confirmAuthority?: true
  acceptTerms: true
}

const loc = (locationId: string) => `/locations/${encodeURIComponent(locationId)}/catering`
const cust = (locationId: string, requestId: string) =>
  `${loc(locationId)}/requests/${encodeURIComponent(requestId)}/customer`
const auth = (token: string) => ({ 'X-Order-Token': token })

export function getSettings(locationId: string): Promise<CateringSettings> {
  return apiGet(`${loc(locationId)}/settings`)
}

/** Restaurangens egen cateringmeny (paket och rätter); tom innan den är upplagd. */
export async function getCateringMenu(locationId: string): Promise<CateringMenu> {
  const menu = await apiGet<CateringMenu>(`${loc(locationId)}/menu`)
  // På ett annat språk än svenska: översätt innan menyn ritas (inget textbyte efteråt).
  await prefetchTexts([
    ...(menu?.dishes ?? []).map((d) => d.description),
    ...(menu?.packages ?? []).map((p) => p.description),
  ])
  return menu
}

/** Priset för valet, räknat av servern (den enda källan till priser). */
export function getQuote(locationId: string, input: QuoteInput): Promise<Quote> {
  return apiPost(`${loc(locationId)}/quote`, input)
}

export async function getTiers(locationId: string): Promise<Tier[]> {
  return (await apiGet<{ tiers: Tier[] }>(`${loc(locationId)}/discount-tiers`)).tiers.filter((t) => t.active)
}

export function createRequest(
  locationId: string,
  input: RequestInput,
): Promise<{ requestId: string; locationId: string; token: string }> {
  return apiPost(`${loc(locationId)}/requests`, withAttribution(input))
}

export function getRequest(locationId: string, requestId: string, token: string): Promise<GuestRequest> {
  return apiGet(cust(locationId, requestId), auth(token))
}

/**
 * Ett äldre API avvisar fältet offerVersion med 400 "unsupported fields": då
 * skickas samma anrop en gång till utan det (servern som känner fältet svarar
 * 409 offer_changed, en äldre kan inte).
 */
function rejectsOfferVersion(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400 && /unsupported fields/i.test(err.message) && /offerVersion/.test(err.message)
}

async function withoutOfferVersionOnOldApi<T>(call: (withVersion: boolean) => Promise<T>): Promise<T> {
  try {
    return await call(true)
  } catch (err) {
    if (!rejectsOfferVersion(err)) throw err
    return call(false)
  }
}

/** `offerVersion` = versionen gästen ser; servern svarar 409 offer_changed om en nyare finns. */
export function startSigning(locationId: string, requestId: string, token: string, offerVersion?: number): Promise<SignState> {
  return withoutOfferVersionOnOldApi((withVersion) =>
    apiPost(`${cust(locationId, requestId)}/sign`, withVersion && offerVersion !== undefined ? { offerVersion } : undefined, auth(token)))
}

/** 409 signing_in_progress: en annan flik startade en BankID-order samtidigt; fortsätt fråga om status. */
export function isSigningInProgress(err: unknown): boolean {
  return err instanceof ApiError && err.message === 'signing_in_progress'
}

/**
 * Ett statusfel som är värt att fråga om igen: nätet (inget svar, timeout),
 * 5xx och 429. Övriga 4xx är svar på frågan och avslutar signeringen.
 */
export function isRetryablePollError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true
  return err.status >= 500 || err.status === 429
}

/** 409 offer_changed: restaurangen har skickat en ny version sedan gästen öppnade sidan. */
export function isOfferChanged(err: unknown): boolean {
  return err instanceof ApiError && (err.message === 'offer_changed' || err.body?.code === 'offer_changed' || err.body?.error === 'offer_changed')
}

/**
 * Signeringens status. qrOnly: bara en ny QR-kod, utan att fråga BankID (collect)
 * - BankID vill ha collect var 2:a sekund medan QR-koden byts varje sekund.
 * Ett äldre API ignorerar flaggan och svarar som vanligt.
 */
export function signingStatus(locationId: string, requestId: string, token: string, qrOnly = false): Promise<SignState> {
  return apiPost(`${cust(locationId, requestId)}/sign/status${qrOnly ? '?qr=1' : ''}`, undefined, auth(token))
}

export function acceptOffer(locationId: string, requestId: string, token: string, input: AcceptInput): Promise<GuestRequest> {
  return withoutOfferVersionOnOldApi((withVersion) => {
    if (withVersion) return apiPost(`${cust(locationId, requestId)}/accept`, input, auth(token))
    const { offerVersion: _dropped, ...rest } = input
    return apiPost(`${cust(locationId, requestId)}/accept`, rest, auth(token))
  })
}

/** En nedladdningslänk (5 minuter) till offerten eller den signerade kopian. */
export function documentLink(locationId: string, requestId: string, token: string, docId: 'offer' | 'signed'):
  Promise<{ url: string }> {
  return apiGet(`${cust(locationId, requestId)}/documents/${docId}`, auth(token))
}

/** Betalningen på sajtens egen sida: Checkout Sessionens hemlighet för Payment Element. */
export interface CateringPayment {
  clientSecret: string
  stripeAccount: string
}

export function startCheckout(locationId: string, requestId: string, token: string): Promise<CateringPayment> {
  return apiPost(`${cust(locationId, requestId)}/checkout`, { embedded: true }, auth(token))
}

export function requestChange(locationId: string, requestId: string, token: string, message: string): Promise<GuestRequest> {
  return apiPost(`${cust(locationId, requestId)}/change`, { message }, auth(token))
}

export function rejectOffer(locationId: string, requestId: string, token: string, reason: string): Promise<GuestRequest> {
  return apiPost(`${cust(locationId, requestId)}/reject`, reason ? { reason } : {}, auth(token))
}

// --- token i fliken -------------------------------------------------------------------

const tokenKey = (requestId: string) => `${CATERING_TOKEN_PREFIX}${requestId}`

export function rememberToken(requestId: string, token: string): void {
  try {
    sessionStorage.setItem(tokenKey(requestId), token)
  } catch {
    // Privat läge: länken i mejlet fungerar ändå.
  }
}

/**
 * iOS: BankID-appen skickar gästen tillbaka till offertsidan, ibland i en ny
 * flik (tom sessionStorage). Token skickas aldrig i en adress, så sidan
 * sparar en kort kopia här när gästen öppnar appen; den tas bort när sidan
 * läser den, när signeringen är klar eller efter RETURN_TOKEN_MS.
 */
export const RETURN_TOKEN_MS = 5 * 60_000
const returnKey = (requestId: string) => `${CATERING_RETURN_PREFIX}${requestId}`

export function rememberReturnToken(requestId: string, token: string): void {
  try {
    localStorage.setItem(returnKey(requestId), JSON.stringify({ token, expires: Date.now() + RETURN_TOKEN_MS }))
  } catch {
    // Privat läge: då gäller länken i mejlet.
  }
}

export function forgetReturnToken(requestId: string): void {
  try {
    localStorage.removeItem(returnKey(requestId))
  } catch {
    // se ovan
  }
}

/** Läser och tar bort kopian; en gammal kopia gäller inte. */
function takeReturnToken(requestId: string): string {
  try {
    const raw = localStorage.getItem(returnKey(requestId))
    if (raw === null) return ''
    localStorage.removeItem(returnKey(requestId))
    const saved = JSON.parse(raw) as { token?: unknown; expires?: unknown } | null
    return typeof saved?.token === 'string' && typeof saved.expires === 'number' && saved.expires > Date.now()
      ? saved.token
      : ''
  } catch {
    return ''
  }
}

/** `returning`: tillbaka från BankID-appen (?signering=klar); då gäller också kopian ovan. */
export function tokenFor(requestId: string, hash: string, returning = false): string {
  const fromReturn = returning ? takeReturnToken(requestId) : ''
  const fromHash = new URLSearchParams(hash.replace(/^#/, '')).get('t')
  if (fromHash) {
    rememberToken(requestId, fromHash)
    return fromHash
  }
  try {
    const saved = sessionStorage.getItem(tokenKey(requestId))
    if (saved) return saved
  } catch {
    // se nedan
  }
  if (fromReturn) rememberToken(requestId, fromReturn)
  return fromReturn
}

// --- rabatt-tips (bara text; priset räknas alltid av servern) --------------------------

/** Nästa rabattnivå för fler gäster (nivåernas from/till är antal gäster). */
export function nextTier(tiers: Tier[], guests: number): Tier | null {
  return [...tiers].filter((t) => t.active && t.fromPortions > guests)
    .sort((a, b) => a.fromPortions - b.fromPortions)[0] ?? null
}

/** Allergener (EU 1169/2011) och kost, koder från servern. */
export const ALLERGEN_LABEL: Record<string, string> = {
  gluten: 'gluten', crustaceans: 'kräftdjur', eggs: 'ägg', fish: 'fisk', peanuts: 'jordnötter', soy: 'soja',
  milk: 'mjölk', nuts: 'nötter', celery: 'selleri', mustard: 'senap', sesame: 'sesam', sulphites: 'sulfiter',
  lupin: 'lupin', molluscs: 'blötdjur',
}
export const DIETARY_LABEL: Record<string, string> = {
  vegetarian: 'Vegetarisk', vegan: 'Vegansk', gluten_free: 'Glutenfri', lactose_free: 'Laktosfri',
}

/** Antal portioner per rätt från procent av gästerna (största rest, som servern). */
export function splitPortions(guests: number, percents: number[]): number[] {
  const g = Math.max(0, Math.floor(guests))
  const exact = percents.map((p) => g * p)
  const out = exact.map((e) => Math.floor(e / 100))
  let left = g - out.reduce((a, b) => a + b, 0)
  const order = percents.map((_, i) => i).sort((a, b) => (exact[b] % 100) - (exact[a] % 100) || a - b)
  for (const i of order) {
    if (left <= 0) break
    out[i] += 1
    left -= 1
  }
  // Varje rätt minst en portion: ta från den största.
  for (let i = 0; i < out.length; i++) {
    if (out[i] > 0) continue
    const big = out.indexOf(Math.max(...out))
    if (out[big] > 1) out[big] -= 1
    out[i] = 1
  }
  return out
}

/** Pris exkl. moms (öre), även från äldre API utan fältet. */
export function exVat(t: Pick<Totals, 'total' | 'vat' | 'totalExVat'>): number {
  return t.totalExVat ?? Number(t.total ?? 0) - Number(t.vat ?? 0)
}

/** "fre 20 dec" (utan årtal) eller "20 dec 2026" (med). */
export function dayText(iso: string | undefined, withYear = false): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  const opts: Intl.DateTimeFormatOptions = withYear
    ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Stockholm' }
    : { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Stockholm' }
  return d.toLocaleDateString('sv-SE', opts).replace(/\./g, '')
}

/** Leverans: "fre 20 dec kl 12:00". */
export function deliveryText(date: string | undefined, time: string | undefined): string {
  const day = dayText(date)
  return time ? `${day} kl ${time}` : day
}

/** "20 portioner", "40 gäster" (paket räknas per gäst). */
export function amountText(line: Pick<Line, 'kind' | 'packageId' | 'quantity'>): string {
  const pkg = line.kind === 'package' || (!line.kind && line.packageId)
  const n = Number(line.quantity) || 0
  if (pkg) return `${n} ${n === 1 ? 'gäst' : 'gäster'}`
  return `${n} ${n === 1 ? 'portion' : 'portioner'}`
}

/** Rengöringsavgiftens rad: antal bleck x pris per bleck, eller (äldre offert) bara avgiften. */
export function cleaningLabel(t: Totals, estimate = false): string {
  if (t.cleaningTrays == null) return 'Rengöringsavgift'
  return `Rengöringsavgift om utrustningen lämnas tillbaka orengjord: ${estimate ? 'cirka ' : ''}`
    + `${t.cleaningTrays} bleck x ${kronor(t.cleaningFeePerTray)}`
}

export function kronor(ore: number | undefined | null): string {
  const value = Number(ore ?? 0) / 100
  const digits = value % 1 ? 2 : 0
  return `${new Intl.NumberFormat('sv-SE', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)} kr`
}

/** Tidigaste datum som går att beställa (YYYY-MM-DD, svensk tid). */
export function firstDate(advanceDays: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)
  const d = new Date(`${today}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + advanceDays)
  return d.toISOString().slice(0, 10)
}

// --- BankID-texter (BankID:s rekommenderade användarmeddelanden, RFA) -------------------

/** BankID:s rekommenderade texter (developers.bankid.com, "Recommended user messages"). */
export const BANKID_RFA = {
  1: 'Starta BankID-appen.',
  3: 'Åtgärden avbröts. Försök igen.',
  6: 'Åtgärden avbröts.',
  8: 'BankID-appen svarar inte. Kontrollera att den är startad och att du har internetanslutning. Försök sedan igen.',
  9: 'Skriv in din säkerhetskod i BankID-appen och välj Identifiera eller Skriv under.',
  13: 'Försöker starta BankID-appen.',
  '15A': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här datorn. Om du har ett BankID på kort, sätt in kortet i kortläsaren.',
  '15B': 'Söker efter BankID. Säkerställ att du har ett giltigt BankID på den här enheten.',
  16: 'Ditt BankID är för gammalt eller spärrat. Använd ett annat BankID eller skaffa ett nytt hos din bank.',
  '17A': 'Du verkar inte ha BankID-appen/programmet. Installera den och skaffa ett BankID hos din bank.',
  '17B': 'Misslyckades att läsa av QR-koden. Starta BankID-appen och läs av QR-koden.',
  20: 'Vill du använda BankID på den här enheten eller på en annan enhet?',
  21: 'En identifiering eller underskrift pågår.',
  22: 'Något gick fel. Försök igen.',
  23: 'Fotografera och läs av din ID-handling med BankID-appen.',
  24: 'Gör en ansiktsigenkänning i BankID-appen.',
  25: 'Välj hur du vill bekräfta din identitet i BankID-appen.',
  26: 'Kontrollen av din ID-handling misslyckades. Försök igen.',
  27: 'Ansiktsigenkänningen misslyckades. Försök igen.',
  28: 'Din enhet saknar den läsare som behövs för att kontrollera ID-handlingar.',
  29: 'Du har flera BankID på din enhet. Du behöver radera alla utom ett BankID för att kunna slutföra identifieringen. Det gör du under Meny - Inställningar i din BankID-app.',
  30: 'Bekräftelsen av din identitet misslyckades. Försök igen.',
} as const

/** RFA15: telefonen/surfplattan heter enhet, datorn dator. */
function onPhone(): boolean {
  return typeof navigator !== 'undefined' && /android|iphone|ipad|ipod/i.test(navigator.userAgent)
}

/**
 * Texten för BankID:s hintCode. `sameDevice`: BankID-appen på den här enheten
 * (inte QR-koden). `status`: collect-svarets status; en okänd hintCode ger
 * RFA21 medan ordern pågår och RFA22 när den misslyckats, som BankID kräver.
 * `launched`: sidan har försökt starta appen med autostarttoken (RFA13).
 */
export function bankIdMessage(
  hintCode: string | undefined,
  sameDevice: boolean,
  status?: 'pending' | 'failed',
  launched = false,
): string {
  switch (hintCode) {
    // pending
    case 'outstandingTransaction':
      if (launched) return BANKID_RFA[13]
      return sameDevice ? BANKID_RFA[1] : 'Starta BankID-appen och skanna QR-koden.'
    case 'noClient':
      return sameDevice ? BANKID_RFA[1] : 'Starta BankID-appen och skanna QR-koden.'
    case 'started':
      return onPhone() ? BANKID_RFA['15B'] : BANKID_RFA['15A']
    case 'userMrtd':
      return BANKID_RFA[23]
    case 'userCallConfirm':
      return 'Bekräfta samtalet i BankID-appen.'
    case 'userSign':
      return BANKID_RFA[9]
    case 'processing':
      return BANKID_RFA[21]
    case 'userFace':
      return BANKID_RFA[24]
    case 'userStepUp':
      return BANKID_RFA[25]
    // failed
    case 'userCancel':
      return BANKID_RFA[6]
    case 'cancelled':
      return BANKID_RFA[3]
    case 'expiredTransaction':
      return BANKID_RFA[8]
    case 'certificateErr':
      return BANKID_RFA[16]
    case 'startFailed':
      return sameDevice ? BANKID_RFA['17A'] : BANKID_RFA['17B']
    case 'notSupportedByUserApp':
      return 'Uppdatera BankID-appen till den senaste versionen och försök igen.'
    case 'mrtdVerificationFailed':
      return BANKID_RFA[26]
    case 'facialRecognitionFailed':
      return BANKID_RFA[27]
    case 'nfcNotSupportedByDevice':
      return BANKID_RFA[28]
    case 'multipleBankIdsOnDevice':
      return BANKID_RFA[29]
    case 'stepUpFailed':
      return BANKID_RFA[30]
    // Booqys egna lägen
    case 'checking':
      return 'Kontrollerar signeringen'
    case 'rejected':
    case 'canceled':
      return 'Offerten går inte längre att signera. Kontakta restaurangen om du vill ha en ny offert.'
    case 'timedout':
      return 'Tiden för att signera har gått ut. Kontakta restaurangen om du vill ha en ny offert.'
    default:
      return status === 'failed' ? BANKID_RFA[22] : BANKID_RFA[21]
  }
}

/** Gästens text för en status; en okänd status (nyare API) kraschar inte sidan. */
export const HEADLINE: Record<Status, string> = {
  requested: 'Tack! Din förfrågan är skickad.',
  offer_sent: 'Din offert',
  customer_signed: 'Du har signerat. Nu signerar restaurangen.',
  change_requested: 'Restaurangen tittar på dina ändringar',
  signed: 'Offerten är signerad',
  confirmed: 'Din catering är bekräftad',
  delivered: 'Levererad - tack!',
  closed: 'Levererad - tack!',
  declined: 'Restaurangen kunde tyvärr inte ta emot beställningen',
  rejected: 'Du har avböjt offerten',
  expired: 'Förfrågan har gått ut',
  cancelled: 'Beställningen är avbokad av restaurangen',
}

export function headline(status: string): string {
  return (HEADLINE as Record<string, string>)[status] ?? 'Din cateringförfrågan'
}

/** Fältet servern pekar ut ({"field": "deliveryTime"}), om något. */
export function errorField(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null
  const field = err.body?.field
  if (typeof field === 'string' && field) return field
  if (/^(percents?|split)\b/.test(err.message) || /^quantity is set from percent/.test(err.message)) return 'split'
  return null
}

const ERRORS: Record<string, string> = {
  catering_disabled: 'Restaurangen tar inte emot cateringförfrågningar just nu.',
  catering_too_soon: 'Datumet är för nära. Välj ett senare datum.',
  catering_closed_day: 'Restaurangen har stängt den dagen. Välj ett annat datum.',
  catering_day_full: 'Restaurangen är fullbokad för catering den dagen. Välj ett annat datum eller färre portioner.',
  catering_outside_area: 'Adressen ligger utanför restaurangens leveransområde. Välj avhämtning.',
  catering_item_unavailable: 'Ett paket eller en rätt finns inte längre. Ta bort det och försök igen.',
  catering_pickup_off: 'Avhämtning går inte att välja.',
  catering_delivery_off: 'Leverans går inte att välja.',
  menu_item_unavailable: 'En rätt finns inte längre på menyn. Ta bort den och försök igen.',
  not_signable: 'Offerten kan inte signeras just nu.',
  awaiting_restaurant: 'Restaurangen signerar offerten först. Du får ett mejl när du kan signera.',
  acceptance_not_allowed: 'Restaurangen tar bara emot signering med BankID.',
  already_signed: 'Du har redan signerat. Restaurangen signerar nu.',
  offer_expired: 'Sista dag att signera har passerat. Kontakta restaurangen om du vill ha en ny offert.',
  offer_changed: 'Restaurangen har ändrat offerten. Läs den nya versionen innan du signerar.',
  invoice_due_passed: 'Fakturadatumet i offerten har passerat. Kontakta restaurangen så skickar de en ny offert.',
  signing_unavailable: 'BankID går inte att nå just nu. Försök igen om en stund.',
  signing_in_progress: 'BankID-signeringen pågår redan. Vänta en liten stund.',
  signing_alreadyInProgress: 'Du har redan en BankID-signering igång. Avbryt den i appen och försök igen.',
  signing_document_timedout: 'Tiden för att signera har gått ut. Kontakta restaurangen om du vill ha en ny offert.',
  signing_document_canceled: 'Offerten går inte längre att signera. Ladda om sidan.',
  signing_document_rejected: 'Offerten går inte längre att signera. Kontakta restaurangen.',
  signing_document_closed: 'Offerten är redan signerad. Ladda om sidan.',
  no_signing_started: 'Signeringen startade inte. Försök igen.',
  signing_not_configured: 'Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen så hjälper de dig.',
  signing_provider_retired: 'Signeringen behöver startas om. Det är Booqys fel, inte ditt. Ladda om sidan och försök igen.',
  not_payable: 'Beställningen kan inte betalas just nu.',
  payment_unavailable: 'Betalningen är inte tillgänglig just nu. Försök igen om en stund.',
  payment_provider_rejected: 'Betalningen kunde inte startas. Försök igen eller kontakta restaurangen.',
  payment_in_progress: 'Betalningen behandlas redan. Ladda om sidan om en liten stund.',
  not_changeable: 'Offerten kan inte ändras just nu.',
  not_rejectable: 'Förfrågan kan inte avböjas just nu.',
  verification_unavailable: 'Säkerhetskontrollen svarar inte just nu. Försök igen om en stund.',
  too_many_requests: 'För många försök. Vänta en stund och försök igen.',
  changed_retry: 'Något ändrades just nu. Försök igen.',
}

/** BankID-signering är avstängd hos Booqy (inget certifikat än): gästen kan ringa eller godkänna utan BankID. */
export function isSigningNotConfigured(err: unknown): boolean {
  return err instanceof ApiError && err.message === 'signing_not_configured'
}

/** `phone` är restaurangens nummer, som gästen kan ringa när felet inte går att peka ut. */
export function errorMessage(err: unknown, phone?: string): string {
  if (err instanceof DOMException && err.name === 'TimeoutError') return 'Det tog för lång tid. Försök igen.'
  if (!(err instanceof ApiError)) return 'Något gick fel. Försök igen.'
  const botCheck = botCheckMessage(err)
  if (botCheck) return botCheck
  if (err.message === 'catering_too_soon' && err.body?.field === 'deliveryTime') {
    return 'Välj en tid som är minst en timme fram i tiden.'
  }
  if (isOfferChanged(err)) return ERRORS.offer_changed
  if (err.message === 'signing_not_configured') {
    return `Signering med BankID är inte öppen än. Det är Booqys fel, inte ditt. Ring restaurangen${phone ? ` på ${phone}` : ''} så hjälper de dig.`
  }
  if (err.message === 'invoice_due_passed') {
    return `Fakturadatumet i offerten har passerat. Kontakta restaurangen${phone ? ` på ${phone}` : ''} så skickar de en ny offert.`
  }
  if (err.message === 'signing_invalidParameters') {
    return `BankID kunde inte starta signeringen. Det är Booqys fel, inte ditt. Försök igen om en stund, eller ring restaurangen${phone ? ` på ${phone}` : ''}.`
  }
  if (ERRORS[err.message]) return ERRORS[err.message]
  if (/^percents must add up to 100/.test(err.message)) return 'Procenten ska bli 100 tillsammans.'
  if (/^split needs at least one/.test(err.message)) return 'Välj minst en rätt att fördela.'
  if (/^percent/.test(err.message) || /^quantity is set from percent/.test(err.message)) {
    return 'Skriv ett heltal mellan 1 och 100.'
  }
  if (/^at least (\d+) guests/.test(err.message)) return `Minst ${err.message.match(/\d+/)![0]} gäster.`
  if (/needs at least (\d+) guests$/.test(err.message)) {
    return `${err.message.replace(/ needs at least.*/, '')} kräver minst ${err.message.match(/(\d+) guests$/)![1]} gäster.`
  }
  if (/^guests/.test(err.message)) return 'Fyll i antal gäster.'
  if (/^confirmAuthority/.test(err.message)) return 'Bekräfta att du får teckna avtal för företaget.'
  if (/^role/.test(err.message)) return 'Fyll i din roll i företaget.'
  if (/^signatory/.test(err.message)) return 'Fyll i vem som signerar för företaget och bekräfta behörigheten.'
  if (/^choose at least one/.test(err.message)) return 'Välj minst ett paket eller en rätt.'
  if (/^at least (\d+) portions/.test(err.message)) return `Minst ${err.message.match(/\d+/)![0]} portioner.`
  if (/^at most (\d+) portions/.test(err.message)) return `Högst ${err.message.match(/\d+/)![0]} portioner.`
  if (/^orgNumber/.test(err.message)) return 'Fyll i ett giltigt organisationsnummer (NNNNNN-NNNN).'
  if (/^phone/.test(err.message)) return 'Fyll i ett giltigt mobilnummer.'
  if (/^email/.test(err.message)) return 'Fyll i en giltig e-postadress.'
  if (/^deliveryAddress/.test(err.message)) return 'Fyll i leveransadressen (gata, postnummer och ort).'
  if (/^deliveryDate must be within a year/.test(err.message)) return 'Välj ett datum inom ett år framåt.'
  if (/^deliveryDate/.test(err.message)) return 'Välj ett datum.'
  if (/^deliveryTime/.test(err.message)) return 'Välj en tid, t.ex. 12:00.'
  if (/^notes/.test(err.message)) return 'Önskemålen är för långa. Korta ner texten och försök igen.'
  if (err.status === 404) return 'Förfrågan hittades inte. Kontrollera länken.'
  if (err.status === 429) return ERRORS.too_many_requests
  if (err.status === 400) {
    return `Något i uppgifterna stämmer inte. Kontrollera fälten, eller ring restaurangen${phone ? ` på ${phone}` : ''}.`
  }
  return 'Det gick inte just nu. Försök igen om en stund.'
}
