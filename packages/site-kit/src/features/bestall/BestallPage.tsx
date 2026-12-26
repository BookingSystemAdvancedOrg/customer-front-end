import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@booqy/brand'
import { ApiError, isApiConfigured } from '../../shared/api'
import { useSite } from '../../shared/SiteContext'
import { useKeepTerms } from '../../shared/lang/LanguageContext'
import { Slot } from '../../shared/slots'
import { useLocationInfo } from '../../shared/useLocationInfo'
import { PhoneInput } from '../../shared/PhoneInput'
import { PhoneLink } from '../../shared/PhoneLink'
import { FlowSteps } from '../../shared/FlowSteps'
import { normalizePhone, validEmail } from '../boka/bookingApi'
import { Plate } from '../../shared/Plate'
import { useRequestId } from '../../shared/requestId'
import { currentLang, language } from '../../shared/lang/languages'
import {
  allergenText,
  DEFAULT_CATEGORIES,
  lacksAllergenAnswer,
  getPublicMenuWithCategories,
  groupByCategory,
  menuImagePosition,
  menuImageUrl,
  optionsOre,
  ore,
  validPicks,
} from '../meny/menuApi'
import type { MenuCategoryEntry, PublicMenuItem } from '../meny/menuApi'
import { OptionPicker } from './OptionPicker'
import {
  MAX_LINES,
  MAX_ORDER_ORE,
  MAX_QUANTITY,
  NOTES_MAX,
  clearCart,
  clock,
  closedMessage,
  createOrder,
  MENU_ITEM_REMOVED,
  getOrdering,
  isTableQrLink,
  isGiftCardError,
  knownOrderError,
  kronor,
  loadCart,
  loadPickup,
  loadLineNotes,
  leftOrderState,
  loadUnpaid,
  mergeLineNotes,
  openingText,
  lineExtras,
  lineKey,
  LINE_TEXT_MAX,
  parseLineKey,
  placeOf,
  pickupState,
  saveLineNotes,
  orderErrorMessage,
  rememberToken,
  saveCart,
  savePickup,
  saveUnpaid,
  servedAt,
  stepQuantity,
  vatBreakdown,
  vatRate,
  withOwnPlace,
} from './orderApi'
import type { Cart, LineNotes, OptionPick, OrderCreated, OrderingState, UnpaidOrder } from './orderApi'
import KassanPage from './KassanPage'
import { checkCode, codeErrorMessage, discounted, normalizeCode } from '../erbjudande/offerApi'
import type { CodeTerms } from '../erbjudande/offerApi'
import { useStickyCart } from '../../shared/useStickyCart'
import { useWhileVisible } from '../../shared/useWhileVisible'
import { PaymentPanel, SecureNote } from '../../shared/payment/PaymentTicket'
import type { PayStatus } from '../../shared/payment/PaymentTicket'
import { NOT_PAID_TEXT, useRestored } from '../../shared/payment/leftPayment'
import { offeredMethods, redirectNote } from '../../shared/payment/checkout'
import type { PayOutcome } from '../../shared/payment/checkout'
import { GuestDataNotice } from '../../shared/GuestDataNotice'
import { MarketingConsent, NO_CONSENT, consentFields } from '../../shared/MarketingConsent'
import type { ConsentChoice } from '../../shared/MarketingConsent'
import { SkelDishes } from '../../shared/Skeleton'
import { formatPhoneNational } from '../../shared/phone'
import { BackButton } from '../../shared/BackButton'
import { Select } from '../../shared/Select'

const STEPS = [{ label: 'Varukorg' }, { label: 'Dina uppgifter' }, { label: 'Betala' }, { label: 'Klart' }]

interface Guest {
  name: string
  phone: string
  email: string
  notes: string
  accept: boolean
  consent: ConsentChoice
}

const EMPTY_GUEST: Guest = { name: '', phone: '', email: '', notes: '', accept: false, consent: NO_CONSENT }

/** Kassan före betalningen: brickan bredvid menyn, sedan alla uppgifter på en gång. */
type Step = 'cart' | 'details'

const STEP_TITLE: Record<Step, string> = { cart: 'Din beställning', details: 'Dina uppgifter' }

/** Så ofta frågar sidan om det går att beställa, medan den syns. */
const ORDERING_POLL_MS = 60_000
/** Äldre än så hämtas menyn om vid nästa fråga (rätter tar slut och serveringstider byts). */
const MENU_MAX_AGE_MS = 10 * 60_000

/** Fältet som felet gäller: det markeras (aria-invalid) och får fokus. */
type Field = 'name' | 'phone' | 'email' | 'notes' | 'accept' | 'giftCard'

const ERROR_ID = 'order-error'
const PHONE_ID = 'order-phone'

/** Allt som saknas, fält för fält i sidans ordning (tomt när uppgifterna är klara). */
function guestErrors(g: Guest): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {}
  if (!g.name.trim()) errors.name = 'Fyll i ditt namn.'
  if (!normalizePhone(g.phone)) errors.phone = 'Fyll i ett giltigt mobilnummer, t.ex. 070-123 45 67.'
  if (!validEmail(g.email)) errors.email = 'Fyll i en giltig e-postadress - kvittot skickas dit.'
  if (g.notes.length > NOTES_MAX) errors.notes = `Meddelandet får vara högst ${NOTES_MAX} tecken.`
  if (!g.accept) errors.accept = 'Godkänn villkoren för att gå vidare till betalning.'
  return errors
}

const firstFault = (errors: Partial<Record<Field, string>>) => Object.keys(errors)[0] as Field | undefined

/**
 * /bestall: avhämtning. En gammal QR-kod från ett bord (?bord=<kod>) visar
 * bara att gästen beställer och betalar i kassan (KassanPage); beställning
 * vid bordet finns inte.
 */
export default function BestallPage() {
  const { search } = useLocation()
  return isTableQrLink(search) ? <KassanPage /> : <PickupOrder />
}

/**
 * Beställ mat för avhämtning: gästen väljer rätter (1-20 av varje), fyller i
 * namn, mobil och e-post och betalar här på sidan (steg 3: kvittot med
 * Stripes formulär i sajtens tryck, shared/payment), och får ett sms när
 * maten är klar. Hämtas så snart som möjligt eller en vald tid senare i dag
 * (ordering.pickupTimes), även innan det öppnar. Sidan märker själv när det
 * öppnar, stänger eller en tid går ut (useWhileVisible). Varukorgen sparas i fliken tills betalningen gått igenom,
 * så den finns kvar om gästen går tillbaka och ändrar.
 */
function PickupOrder() {
  const { config, location } = useSite()
  const info = useLocationInfo()
  const { search } = useLocation()
  const navigate = useNavigate()
  const locationId = location.locationId
  const cancelledOrder = new URLSearchParams(search).get('avbruten')

  const [ordering, setOrdering] = useState<OrderingState | null>(null)
  const [stateError, setStateError] = useState<string | null>(null)
  const [allDishes, setAllDishes] = useState<PublicMenuItem[] | null>(null)
  // Vald hämtningstid; '' = så snart som möjligt. Gäller bara så länge servern erbjuder den.
  const [wantedAt, setWantedAt] = useState(() => loadPickup(locationId))
  useEffect(() => savePickup(locationId, wantedAt), [locationId, wantedAt])
  const timeZone = location.timezone
  const { open, times, pickupAt, canOrder } = useMemo(() => pickupState(ordering, wantedAt, timeZone), [ordering, wantedAt, timeZone])
  // Det stängde medan gästen ville ha maten så snart som möjligt: tiden som gäller i stället
  // ('asap' när det öppnat igen och önskemålet gäller på nytt). Tiden är sidans, inte gästens val.
  const [movedTo, setMovedTo] = useState('')
  // Det öppnade medan gästen väntade på sidan.
  const [nowOpen, setNowOpen] = useState(false)
  // Tiden gästen valde erbjuds inte längre (t.ex. efter en omladdning): säg det, byt aldrig tid i tysthet.
  const lostText = ordering && canOrder && wantedAt && (!pickupAt || clock(pickupAt, timeZone) !== clock(wantedAt, timeZone))
    ? `Kl. ${clock(wantedAt, timeZone)} går inte att välja längre. Nu hämtas maten ${pickupAt ? `kl. ${clock(pickupAt, timeZone)}` : 'så snart som möjligt'}.`
    : ordering && !wantedAt && movedTo && movedTo === (pickupAt || 'asap')
      ? pickupAt
        ? `Så snart som möjligt går inte att välja längre. Nu hämtas maten kl. ${clock(pickupAt, timeZone)}.`
        : open ? 'Nu hämtas maten så snart som möjligt igen.' : null
      : null
  /** Tiderna gästen kan välja mellan, "så snart som möjligt" ('') först när det är öppet. */
  const choices = useMemo(() => (open || !times.length ? ['', ...times] : times), [open, times])
  // Rätter som inte serveras vid någon av tiderna kan aldrig beställas och visas inte.
  const menu = useMemo(
    () => allDishes && allDishes.filter((d) => choices.some((at) => servedAt(d, at, timeZone))),
    [allDishes, choices, timeZone],
  )
  // Rätter i varukorgen när läget hämtades om: de ligger kvar även om de inte serveras mer i dag.
  const [kept, setKept] = useState<string[]>([])
  const menuAt = useRef(0)
  useKeepTerms((menu ?? []).map((d) => d.name))
  const [categories, setCategories] = useState<MenuCategoryEntry[]>(DEFAULT_CATEGORIES)
  /** Rätten i rutan och knappen som öppnade den; `edit` är raden i varukorgen som ändras. */
  const [picking, setPicking] = useState<{ dish: PublicMenuItem; from: HTMLElement | null; edit?: string } | null>(null)
  // Rutan behåller sin rätt medan den spelar utgången; varje öppning börjar om.
  const [sheet, setSheet] = useState({ shown: picking, round: 0 })
  if (picking && picking !== sheet.shown) setSheet({ shown: picking, round: sheet.round + 1 })
  // Stegets fält har försökts: felen står kvar under fälten tills de rättats.
  const [tried, setTried] = useState(false)
  const [cart, setCart] = useState<Cart>(() => loadCart(locationId))
  const [guest, setGuest] = useState<Guest>(EMPTY_GUEST)
  const [error, setError] = useState<string | null>(null)
  // Fältet som felet gäller; markeras så länge felet visas.
  const [errorField, setErrorField] = useState<Field | null>(null)
  // Räknas upp vid varje fel, så att samma fel igen ger fokus igen.
  const [errorTick, setErrorTick] = useState(0)
  const fieldRefs = useRef<Partial<Record<Field, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const giftRef = useRef<HTMLDivElement>(null)
  const whenRef = useRef<HTMLDivElement>(null)
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const requestIds = useRequestId()
  // Senaste beställningen som väntar på betalning: ändrar gästen den släpper servern den gamla.
  // Den ligger även i fliken, så att det gäller efter en omladdning.
  const [storedUnpaid] = useState(() => loadUnpaid(locationId))
  const unpaid = useRef(storedUnpaid)
  // Servern säger att den redan är betald: länken till den visas vid felet.
  const [paidOrderId, setPaidOrderId] = useState<string | null>(null)
  // Beställningen är registrerad: betalningskvittot visas (steg 3).
  const [payment, setPayment] = useState<OrderCreated | null>(null)
  const [payStatus, setPayStatus] = useState<PayStatus>({ ready: false, busy: false, paid: false })
  const [checkout, setCheckout] = useState<Step>('cart')
  // Gästen kom tillbaka från Klarna eller banken utan att betala.
  const [notPaid, setNotPaid] = useState(false)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const stepMoved = useRef(false)
  const headRef = useRef<HTMLDivElement>(null)
  const marketing = Boolean(config.tenant.features.marketing)
  // Rabattkoden: från länken i mejlet (?kod=) eller inskriven.
  const [codeInput, setCodeInput] = useState(() => new URLSearchParams(search).get('kod') ?? '')
  const [code, setCode] = useState<CodeTerms | null>(null)
  const [codeError, setCodeError] = useState<string | null>(null)
  const [codeBusy, setCodeBusy] = useState(false)
  const [giftCardCode, setGiftCardCode] = useState('')
  const [notesOpen, setNotesOpen] = useState(false)
  const [codeOpen, setCodeOpen] = useState(() => Boolean(new URLSearchParams(search).get('kod')))

  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    getOrdering(locationId)
      .then((s) => !cancelled && setOrdering(withOwnPlace(s, unpaid.current)))
      .catch((err: unknown) => {
        if (cancelled) return
        // Kända fel har ett eget svar; annars gick hämtningen fel.
        const known = knownOrderError(err)
        if (known) setStateError(known)
        else setLoadError(true)
      })
    getPublicMenuWithCategories(locationId)
      .then((res) => {
        if (cancelled) return
        menuAt.current = Date.now()
        setAllDishes(res.items)
        setCategories(res.categories)
      })
      .catch(() => !cancelled && setLoadError(true))
    return () => {
      cancelled = true
    }
  }, [locationId, attempt])

  /** Hämta menyn och läget igen, på plats. */
  function retryLoad() {
    setLoadError(false)
    setStateError(null)
    setAllDishes(null)
    setAttempt((n) => n + 1)
  }

  useEffect(() => saveCart(locationId, cart), [locationId, cart])
  const [lineNotes, setLineNotes] = useState<LineNotes>(() => loadLineNotes(locationId))
  useEffect(() => saveLineNotes(locationId, lineNotes), [locationId, lineNotes])
  function setLineNote(id: string, field: 'note' | 'allergy', value: string) {
    setLineNotes((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }))
  }

  const byId = useMemo(
    () => new Map([...(allDishes ?? []).filter((d) => kept.includes(d.menuItemId)), ...(menu ?? [])].map((d) => [d.menuItemId, d])),
    [allDishes, kept, menu],
  )
  // Rätter som försvunnit från menyn (eller alkohol, som inte säljs för avhämtning, eller
  // tillval som inte längre finns) räknas inte. En rad = rätt + tillval.
  const lines = Object.entries(cart)
    .map(([key, quantity]) => {
      const { menuItemId, picks: raw } = parseLineKey(key)
      const dish = byId.get(menuItemId)
      // Valen i menyns ordning (Storlek före Extra), som på bongen.
      const rank = (p: OptionPick) => {
        const g = dish?.options?.findIndex((o) => o.name === p.group) ?? -1
        return g * 100 + (dish?.options?.[g]?.choices.findIndex((c) => c.name === p.choice) ?? 0)
      }
      const picks = raw.slice().sort((x, y) => rank(x) - rank(y))
      return { key, dish, picks, quantity, unit: dish ? ore(dish.price) + optionsOre(dish, picks) : 0 }
    })
    .filter((l): l is { key: string; dish: PublicMenuItem; picks: OptionPick[]; quantity: number; unit: number } =>
      l.dish !== undefined && !l.dish.alcohol && validPicks(l.dish, l.picks))
  const subtotal = lines.reduce((sum, l) => sum + l.unit * l.quantity, 0)
  const belowMin = Boolean(code && subtotal < code.minOrderOre)
  const applied = code && !belowMin ? code : null
  const total = applied
    ? lines.reduce((sum, l) => sum + discounted(l.unit, applied.percent) * l.quantity, 0)
    : subtotal
  const groups = groupByCategory(menu ?? [], categories)
  // Kategoriraden markerar den kategori gästen scrollat till, som på menysidan.
  const [activeCategory, setActiveCategory] = useState<string | null>(null)
  const shownCategory = groups.some((g) => g.category === activeCategory) ? activeCategory : groups[0]?.category
  /** Antal av en rätt i varukorgen, alla tillval sammanräknade. */
  const inCart = (menuItemId: string) =>
    lines.reduce((n, l) => n + (l.dish.menuItemId === menuItemId ? l.quantity : 0), 0)
  // Servern prövar beloppet före rabatten.
  const tooLarge = subtotal > MAX_ORDER_ORE
  /** Tiden rätten får: den valda, annars den första då den serveras. */
  const timeFor = (dish: PublicMenuItem) =>
    (servedAt(dish, pickupAt, timeZone) ? pickupAt : choices.find((at) => servedAt(dish, at, timeZone)) ?? pickupAt)
  const unserved = lines.find((l) => !servedAt(l.dish, pickupAt, timeZone))
  const unservedText = canOrder && unserved
    ? `${unserved.dish.name} serveras inte ${pickupAt ? `kl. ${clock(pickupAt, timeZone)}` : 'just nu'}. ${
      choices.some((at) => servedAt(unserved.dish, at, timeZone)) ? 'Välj en annan tid eller ta bort rätten.' : 'Ta bort rätten för att gå vidare.'}`
    : null
  const count = lines.reduce((n, l) => n + l.quantity, 0)
  // Utan rätter finns bara brickan.
  const step: Step = lines.length ? checkout : 'cart'
  const stepAt = payment ? 3 : step === 'cart' ? 1 : 2
  const onMenu = !payment && step === 'cart'

  useEffect(() => {
    if (!onMenu || groups.length < 2 || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (top) setActiveCategory(top.target.getAttribute('data-category'))
      },
      { rootMargin: '-35% 0px -55% 0px' },
    )
    document.querySelectorAll('.order-menu .menu-section[data-category]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [onMenu, groups.length])

  // Det som gäller nu, för ett svar som kommer senare.
  const current = useRef({
    ordering, allDishes, canOrder, wantedAt, pickupAt, movedTo, quiet: false,
    inCart: [] as { key: string; id: string; picks: OptionPick[] }[],
  })
  useEffect(() => {
    current.current = {
      ordering, allDishes, canOrder, wantedAt, pickupAt, movedTo,
      inCart: lines.map((l) => ({ key: l.key, id: l.dish.menuItemId, picks: l.picks })),
      quiet: busy || Boolean(payment),
    }
  })
  const refreshing = useRef(false)
  // Svaret på beställningen gick förlorat: den kan redan finnas, betald med presentkortet. Skickas den om
  // oförändrad svarar servern med samma beställning, så sidan ändrar varken tiden eller rätterna själv.
  const unanswered = useRef(false)

  /**
   * Ta emot ett nytt läge. Tiden gästen ser gäller tills den går ut, och byts
   * den sägs det bredvid tiden tills gästen väljer själv; rätterna i
   * varukorgen ligger kvar även om de inte serveras mer i dag. Svarar true
   * när "så snart som möjligt" byttes mot en tid.
   */
  function adopt(fresh: OrderingState): boolean {
    const was = current.current
    let moved = false
    if (was.inCart.length && was.canOrder && !was.wantedAt) {
      if (was.pickupAt && was.pickupAt !== was.movedTo) setWantedAt(was.pickupAt)
      else {
        const next = pickupState(fresh, '', timeZone)
        moved = Boolean(next.pickupAt) && next.pickupAt !== was.pickupAt
        if (next.pickupAt) setMovedTo(next.pickupAt)
        else if (next.open && was.pickupAt) setMovedTo('asap')
      }
    }
    const { canOrder: can } = pickupState(fresh, was.wantedAt, timeZone)
    if (was.ordering && was.canOrder !== can) setNowOpen(can)
    if (was.inCart.length) setKept(was.inCart.map((l) => l.id))
    if (JSON.stringify(fresh) !== JSON.stringify(was.ordering)) setOrdering(fresh)
    return moved
  }

  /**
   * Hämta läget igen utan att gästen märker det, om inget har ändrats.
   * Fälten rörs aldrig, och bara en rätt som togs bort från menyn lämnar
   * varukorgen; ett fel lämnar sidan som den är, och servern prövar ändå beställningen när den skickas.
   */
  async function refresh() {
    if (refreshing.current || current.current.quiet || unanswered.current || !isApiConfigured()) return
    refreshing.current = true
    try {
      const fresh = withOwnPlace(await getOrdering(locationId), unpaid.current)
      const old = Date.now() - menuAt.current > MENU_MAX_AGE_MS
      const fetched = old || !current.current.allDishes || fresh.open !== current.current.ordering?.open
        ? await getPublicMenuWithCategories(locationId).catch(() => null)
        : null
      const was = current.current
      // Beställningen skickas eller betalas: tiden på skärmen är den som gäller.
      if (!mounted.current || was.quiet || unanswered.current) return
      adopt(fresh)
      setStateError(null)
      if (fetched) {
        menuAt.current = Date.now()
        setAllDishes(fetched.items)
        setCategories(fetched.categories)
        // Rutan visar en rätt som tagits bort eller fått andra val: den kan inte läggas till längre.
        const same = (dish: PublicMenuItem) => fetched.items.some((d) => d.menuItemId === dish.menuItemId
          && JSON.stringify([d.price, d.options]) === JSON.stringify([dish.price, dish.options]))
        setPicking((prev) => (prev && same(prev.dish) ? prev : null))
        // Rätten togs bort från menyn: säg det, och ta bort raden så att den inte kommer tillbaka osagt.
        const gone = was.inCart.filter((l) => !fetched.items.some((d) => d.menuItemId === l.id && validPicks(d, l.picks)))
        if (gone.length) {
          const keys = new Set(gone.map((l) => l.key))
          setCart((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !keys.has(key))))
          setPaidOrderId(null)
          setErrorField((field) => (field === 'giftCard' ? null : field))
          setError(MENU_ITEM_REMOVED)
          if (gone.length === was.inCart.length) {
            stepMoved.current = true
            setCheckout('cart')
          }
        }
      } else if (old || fresh.open !== was.ordering?.open) menuAt.current = 0 // Menyn svarade inte: nästa fråga hämtar den.
      if (fetched || was.allDishes) setLoadError(false)
    } catch {
      // Nästa fråga kommer om en minut.
    } finally {
      refreshing.current = false
    }
  }
  useWhileVisible(() => void refresh(), ORDERING_POLL_MS, !busy && !payment)

  // Från startsidan: /bestall?ratt=<id> öppnar rätten en gång.
  const asked = useRef(new URLSearchParams(search).get('ratt'))
  useEffect(() => {
    if (!asked.current || !menu || !ordering) return
    const dish = menu.find((d) => d.menuItemId === asked.current)
    asked.current = null
    if (dish) setPicking({ dish, from: null })
    const params = new URLSearchParams(search)
    params.delete('ratt')
    navigate({ search: params.toString() }, { replace: true })
  }, [menu, ordering, search, navigate])

  /** Visa ett fel; med ett fält markeras det och får fokus. */
  function fail(message: string | null, field: Field | null = null) {
    setTried(false)
    setError(message)
    setPaidOrderId(null)
    setErrorField(message ? field : null)
    if (message) setErrorTick((n) => n + 1)
  }

  /** Till ett annat steg i kassan: fokus på rubriken, och sidan står still. */
  function go(next: Step) {
    fail(null)
    stepMoved.current = true
    setCheckout(next)
  }

  useEffect(() => {
    if (!stepMoved.current) return
    stepMoved.current = false
    const title = titleRef.current
    if (!title) return
    title.focus({ preventScroll: true })
    // Hamnar brickans överkant utanför fönstret (mobil: korta steg gör sidan
    // kortare) glider den in under sidhuvudet; annars rör sig inget.
    const cart = title.closest('.checkout, .order-cart')
    if (!cart) return
    const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 0
    const top = cart.getBoundingClientRect().top
    if (top >= header && top <= window.innerHeight - 160) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollBy?.({ top: top - header - 16, behavior: reduce ? 'auto' : 'smooth' })
  }, [step, payment])

  // Fältet med felet: markerat och i fokus (efter rubriken ovan, så att fältet vinner).
  useEffect(() => {
    // Presentkortsfältet ritas av sin egen komponent: markeras här direkt i DOM.
    const gift = giftRef.current?.querySelector('input')
    if (gift) {
      if (errorField === 'giftCard') {
        gift.setAttribute('aria-invalid', 'true')
        gift.setAttribute('aria-describedby', ERROR_ID)
      } else {
        gift.removeAttribute('aria-invalid')
        gift.removeAttribute('aria-describedby')
      }
    }
    // Svaret från servern får inte hamna utanför skärmen eller bakom den fasta knappen.
    // Chrome svarar med ett löfte: effekten får inte lämna det vidare till React.
    const showNote = () => void document.getElementById(ERROR_ID)?.scrollIntoView?.({ block: 'center' })
    if (!errorField) return showNote()
    const el = errorField === 'giftCard'
      ? gift
      : errorField === 'phone' ? document.getElementById(PHONE_ID) : fieldRefs.current[errorField]
    el?.focus()
    if (errorField === 'giftCard') showNote()
  }, [errorField, errorTick, step])

  // Felen under fälten; ett fel försvinner när fältet rättats.
  const fieldErrors = tried ? guestErrors(guest) : {}
  /** Markera alla fält som fattas och flytta fokus till det första. */
  function markFields(field: Field) {
    fail(null)
    setTried(true)
    setErrorField(field)
    setErrorTick((n) => n + 1)
  }
  /** Markeringen för ett fält med fel. */
  const invalid = (field: Field) =>
    fieldErrors[field] ? { 'aria-invalid': true as const, 'aria-describedby': `order-error-${field}` } : {}
  const fieldError = (field: Field) => fieldErrors[field]
    && <p className="field-error" id={`order-error-${field}`}>{fieldErrors[field]}</p>
  const fieldRef = (field: Field) => (el: HTMLInputElement | HTMLTextAreaElement | null) => {
    fieldRefs.current[field] = el
  }

  function change(id: string, delta: number) {
    fail(null)
    setNowOpen(false)
    setCart((prev) => {
      const next = { ...prev }
      const quantity = stepQuantity(prev[id] ?? 0, delta)
      if (quantity === 0) delete next[id]
      else if (!prev[id] && Object.keys(prev).length >= MAX_LINES) return prev
      else next[id] = quantity
      return next
    })
  }

  /** Spara ändrade val. Blir raden likadan som en annan slås de ihop, texterna med. */
  function saveLine(from: string, to: string, quantity: number) {
    fail(null)
    const other = to !== from ? cart[to] ?? 0 : 0
    const notes = other ? mergeLineNotes(lineNotes[to], lineNotes[from]) : lineNotes[from]
    if (other + quantity > MAX_QUANTITY) {
      return fail(`Raderna kunde inte slås ihop: högst ${MAX_QUANTITY} av samma rätt.`)
    }
    if (notes === null) {
      return fail('Raderna kunde inte slås ihop: texterna om önskemål och allergi får inte plats. Korta dem och spara igen.')
    }
    // Samma plats i listan när raden bara byter val.
    setCart((prev) => Object.fromEntries(Object.entries(prev).flatMap(([key, n]) => {
      if (key === from) return other ? [] : [[to, quantity]]
      return [[key, key === to ? n + quantity : n]]
    })))
    setLineNotes((prev) => {
      const next = { ...prev }
      delete next[from]
      if (notes) next[to] = notes
      return next
    })
  }

  const trayRef = useRef<HTMLSpanElement>(null)
  // Mobil: knappen "Visa beställning" behövs bara när brickan inte syns.
  const [cartInView, setCartInView] = useState(false)
  useEffect(() => {
    const el = document.getElementById('order-cart')
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), { threshold: 0.15 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [payment, step])
  const cartRef = useStickyCart<HTMLElement>()
  const barRef = useRef<HTMLAnchorElement>(null)

  /** Lägg till och låt tallriken glida till beställningen (brickan). */
  function add(id: string, from: HTMLElement | null, quantity = 1) {
    change(id, quantity)
    // Från rutan kan antalet bli för stort tillsammans med det som redan ligger där.
    if ((cart[id] ?? 0) + quantity > MAX_QUANTITY) fail(`Högst ${MAX_QUANTITY} av samma rätt i en beställning.`)
    if (!from) return
    const plate = from.closest('.dish')?.querySelector<HTMLElement>('.plate')
    const bar = barRef.current && barRef.current.offsetParent ? barRef.current : null
    const target = bar ?? trayRef.current
    if (!plate || !target || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const a = plate.getBoundingClientRect()
    const b = target.getBoundingClientRect()
    if (!a.width || !b.width) return
    const ghost = plate.cloneNode(true) as HTMLElement
    ghost.classList.add('plate-flying')
    Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` })
    document.body.appendChild(ghost)
    const dx = b.left + Math.min(b.width, 40) / 2 - (a.left + a.width / 2)
    const dy = b.top + b.height / 2 - (a.top + a.height / 2)
    const anim = ghost.animate?.(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.35 - 40}px) scale(0.7)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.28)`, opacity: 0.4 },
      ],
      { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
    if (anim) anim.onfinish = () => ghost.remove()
    else ghost.remove()
  }

  async function applyCode(value = codeInput) {
    setCodeError(null)
    const normalized = normalizeCode(value)
    if (!normalized) {
      setCode(null)
      return setCodeError('Koden ska se ut som ABCD-EFGH.')
    }
    setCodeBusy(true)
    try {
      setCode(await checkCode(locationId, normalized))
      setCodeInput(normalized)
    } catch (err) {
      setCode(null)
      setCodeError(codeErrorMessage(err))
    } finally {
      setCodeBusy(false)
    }
  }

  // En kod från mejlets länk kontrolleras direkt.
  const fromLink = useRef(codeInput)
  useEffect(() => {
    if (marketing && fromLink.current) void applyCode(fromLink.current)
    fromLink.current = ''
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketing])

  /** Knappen i varje steg: vidare till uppgifterna, sedan skicka. */
  function next(e: FormEvent) {
    e.preventDefault()
    if (!lines.length || tooLarge || !canOrder || unservedText) return
    if (step === 'cart') go('details')
    else void submit()
  }

  function keepUnpaid(order: UnpaidOrder | null) {
    unpaid.current = order
    saveUnpaid(locationId, order)
  }

  const payBusy = payStatus.busy
  const paying = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /**
   * Tillbaka från Klarna eller banken: betald går vidare till statussidan,
   * obetald får veta att inget har dragits. Svaret tar några sekunder: har
   * gästen hunnit betala igen eller göra en ny beställning gäller det inte längre.
   */
  function checkLeft(order: UnpaidOrder) {
    void leftOrderState(locationId, order).then((state) => {
      if (!mounted.current) return
      if (state === 'paid') return navigate(`/bestallning/${encodeURIComponent(locationId)}/${encodeURIComponent(order.orderId)}`, { replace: true })
      if (paying.current || unpaid.current?.orderId !== order.orderId) return
      keepUnpaid({ ...order, left: undefined })
      setNotPaid(state === 'unpaid')
    })
  }

  // Sidan öppnades på nytt (varukorgen ligger kvar i fliken) ...
  useEffect(() => {
    if (storedUnpaid?.left) checkLeft(storedUnpaid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // ... eller visades igen ur webbläsarens minne, mitt i betalsteget.
  useRestored(() => {
    if (unpaid.current?.left) checkLeft(unpaid.current)
  })
  useEffect(() => {
    paying.current = payBusy
    if (!payment || !unpaid.current || Boolean(unpaid.current.left) === payBusy) return
    if (payBusy) setNotPaid(false)
    keepUnpaid({ ...unpaid.current, left: payBusy || undefined })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payBusy, payment])

  async function submit() {
    fail(null)
    setNotPaid(false)
    const fault = firstFault(guestErrors(guest))
    if (fault) return markFields(fault)
    setBusy(true)
    const request = {
      locationId,
      mode: 'pickup' as const,
      items: lines.map((l) => ({
        menuItemId: l.dish.menuItemId,
        quantity: l.quantity,
        ...(l.picks.length ? { options: l.picks } : {}),
        ...lineExtras(lineNotes[l.key]),
      })),
      name: guest.name.trim(),
      phone: guest.phone.trim(),
      email: guest.email.trim(),
      ...(guest.notes.trim() ? { notes: guest.notes.trim() } : {}),
      ...(pickupAt ? { pickupAt } : {}),
      // SMS och mejl: svenska, annars engelska (API:t har bara de två).
      language: language(currentLang()).messageLanguage,
      acceptTerms: true as const,
      ...(applied ? { discountCode: applied.code } : {}),
      ...(giftCardCode.trim() ? { giftCardCode: giftCardCode.trim() } : {}),
      ...consentFields(guest.consent, config.privacy, marketing),
      embedded: true as const,
    }
    const previous = unpaid.current
    const send = async () => {
      const requestId = requestIds.for(request)
      try {
        const created = await createOrder({
          ...request,
          requestId,
          // Samma id = samma beställning, som då inte får ersätta sig själv.
          ...(previous && previous.requestId !== requestId
            ? { replacesOrderId: previous.orderId, replacesOrderToken: previous.statusToken } : {}),
        })
        unanswered.current = false
        return { requestId, created }
      } catch (err) {
        unanswered.current = requestIds.failed(err)
        throw err
      }
    }
    try {
      // changed_retry: beställningen med det id:t har ändrats, misslyckats eller gått ut. Ett nytt id, en gång.
      const { requestId, created } = await send().catch((err: unknown) => {
        if (err instanceof ApiError && err.message === 'changed_retry') return send()
        throw err
      })
      rememberToken(created.orderId, created.statusToken)
      keepUnpaid({ requestId, orderId: created.orderId, statusToken: created.statusToken, ...placeOf(pickupAt, ordering) })
      if (created.chargedAmount === 0) {
        // Inget kvar att betala. Täckte inte presentkortet allt har ett tidigare försök betalats,
        // kanske med Swish eller Klarna som inte svarat än: statussidan tömmer varukorgen när det är klart.
        done(created, created.giftCard?.debitedOre === created.totalAmount ? 'paid' : 'processing')
        return
      }
      stepMoved.current = true
      setPayStatus({ ready: false, busy: false, paid: false })
      setPayment(created)
      setBusy(false)
    } catch (err) {
      fail(orderErrorMessage(err), isGiftCardError(err) ? 'giftCard' : null)
      if (previous && err instanceof Error && err.message === 'previous_order_paid') {
        keepUnpaid(null)
        setPaidOrderId(previous.orderId)
      }
      if (err instanceof Error && /^discount_/.test(err.message)) setCode(null)
      if (err instanceof Error && ['pickup_time_unavailable', 'ordering_closed', 'ordering_paused'].includes(err.message)) {
        // Tiden har passerat eller köket har stängt eller pausat: hämta läget igen, så att gästen kan välja en ny tid.
        // Den obetalda beställningen har släppt sin plats: tiden kan vara full på riktigt nu.
        if (unpaid.current) keepUnpaid({ ...unpaid.current, slotAt: undefined, pickupAt: undefined })
        const fresh = await getOrdering(locationId).catch(() => null)
        if (fresh && mounted.current) {
          // Vad som serveras kan också ha ändrats: nästa fråga hämtar menyn.
          menuAt.current = 0
          // Bytt till en senare tid sägs det bredvid tiden; "slutat för idag" stämmer då inte.
          if (adopt(fresh)) {
            fail(null)
            whenRef.current?.scrollIntoView?.({ block: 'center' })
          }
        }
      }
      if (err instanceof Error && (err.message === 'menu_item_unavailable' || /^option_/.test(err.message))) {
        // En rätt har gått ut eller stängts av sedan menyn hämtades: hämta om
        // menyn så att rätten försvinner ur varukorgen.
        // Bara när en rätt verkligen plockats bort sägs det; annars gäller
        // den neutrala texten.
        await getPublicMenuWithCategories(locationId)
          .then(({ items: fetched, categories: fresh }) => {
            const items = fetched.filter((d) => servedAt(d, pickupAt, timeZone))
            menuAt.current = Date.now()
            setAllDishes(fetched)
            setCategories(fresh)
            const dishes = new Map(items.map((d) => [d.menuItemId, d]))
            const keep = (key: string) => {
              const { menuItemId, picks } = parseLineKey(key)
              const dish = dishes.get(menuItemId)
              return Boolean(dish && validPicks(dish, picks))
            }
            if (Object.keys(cart).some((key) => !keep(key))) {
              setCart((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => keep(key))))
              // Tillbaka till brickan, så att gästen ser vad som ändrats.
              go('cart')
              fail(MENU_ITEM_REMOVED)
            }
          })
          .catch(() => undefined)
      }
      setBusy(false)
    }
  }

  /**
   * Betald: varukorgen töms och gästen följer beställningen på statussidan.
   * Behandlas betalningen fortfarande ligger varukorgen kvar tills
   * statussidan ser den betald (den tömmer då), så "Försök igen" efter ett
   * nekat betalsätt har kvar maten.
   */
  const done = useCallback((order: OrderCreated, outcome: PayOutcome = 'paid') => {
    // Statussidan följer betalningen nu, så nästa besök här ska inte fråga om den.
    if (unpaid.current) saveUnpaid(locationId, { ...unpaid.current, left: undefined })
    if (outcome === 'paid') {
      clearCart(locationId)
      setLineNotes({})
    }
    navigate(`/bestallning/${encodeURIComponent(order.locationId)}/${encodeURIComponent(order.orderId)}`)
  }, [locationId, navigate])

  const paid = useCallback((outcome: PayOutcome) => {
    if (payment) done(payment, outcome)
  }, [payment, done])

  /** Tillbaka till varukorgen: beställningen som inte betalades går ut av sig själv. */
  function back() {
    stepMoved.current = true
    setCheckout('cart')
    setPayment(null)
    // Tiden har gått medan betalningen var öppen.
    current.current.quiet = false
    void refresh()
  }

  // Summan som betalas: serverns belopp när beställningen finns (minus presentkortet), annars sidans.
  const payTotal = payment ? payment.chargedAmount ?? payment.totalAmount : total
  const gift = payment?.giftCard
  const vat = vatBreakdown(lines.map((l) => ({
    rate: vatRate(Boolean(l.dish.alcohol), 'pickup'),
    total: (applied ? discounted(l.unit, applied.percent) : l.unit) * l.quantity,
  })))
  const place = `Hämtas ${pickupAt ? `${clock(pickupAt, timeZone)} ` : ''}hos ${config.tenant.name}${location.name ? `, ${location.name}` : ''}`
  // Tiden till maten är klar lovas bara medan det går att beställa.
  const prep = open ? ordering?.prepMinutes : undefined
  const ready = pickupAt
    ? <div className="sum-ready"><dt>Hämtas</dt><dd>{clock(pickupAt, timeZone)}</dd></div>
    : prep ? <div className="sum-ready"><dt>Klar ca</dt><dd>{prep} min efter betalning</dd></div> : null
  /** Raden i brickan: så snart som möjligt eller en tid senare i dag. */
  const pickupRow = times.length > 0 && (
    <div className="cart-pickup">
      <span id="order-pickup">Hämtas</span>
      <Select
        value={pickupAt}
        // Felen under fälten står kvar: en ny tid rättar inte dem.
        onChange={(at) => { setError(null); setErrorField(null); setPaidOrderId(null); setMovedTo(''); setWantedAt(at) }}
        aria-labelledby="order-pickup"
        aria-describedby={unservedText ? 'order-unserved' : undefined}
        aria-invalid={unservedText ? true : undefined}
        align="end"
        minListWidth={330}
        options={choices.map((at) => ({
          value: at,
          label: at ? clock(at, timeZone) : `Så snart som möjligt${prep ? ` · ca ${prep} min` : ''}`,
        }))}
      />
    </div>
  )
  // Räknat när svaret kom: en sida som stått öppen får inte byta "öppnar 12:00" mot "sista beställning har passerat".
  const opening = useMemo(() => (ordering?.reason === 'closed' ? openingText(location) : null), [ordering, location])
  const closedText = !ordering || canOrder ? null
    : ordering.open && !ordering.pickup ? 'Avhämtning går inte att beställa online just nu.'
      : opening || closedMessage(ordering, formatPhoneNational(info.phone))

  const closedLine = closedText && `${closedText.replace(/[.!]$/, '')}. Varukorgen ligger kvar.`

  // Stängt eller pausat just nu, men det går att beställa till senare i dag.
  const laterText = ordering && !open && times.length
    ? `${ordering.reason === 'paused' ? 'Köket har fullt upp just nu. ' : ''}Beställ nu och hämta från ${clock(times[0], timeZone)}.`
    : null

  /** Sammanfattningen till höger (och i "Visa beställning" på mobilen). */
  const summary = (
    <>
      <ul className="sum-lines">
        {lines.map(({ key, dish, picks, quantity, unit }) => (
          <li key={key}>
            <Plate src={menuImageUrl(dish.imageKey)} position={menuImagePosition(dish.imageFocus)} name={dish.name} size="sm" />
            <span className="sum-line-text">
              <span className="sum-line-name" translate="no">{dish.name}</span>
              {picks.length > 0 && <span className="sum-line-options">{picks.map((p) => p.choice).join(', ')}</span>}
              <span className="sum-line-qty">{kronor(unit)} × {quantity}</span>
            </span>
            <span className="sum-line-price">{kronor(unit * quantity)}</span>
          </li>
        ))}
      </ul>
      <dl className="sum-rows">
        <div><dt>Delsumma</dt><dd>{kronor(subtotal)}</dd></div>
        {applied && <div><dt>Rabatt {applied.percent} % ({applied.code})</dt><dd>-{kronor(subtotal - total)}</dd></div>}
        {vat.map((v) => <div key={v.rate}><dt>Varav moms {v.rate} %</dt><dd>{kronor(v.vat)}</dd></div>)}
        {gift && <div><dt>Presentkort ****{gift.last4}</dt><dd>-{kronor(gift.debitedOre)}</dd></div>}
        {ready}
      </dl>
      <div className="sum-total"><span>Totalt</span><span>{kronor(payTotal)}</span></div>
    </>
  )

  /** Valen och antalet på raden som ändras. */
  const editing = (key: string) => ({ picks: parseLineKey(key).picks, quantity: cart[key] })

  /** Svaret från servern: under presentkortet när det gäller koden, annars under uppgifterna. */
  const errorNote = error && !tooLarge && (
    <p className="notice error" role="alert" id={ERROR_ID}>
      {error}
      {paidOrderId && (
        <>
          {' '}
          <Link to={`/bestallning/${encodeURIComponent(locationId)}/${encodeURIComponent(paidOrderId)}`}>
            Se din förra beställning
          </Link>
        </>
      )}
    </p>
  )

  const crumbs = <FlowSteps steps={STEPS} current={stepAt} label="Beställning" />

  if (payment || step !== 'cart') {
    const formId = payment ? 'order-pay' : 'order-checkout'
    const title = payment ? 'Betala' : STEP_TITLE[step]
    // Stripe har tagit emot betalningen (betald eller behandlas): ingen knapp, ingen väg tillbaka.
    const payDone = payStatus.paid || Boolean(payStatus.processing)
    const ctaDisabled = payment ? !payStatus.ready || payStatus.busy : !canOrder || busy || tooLarge || Boolean(unservedText)
    const cta = payment
      ? payStatus.busy ? <><span className="spinner" aria-hidden="true" />Betalar…</> : `Betala ${kronor(payTotal)}`
      : busy ? <><span className="spinner" aria-hidden="true" />Skickar beställningen…</> : `Till betalning · ${kronor(total)}`
    return (
      <div className="checkout" ref={headRef}>
        <header className="checkout-bar">
          <span className="checkout-brand">
            {config.tenant.branding.logoUrl && <img src={config.tenant.branding.logoUrl} alt="" width={32} height={32} />}
            <span translate="no">{config.tenant.name}</span>
          </span>
          {crumbs}
        </header>

        <details className="checkout-peek">
          <summary>
            <span>Visa beställning</span>
            <strong>{kronor(payTotal)}</strong>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </summary>
          <div className="checkout-peek-body">{summary}</div>
        </details>

        <div className="checkout-grid">
          <div className="checkout-main">
            {payment
              ? <BackButton className="checkout-back" disabled={payStatus.busy || payDone} onClick={back}>Ändra beställningen</BackButton>
              : <BackButton className="checkout-back" disabled={busy} onClick={() => go('cart')}>Ändra varukorgen</BackButton>}
            <h1 className="checkout-title" ref={titleRef} tabIndex={-1}>{title}</h1>

            {payment ? (
              <>
                <section className="checkout-block" aria-labelledby="checkout-who">
                  <h2 id="checkout-who" className="checkout-sub">Dina uppgifter</h2>
                  <div className="checkout-card checkout-card--facts">
                    <p className="checkout-fact-strong" translate="no">{guest.name}</p>
                    <p translate="no" dir="ltr">{formatPhoneNational(guest.phone)} · {guest.email}</p>
                    <p>{place}{prep && !pickupAt ? ` · klar ca ${prep} min efter betalning` : ''}</p>
                  </div>
                </section>
                <section className="checkout-block" aria-labelledby="checkout-pay">
                  <h2 id="checkout-pay" className="checkout-sub">Betala med</h2>
                  {notPaid && <p className="notice" role="status">{NOT_PAID_TEXT}</p>}
                  <PaymentPanel
                    publishableKey={config.stripe.publishableKey}
                    stripeAccount={payment.stripeAccount ?? ''}
                    clientSecret={payment.clientSecret ?? ''}
                    formId={formId}
                    onStatus={setPayStatus}
                    onPaid={paid}
                    onBack={back}
                    backLabel="Ändra beställningen"
                  />
                  <SecureNote>
                    {`Betalningen sker hos Stripe. Dina betaluppgifter går direkt dit och sparas aldrig hos oss. ${
                      redirectNote(offeredMethods(payment.methods))}`}
                  </SecureNote>
                </section>
              </>
            ) : (
              <form id={formId} className="checkout-form" onSubmit={next} noValidate aria-busy={busy || undefined}>
                <div className="checkout-card checkout-step">
                  {/* Etiketterna och presentkortets div ligger direkt i fältgruppen: sajter hittar presentkortsfältet så. */}
                  <fieldset className="order-fields checkout-details" disabled={busy}>
                    <legend className="sr-only">{STEP_TITLE.details}</legend>
                    <label className="booking-field">
                      <span>Namn</span>
                      <input autoComplete="name" value={guest.name} ref={fieldRef('name')} {...invalid('name')}
                        onChange={(e) => setGuest({ ...guest, name: e.target.value })} />
                    </label>
                    {fieldError('name')}
                    <label className="booking-field">
                      <span>Mobilnummer</span>
                      <span className="field-hint">Vi sms:ar när maten lagas och när den är klar.</span>
                      <PhoneInput value={guest.phone} onChange={(phone) => setGuest({ ...guest, phone })}
                        id={PHONE_ID} {...invalid('phone')} />
                    </label>
                    {fieldError('phone')}
                    <label className="booking-field">
                      <span>E-post</span>
                      <span className="field-hint">Hit skickar vi kvittot.</span>
                      <input type="email" autoComplete="email" value={guest.email} ref={fieldRef('email')}
                        {...invalid('email')} onChange={(e) => setGuest({ ...guest, email: e.target.value })} />
                    </label>
                    {fieldError('email')}

                    {notesOpen || guest.notes ? (
                      <label className="booking-field">
                        <span>Allergier eller önskemål</span>
                        <textarea rows={3} maxLength={NOTES_MAX} value={guest.notes} ref={fieldRef('notes')} autoFocus={!guest.notes}
                          {...invalid('notes')} onChange={(e) => setGuest({ ...guest, notes: e.target.value })} />
                      </label>
                    ) : (
                      <div className="checkout-fold" data-bq-theme="restaurant">
                        <Button variant="secondary" size="sm" onClick={() => setNotesOpen(true)}>Allergier eller önskemål?</Button>
                      </div>
                    )}
                    {fieldError('notes')}
                    <div className="checkout-fold" ref={giftRef}>
                      <Slot id="bestall.checkout.giftcard" props={{ value: giftCardCode, onChange: setGiftCardCode, totalOre: total }} />
                    </div>
                    {errorField === 'giftCard' && errorNote}

                    <div className="checkout-when" ref={whenRef}>
                      {pickupRow || (ready && <dl className="cart-ready">{ready}</dl>)}
                      {lostText && <p className="field-error" role="alert">{lostText}</p>}
                      {unservedText && <p className="field-error" id="order-unserved" role="alert">{unservedText}</p>}
                    </div>

                    <label className="booking-check">
                      <input type="checkbox" checked={guest.accept} ref={fieldRef('accept')} {...invalid('accept')}
                        onChange={(e) => setGuest({ ...guest, accept: e.target.checked })} />
                      <span>
                        Jag förstår att beställningen inte kan ändras efter betalning. Avbryter restaurangen får
                        jag pengarna tillbaka.
                      </span>
                    </label>
                    {fieldError('accept')}
                    <MarketingConsent value={guest.consent} onChange={(consent) => setGuest({ ...guest, consent })} />
                    <details className="checkout-privacy">
                      <summary>
                        Vi använder namn, mobil och e-post till beställningen och kvittot.{' '}
                        <span className="checkout-privacy-more">Läs mer</span>
                      </summary>
                      <GuestDataNotice kind="order" />
                    </details>
                  </fieldset>
                </div>

                {tooLarge && (
                  <p className="notice error" role="alert">
                    Beställningen är för stor för att betalas online (högst {kronor(MAX_ORDER_ORE)}). Minska antalet eller
                    kontakta restaurangen.
                  </p>
                )}
                {errorField !== 'giftCard' && errorNote}

              </form>
            )}
          </div>

          <aside className="checkout-side" aria-label="Din beställning">
            <div className="checkout-side-sum">
              <h2 className="checkout-sub">Din beställning</h2>
              {summary}
            </div>
            {!payDone && (
              <div className="checkout-cta">
                {!payment && closedText && <p className="notice checkout-closed" role="status">{closedLine}</p>}
                <button type="submit" form={formId} disabled={ctaDisabled}
                  className={`btn-primary checkout-next${busy || payStatus.busy ? ' is-busy' : ''}`}>
                  {cta}
                </button>
              </div>
            )}
          </aside>
        </div>
      </div>
    )
  }

  return (
    <>
      <section className="page-head" ref={headRef}>
        <h1>Beställ för avhämtning</h1>
        <p className="page-lede">
          {`Välj, betala här och hämta hos ${config.tenant.name}. Du får ett sms när maten är klar.`}
        </p>
        {crumbs}
      </section>

      {(cancelledOrder || notPaid) && (
        <p className="notice" role="status">
          Betalningen avbröts - inget har dragits. Din varukorg finns kvar.
        </p>
      )}
      {stateError && (
        <p className="notice error" role="alert">
          {stateError}
        </p>
      )}
      {loadError && (
        <div className="notice error notice--stack" role="alert">
          <p>
            Vi kunde inte hämta menyn just nu. Försök igen
            {info.phone ? <>, eller ring {config.tenant.name} på <PhoneLink phone={info.phone} /></> : null}.
          </p>
          <span data-bq-theme="restaurant">
            <Button variant="primary" size="sm" onClick={retryLoad}>Försök igen</Button>
          </span>
        </div>
      )}
      {(closedText ?? laterText ?? (nowOpen || null)) && (
        <p className="notice" role="status">
          {closedText ?? laterText ?? 'Nu går det att beställa.'}
        </p>
      )}
      {ordering?.open && ordering.lastOrderAt && (
        <p className="order-hint">
          {`Sista beställning kl. ${ordering.lastOrderAt}${ordering.prepMinutes ? ` · klar ca ${ordering.prepMinutes} min efter betalning` : ''}`}
        </p>
      )}

      <div className="order-layout">
        <div className="order-menu">
          {menu === null && !loadError && <SkelDishes />}
          {menu && lacksAllergenAnswer(menu) && <p className="allergy-line">Allergi? Fråga oss.</p>}
          {groups.length > 1 && (
            <nav className="chip-rail" aria-label="Kategorier">
              {groups.map((g) => (
                <a key={g.category} className={`chip${shownCategory === g.category ? ' is-active' : ''}`}
                  aria-current={shownCategory === g.category ? 'true' : undefined}
                  href={`#bestall-${g.category}`} onClick={() => setActiveCategory(g.category)}>
                  {g.label}
                  <span className="chip-count">{g.items.length}</span>
                </a>
              ))}
            </nav>
          )}
          {groups.map((group) => (
            <section key={group.category} id={`bestall-${group.category}`} className="menu-section" aria-label={group.label}
              data-category={group.category}>
              <h2 className="menu-section-title">{group.label}</h2>
              <ul className="dish-list">
                {group.items.map((dish) => {
                  const hasOptions = Boolean(dish.options?.length)
                  const quantity = hasOptions ? inCart(dish.menuItemId) : cart[dish.menuItemId] ?? 0
                  const blocked = dish.alcohol
                  const allergens = allergenText(dish.allergens)
                  // Serveras rätten inte vid den valda tiden väljer knappen en tid då den gör det.
                  const at = timeFor(dish)
                  const otherTime = canOrder && at !== pickupAt
                  const when = at ? clock(at, timeZone) : 'nu'
                  return (
                    <li className={`dish dish--order dish--sheet${quantity ? ' is-in-cart' : ''}`} key={dish.menuItemId} data-dish={dish.menuItemId}>
                      <Plate src={menuImageUrl(dish.imageKey)} position={menuImagePosition(dish.imageFocus)} name={dish.name} />
                      <div className="dish-text">
                        <h3 className="dish-name" translate="no">
                          <button type="button" className="dish-open" aria-haspopup="dialog"
                            onClick={(e) => setPicking({ dish, from: e.currentTarget })}>
                            {dish.name}
                          </button>
                        </h3>
                        {dish.description && <p className="dish-desc">{dish.description}</p>}
                        {allergens && <p className="dish-allergens">{allergens}</p>}
                        <span className="dish-price">{hasOptions ? `från ${kronor(ore(dish.price))}` : kronor(ore(dish.price))}</span>
                      </div>
                      <div className="dish-action">
                        {blocked ? (
                          <span className="order-no-pickup">Ej för avhämtning</span>
                        ) : otherTime && !quantity ? (
                          <button type="button" className="btn-secondary dish-time" aria-label={`Hämta ${when} och lägg till ${dish.name}`}
                            onClick={(e) => {
                              if (hasOptions) return setPicking({ dish, from: e.currentTarget })
                              setWantedAt(at)
                              add(dish.menuItemId, e.currentTarget)
                            }}>
                            {`Välj ${when}`}
                          </button>
                        ) : hasOptions ? (
                          <span className="dish-option-action">
                            {quantity > 0 && <span className="dish-option-count">{quantity} i brickan</span>}
                            <button type="button" className="add-btn" disabled={!canOrder}
                              aria-label={`Välj tillval och lägg till ${dish.name}`}
                              onClick={(e) => setPicking({ dish, from: e.currentTarget })}>
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                            </button>
                          </span>
                        ) : quantity === 0 ? (
                          <button type="button" className="add-btn" disabled={!canOrder}
                            aria-label={`Lägg till ${dish.name}`} onClick={(e) => add(dish.menuItemId, e.currentTarget)}>
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                          </button>
                        ) : (
                          <span className="stepper" role="group" aria-label={`Antal ${dish.name}`}>
                            <button type="button" aria-label={`En ${dish.name} mindre`}
                              onClick={() => change(dish.menuItemId, -1)}>
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
                            </button>
                            <span aria-live="polite">{quantity}</span>
                            <button type="button" aria-label={`En ${dish.name} till`}
                              disabled={quantity >= MAX_QUANTITY} onClick={(e) => add(dish.menuItemId, e.currentTarget)}>
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                            </button>
                          </span>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>

        <aside className="order-cart" id="order-cart" ref={cartRef} aria-label="Din beställning">
          <div className="tray-head">
            <h2 className="checkout-title" ref={titleRef} tabIndex={-1}>{STEP_TITLE.cart}</h2>
            <span className="tray-plates" aria-hidden="true" ref={trayRef}>
              {lines.slice(0, 5).map(({ key, dish }) => (
                <Plate key={key} src={menuImageUrl(dish.imageKey)} position={menuImagePosition(dish.imageFocus)} name={dish.name} size="sm" />
              ))}
            </span>
          </div>

          {lines.length === 0 ? (
            <>
            {pickupRow}
            <p className="cart-empty">
              {closedText ? `Brickan är tom. ${closedText}${/[.!]$/.test(closedText) ? '' : '.'}` : 'Brickan är tom. Tryck på + vid en rätt, så hamnar den här.'}
            </p>
            {error && <p className="notice error" role="alert">{error}</p>}
            </>
          ) : (
          <form className="order-form" onSubmit={next} noValidate>
            <div className="checkout-step">
                <ul className="cart-list">
                  {lines.map(({ key, dish, picks, quantity, unit }, i) => (
                    <li key={key} className="cart-line">
                      <span className="cart-item-name">
                        <span translate="no">{dish.name}</span>
                        {picks.length > 0 && <span className="cart-item-options">{picks.map((p) => p.choice).join(', ')}</span>}
                      </span>
                      <span className="stepper" role="group" aria-label={`Antal ${dish.name} i varukorgen`}>
                        <button type="button" aria-label={`En ${dish.name} mindre`} onClick={() => change(key, -1)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
                        </button>
                        <span>{quantity}</span>
                        <button type="button" aria-label={`En ${dish.name} till`}
                          disabled={quantity >= MAX_QUANTITY} onClick={() => change(key, 1)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                        </button>
                      </span>
                      <span className="cart-item-price">{kronor(unit * quantity)}</span>
                      {Boolean(dish.options?.length) && (
                        <button type="button" className="link-button cart-line-edit" aria-label={`Ändra ${dish.name}`}
                          onClick={(e) => { fail(null); setPicking({ dish, from: e.currentTarget, edit: key }) }}>
                          Ändra
                        </button>
                      )}
                      <details className="cart-line-notes">
                        <summary>
                          {[
                            lineNotes[key]?.note && `Önskemål: ${lineNotes[key]?.note}`,
                            lineNotes[key]?.allergy && `Allergi: ${lineNotes[key]?.allergy}`,
                          ].filter(Boolean).join(' · ') || 'Önskemål eller allergi?'}
                        </summary>
                        <label htmlFor={`line-note-${i}`}>Önskemål</label>
                        <input id={`line-note-${i}`} maxLength={LINE_TEXT_MAX} placeholder="Till exempel ingen lök"
                          value={lineNotes[key]?.note ?? ''} onChange={(e) => setLineNote(key, 'note', e.target.value)} />
                        <label htmlFor={`line-allergy-${i}`}>Allergi</label>
                        <input id={`line-allergy-${i}`} maxLength={LINE_TEXT_MAX} placeholder="Till exempel jordnötsallergi"
                          value={lineNotes[key]?.allergy ?? ''} onChange={(e) => setLineNote(key, 'allergy', e.target.value)} />
                      </details>
                    </li>
                  ))}
                </ul>
                {applied && (
                  <div className="cart-discount">
                    <span>Rabatt {applied.percent} % ({applied.code})</span>
                    <span>-{kronor(subtotal - total)}</span>
                  </div>
                )}
                {pickupRow || (ready && <dl className="cart-ready">{ready}</dl>)}
                {lostText && <p className="field-error" role="alert">{lostText}</p>}
                {unservedText && <p className="field-error" id="order-unserved" role="alert">{unservedText}</p>}
                <div className="cart-total">
                  <span>Totalt</span>
                  <span>
                    {applied && <s className="cart-total-before">{kronor(subtotal)}</s>} {kronor(total)}
                  </span>
                </div>
                <p className="cart-note">Priserna inkluderar moms.</p>
                {marketing && (
                  <div className="cart-code">
                    {!codeOpen && !code ? (
                      <button type="button" className="link-button" onClick={() => setCodeOpen(true)}>
                        Har du en rabattkod?
                      </button>
                    ) : code ? (
                      <p className="cart-code-ok" role="status">
                        {belowMin
                          ? `Koden gäller från ${kronor(code.minOrderOre)}. Lägg till för ${kronor(code.minOrderOre - subtotal)} till.`
                          : `Koden ${code.code} ger ${code.percent} % rabatt.`}{' '}
                        <button type="button" className="link-button" onClick={() => { setCode(null); setCodeInput('') }}>
                          Ta bort
                        </button>
                      </p>
                    ) : (
                      <div className="cart-code-row">
                        <label className="sr-only" htmlFor="order-code">Rabattkod</label>
                        <input id="order-code" autoComplete="off" autoCapitalize="characters" placeholder="ABCD-EFGH"
                          value={codeInput} maxLength={12} onChange={(e) => setCodeInput(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void applyCode() } }} />
                        <button type="button" className="btn-secondary" disabled={codeBusy || !codeInput.trim()}
                          onClick={() => void applyCode()}>
                          {codeBusy ? 'Kollar…' : 'Använd'}
                        </button>
                      </div>
                    )}
                    {codeError && <p className="field-hint error" role="alert">{codeError}</p>}
                  </div>
                )}
                {tooLarge && (
                  <p className="notice error" role="alert">
                    Beställningen är för stor för att betalas online (högst {kronor(MAX_ORDER_ORE)}). Minska antalet eller
                    kontakta restaurangen.
                  </p>
                )}
            {error && !tooLarge && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            </div>
            <div className="checkout-actions">
              {closedText && <p className="cart-note">{closedLine}</p>}
              <button type="submit" className="btn-primary checkout-next" disabled={!canOrder || tooLarge || Boolean(unservedText)}>
                Till kassan · {kronor(total)}
              </button>
            </div>
          </form>
          )}
        </aside>
      </div>

      {lines.length > 0 && (
        <a className={`order-mobile-bar${cartInView ? ' is-hidden' : ''}`} href="#order-cart" ref={barRef}
          aria-hidden={cartInView || undefined} tabIndex={cartInView ? -1 : undefined}>
          <span className="order-mobile-bar-count" key={count}>{count}</span>
          <strong>Visa beställning</strong>
          <span className="order-mobile-bar-total">{kronor(total)}</span>
        </a>
      )}

      {sheet.shown && (
        <OptionPicker
          key={sheet.round}
          open={picking !== null}
          dish={sheet.shown.dish}
          {...(sheet.shown.edit ? { saving: true, ...editing(sheet.shown.edit) } : {})}
          canOrder={canOrder}
          closed={closedText ?? stateError ?? (canOrder && timeFor(sheet.shown.dish) !== pickupAt
            ? `Hämtas ${timeFor(sheet.shown.dish) ? clock(timeFor(sheet.shown.dish), timeZone) : 'så snart som möjligt'}, då rätten serveras.`
            : null)}
          onClose={() => setPicking(null)}
          onSubmit={(picks, quantity) => {
            const { dish, from, edit } = sheet.shown!
            setPicking(null)
            const key = lineKey(dish.menuItemId, picks)
            if (edit) saveLine(edit, key, quantity)
            else {
              setWantedAt(timeFor(dish))
              add(key, from, quantity)
            }
          }}
        />
      )}
    </>
  )
}
