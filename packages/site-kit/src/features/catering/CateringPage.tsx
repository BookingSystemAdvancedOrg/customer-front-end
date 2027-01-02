import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Button } from '@booqy/brand'
import { ApiError, isApiConfigured } from '../../shared/api'
import { useSite } from '../../shared/SiteContext'
import { useKeepTerms } from '../../shared/lang/LanguageContext'
import { useRequestId } from '../../shared/requestId'
import { useLocationInfo } from '../../shared/useLocationInfo'
import { PhoneLink } from '../../shared/PhoneLink'
import { PhoneInput } from '../../shared/PhoneInput'
import { formatPhoneNational } from '../../shared/phone'
import { normalizePhone, validEmail } from '../boka/bookingApi'
import { DEFAULT_CATEGORIES, getPublicMenuWithCategories, groupByCategory, menuImagePosition, menuImageUrl } from '../meny/menuApi'
import type { MenuCategoryEntry } from '../meny/menuApi'
import { useStickyCart } from '../../shared/useStickyCart'
import type { PublicMenuItem } from '../meny/menuApi'
import {
  ALLERGEN_LABEL,
  DIETARY_LABEL,
  createRequest,
  errorField,
  errorMessage,
  firstDate,
  getCateringMenu,
  getQuote,
  getSettings,
  getTiers,
  kronor,
  nextTier,
  rememberToken,
  splitPortions,
} from './cateringApi'
import type { CateringDish, CateringMenu, CateringSettings, EquipmentReturn, Quote, QuoteInput, Tier } from './cateringApi'
import { FlowSteps } from '../../shared/FlowSteps'
import { GuestDataNotice } from '../../shared/GuestDataNotice'
import { MarketingConsent, NO_CONSENT, consentFields } from '../../shared/MarketingConsent'
import type { ConsentChoice } from '../../shared/MarketingConsent'
import { DateInput, TimeInput, formatDate } from '../../shared/DateInput'
import { StickyBar, glideTo } from '../../shared/StickyBar'
import { SkelCard } from '../../shared/Skeleton'
import { Plate } from '../../shared/Plate'
import { DishSheet } from '../../shared/DishSheet'
import { CateringLines, CateringTotals } from './CateringTotals'

const RESEND_TEXT = 'Förfrågan ändrades sedan förra försöket. Tryck på Skicka förfrågan igen.'
const STEPS = [{ label: 'Meny' }, { label: 'Leverans' }, { label: 'Uppgifter' }, { label: 'Skicka' }]
/** Väntetid efter senaste ändringen innan priset hämtas på nytt. */
export const QUOTE_DEBOUNCE_MS = 350

interface Form {
  customerType: 'private' | 'company'
  name: string
  email: string
  phone: string
  companyName: string
  orgNumber: string
  invoiceReference: string
  signatoryName: string
  signatoryRole: string
  signatoryAuthority: boolean
  deliveryDate: string
  /** Gästen har själv valt datumet: då flyttas det aldrig, bara det förifyllda gör det. */
  dateChosen: boolean
  deliveryTime: string
  fulfilment: 'pickup' | 'delivery'
  /** Inget förvalt: gästen väljer själv (avgiften ska vara ett aktivt val). */
  equipmentReturn: EquipmentReturn | ''
  street: string
  postalCode: string
  city: string
  guests: string
  notes: string
  consent: ConsentChoice
}

const EMPTY: Form = {
  customerType: 'private', name: '', email: '', phone: '', companyName: '', orgNumber: '', invoiceReference: '',
  signatoryName: '', signatoryRole: '', signatoryAuthority: false,
  deliveryDate: '', dateChosen: false, deliveryTime: '12:00', fulfilment: 'delivery', equipmentReturn: '', street: '', postalCode: '',
  city: '', guests: '', notes: '', consent: NO_CONSENT,
}

const addressComplete = (f: Form) => Boolean(f.street.trim() && /^\d{3} ?\d{2}$/.test(f.postalCode.trim()) && f.city.trim())

/**
 * Fältet som ska markeras och få fokus (null när inget enskilt fält är fel):
 * ett fält i formuläret, 'split' (brytaren) eller 'percent' (alla
 * procentrutor; fokus på den första).
 */
type FieldKey = keyof Form | 'split' | 'percent' | null
const ERROR_ID = 'catering-error'
const errorId = (key: string) => `catering-error-${key}`
type Errors = Partial<Record<keyof Form | 'split' | 'percent' | 'choice', string>>
const SHEET_QTY_ID = 'catering-sheet-qty'
const SPLIT_LEFT_ID = 'catering-split-left'
/** Minuter Leverans måste ligga fram i tiden när den är i dag (som servern). */
const MIN_MINUTES_AHEAD = 60

const percentId = (id: string) => `catering-percent-${id.slice(2)}`

/** Klockan i Stockholm i minuter sedan midnatt. */
function stockholmMinutes(now: Date): number {
  const [h, m] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23' }).format(now).split(':').map(Number)
  return h * 60 + m
}

/** Portioner som heltal i procent (största rest): tillsammans exakt 100, varje rätt minst 1. */
function toPercents(weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0)
  const exact = weights.map((w) => (w * 100) / total)
  const out = exact.map((e) => Math.max(1, Math.floor(e)))
  let left = 100 - out.reduce((a, b) => a + b, 0)
  const order = exact.map((_, i) => i).sort((a, b) => (exact[b] % 1) - (exact[a] % 1) || a - b)
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]] += 1
  for (; left < 0; left++) out[out.indexOf(Math.max(...out))] -= 1
  return out
}

interface Split {
  on: boolean
  /** Antal rätter med en andel, och hur mycket som är fördelat. */
  count: number
  sum: number
}

/** Felet för ett valt datum som ligger före prisförslagets tidigaste dag. */
const tooEarlyText = (earliest: string, guests: number) =>
  `För ${guests} gäster är tidigaste dagen ${dayText(earliest)}. Välj ett nytt datum.`

/** "tisdag 8 december" (översätts med meningen runt om). */
function dayText(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('sv-SE',
    { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Stockholm' })
}

function check(form: Form, guests: number, minGuests: number, chosen: number, dates: { min: string; max: string; tooEarly: string | null },
  split: Split, now: Date = new Date()): { field: FieldKey; message: string }[] {
  const found: { field: FieldKey; message: string }[] = []
  const fail = (field: FieldKey, message: string) => found.push({ field, message })
  if (!guests) fail('guests', 'Fyll i antal gäster.')
  else if (guests < minGuests) fail('guests', `Minst ${minGuests} gäster.`)
  if (split.on && split.count === 0) fail('split', 'Välj minst en rätt att fördela, eller stäng av Fördela mängden.')
  else if (chosen === 0) fail(null, 'Välj minst ett paket eller en rätt.')
  else if (split.on && split.sum !== 100) fail('percent', `Procenten ska bli 100 tillsammans. Nu är det ${split.sum} %.`)
  if (!form.deliveryDate) fail('deliveryDate', `Välj ett datum mellan ${formatDate(dates.min)} och ${formatDate(dates.max)}.`)
  else if (dates.tooEarly) fail('deliveryDate', dates.tooEarly)
  // Utan prisförslag finns ingen tidigaste dag att jämföra med: ett passerat datum stoppas ändå.
  else if (form.deliveryDate < firstDate(0, now)) {
    fail('deliveryDate', `Välj ett datum mellan ${formatDate(dates.min)} och ${formatDate(dates.max)}.`)
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.deliveryTime)) fail('deliveryTime', 'Välj en tid.')
  else if (form.deliveryDate === firstDate(0, now)) {
    const [h, m] = form.deliveryTime.split(':').map(Number)
    if (h * 60 + m < stockholmMinutes(now) + MIN_MINUTES_AHEAD) {
      fail('deliveryTime', 'Välj en tid som är minst en timme fram i tiden.')
    }
  }
  if (form.fulfilment === 'delivery') {
    if (!form.street.trim()) fail('street', 'Fyll i gatuadressen.')
    if (!/^\d{3} ?\d{2}$/.test(form.postalCode.trim())) fail('postalCode', 'Fyll i postnumret (fem siffror).')
    if (!form.city.trim()) fail('city', 'Fyll i orten.')
  }
  if (!form.equipmentReturn) fail('equipmentReturn', 'Välj hur fat och utrustning lämnas tillbaka.')
  if (!form.name.trim()) fail('name', 'Fyll i ditt namn.')
  if (!validEmail(form.email)) fail('email', 'Fyll i en giltig e-postadress - offerten skickas dit.')
  if (!normalizePhone(form.phone)) fail('phone', 'Fyll i ett giltigt mobilnummer, t.ex. 070-123 45 67.')
  if (form.customerType === 'company') {
    if (!form.companyName.trim()) fail('companyName', 'Fyll i företagets namn.')
    if (!/^\d{6}-?\d{4}$/.test(form.orgNumber.trim())) fail('orgNumber', 'Fyll i organisationsnummer (NNNNNN-NNNN).')
    if (!form.signatoryName.trim()) fail('signatoryName', 'Fyll i vem som signerar för företaget.')
    if (!form.signatoryRole.trim()) fail('signatoryRole', 'Fyll i rollen för den som signerar.')
    if (!form.signatoryAuthority) fail('signatoryAuthority', 'Bekräfta att den som signerar får teckna avtal för företaget.')
  }
  return found
}

function Tags({ allergens, dietary }: { allergens?: string[]; dietary?: string[] }) {
  if (!allergens?.length && !dietary?.length) return null
  return (
    <p className="dish-tags">
      {dietary?.map((d) => <span key={d} className="dish-tag">{DIETARY_LABEL[d] ?? d}</span>)}
      {allergens?.length ? <span className="dish-allergens">Innehåller {allergens.map((a) => ALLERGEN_LABEL[a] ?? a).join(', ')}</span> : null}
    </p>
  )
}

/**
 * Cateringkalkylen: gästen anger antal gäster, väljer paket (antal gäster)
 * och rätter (portioner, eller med "Fördela mängden" en andel i procent),
 * Leverans (datum och tid), avhämtning eller leverans och sina uppgifter,
 * och skickar en förfrågan. Priset räknas alltid av servern (getQuote) och
 * visas bara som tre summor (pris exkl. moms, moms, totalt): aldrig ett pris
 * per rätt (D4). Restaurangen svarar med en offert som gästen signerar först
 * och restaurangen sedan (CateringRequestPage).
 *
 * Innan restaurangen har lagt upp en cateringmeny visas den vanliga menyns
 * rätter (utan pris), som tidigare.
 */
export default function CateringPage() {
  const cartRef = useStickyCart<HTMLElement>()
  const [cartEl, setCartEl] = useState<HTMLElement | null>(null)
  const cart = useCallback((el: HTMLElement | null) => {
    cartRef(el)
    setCartEl(el)
  }, [cartRef])
  const { config, location } = useSite()
  const navigate = useNavigate()
  const locationId = location.locationId
  const [settings, setSettings] = useState<CateringSettings | null>(null)
  const [tiers, setTiers] = useState<Tier[]>([])
  const [cateringMenu, setCateringMenu] = useState<CateringMenu>({ dishes: [], packages: [] })
  const [legacyMenu, setLegacyMenu] = useState<PublicMenuItem[]>([])
  useKeepTerms([
    ...cateringMenu.dishes.map((d) => d.name),
    ...cateringMenu.packages.map((p) => p.name),
    ...legacyMenu.map((d) => d.name),
  ])
  const [legacyCategories, setLegacyCategories] = useState<MenuCategoryEntry[]>(DEFAULT_CATEGORIES)
  const info = useLocationInfo()
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  /** "Fördela mängden": andel i procent per rätt (samma id som quantities), av som standard. */
  const [split, setSplit] = useState(false)
  const [percents, setPercents] = useState<Record<string, number>>({})
  const [lastShare, setLastShare] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(EMPTY)
  /** Serverns fel (rutan ovanför knappen) och fältens fel (under fältet). */
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  /** Paket vars antal följer antalet gäster tills gästen ändrar det. */
  const [following, setFollowing] = useState<string[]>([])
  /** Paketets antal medan gästen skriver: ett tomt eller för litet tal får stå tills fältet lämnas. */
  const [typing, setTyping] = useState<{ id: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const requestIds = useRequestId()
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [quoting, setQuoting] = useState(false)
  /** Rätten eller paketet som visas i rutan (samma id som i quantities). */
  const [sheet, setSheet] = useState<string | null>(null)
  // Rutan behåller sin rad medan den spelar utgången.
  const [heldSheet, setHeldSheet] = useState<string | null>(null)
  if (sheet && sheet !== heldSheet) setHeldSheet(sheet)

  useEffect(() => {
    if (!isApiConfigured()) return
    let cancelled = false
    Promise.all([getSettings(locationId), getTiers(locationId),
      getCateringMenu(locationId).catch(() => ({ dishes: [], packages: [] }))])
      .then(async ([s, t, m]) => {
        const full = m.dishes.length || m.packages.length
          ? { items: [], categories: DEFAULT_CATEGORIES }
          // Catering gäller ett senare datum: dagens serveringstider begränsar inte valet.
          : await getPublicMenuWithCategories(locationId, { includeUnavailable: true })
        const legacy = full.items.filter((d) => !d.alcohol)
        if (cancelled) return
        setSettings(s)
        setTiers(t)
        setCateringMenu(m)
        setLegacyMenu(legacy)
        setLegacyCategories(full.categories)
        setForm((f) => ({ ...f, deliveryDate: f.deliveryDate || firstDate(s.advanceDays),
          fulfilment: s.delivery ? 'delivery' : 'pickup' }))
      })
      .catch(() => !cancelled && setLoadError(true))
    return () => {
      cancelled = true
    }
  }, [locationId, attempt])

  /** Felet försvinner när gästen rättar det. */
  const clear = (...keys: (keyof Errors)[]) => {
    setError(null)
    setErrors((e) => (keys.some((k) => e[k]) ? Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k as keyof Errors))) : e))
  }
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    clear(key)
  }
  const phone = info.phone ? formatPhoneNational(info.phone) : undefined
  const minGuests = settings?.minGuests ?? 1
  const guests = Number(form.guests) || 0
  /** Syns direkt under Datum, utan att gästen först trycker på Skicka. */
  const tooEarly = quote?.earliestDate && form.deliveryDate && form.deliveryDate < quote.earliestDate
    // Prisförslagets antal gäster: det nya kan vara ändrat innan nästa förslag har kommit.
    ? tooEarlyText(quote.earliestDate, quote.guests) : null
  const shown: Errors = tooEarly ? { ...errors, deliveryDate: tooEarly } : errors
  /** id, aria-invalid och aria-describedby för ett fält som kan vara fel. */
  const field = (key: keyof Form, hint?: string) => ({
    id: `catering-${key}`,
    'aria-invalid': Boolean(shown[key]) || undefined,
    'aria-describedby': shown[key] ? errorId(key) : hint,
  })
  const fieldError = (key: keyof Errors) => shown[key]
    ? <small className="field-hint error" id={errorId(key)}>{shown[key]}</small> : null
  const dishById = useMemo(() => new Map(cateringMenu.dishes.map((d) => [d.dishId, d])), [cateringMenu])
  const legacyIds = useMemo(() => new Set(legacyMenu.map((d) => d.menuItemId)), [legacyMenu])
  /** Rätternas mängd: portioner, eller andel i procent när mängden är fördelad. */
  const share = (id: string) => (split ? percents[id] : quantities[id]) || 0
  const packages = cateringMenu.packages.map((p) => ({ id: `p:${p.packageId}`, p })).filter(({ id }) => quantities[id] > 0)
  const dishes = cateringMenu.dishes.map((d) => ({ id: `d:${d.dishId}`, d })).filter(({ id }) => share(id) > 0)
  const legacy = [...legacyIds].filter((id) => share(`m:${id}`) > 0)
  const chosenCount = packages.length + dishes.length + legacy.length
  const shareIds = [...dishes.map(({ id }) => id), ...legacy.map((id) => `m:${id}`)]
  const percentSum = split ? shareIds.reduce((sum, id) => sum + (percents[id] || 0), 0) : 0
  const splitDone = !split || (shareIds.length > 0 && percentSum === 100)
  const estimated = split && guests > 0 && percentSum === 100
    ? new Map(splitPortions(guests, shareIds.map((id) => percents[id])).map((n, i) => [shareIds[i], n]))
    : new Map<string, number>()
  const amount = (id: string) => (split ? { percent: percents[id] } : { quantity: quantities[id] })

  const selection: Omit<QuoteInput, 'fulfilment'> | null = guests >= minGuests && chosenCount > 0 && splitDone ? {
    guests,
    ...(split ? { split: true } : {}),
    ...(packages.length ? { packages: packages.map(({ id, p }) => ({ packageId: p.packageId, quantity: quantities[id] })) } : {}),
    ...(dishes.length ? { dishes: dishes.map(({ id, d }) => ({ dishId: d.dishId, ...amount(id) })) } : {}),
    ...(legacy.length ? { items: legacy.map((id) => ({ menuItemId: id, ...amount(`m:${id}`) })) } : {}),
  } : null
  const address = form.fulfilment === 'delivery' && addressComplete(form)
    ? { street: form.street.trim(), postalCode: form.postalCode.trim(), city: form.city.trim() } : undefined
  const quoteInput: QuoteInput | null = selection ? {
    ...selection, fulfilment: form.fulfilment,
    ...(address ? { deliveryAddress: address } : {}),
    ...(form.equipmentReturn ? { equipmentReturn: form.equipmentReturn } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(form.deliveryDate) ? { deliveryDate: form.deliveryDate } : {}),
  } : null
  const quoteKey = quoteInput ? JSON.stringify(quoteInput) : ''

  useEffect(() => {
    if (!quoteKey) {
      setQuote(null)
      setQuoteError(null)
      return
    }
    let cancelled = false
    setQuoting(true)
    const timer = window.setTimeout(() => {
      getQuote(locationId, JSON.parse(quoteKey) as QuoteInput)
        .then((q) => {
          if (cancelled) return
          setQuote(q)
          setQuoteError(null)
          setForm((f) => (!f.dateChosen && f.deliveryDate && f.deliveryDate < q.earliestDate ? { ...f, deliveryDate: q.earliestDate } : f))
        })
        .catch((err: unknown) => {
          if (cancelled) return
          setQuote(null)
          setQuoteError(errorMessage(err, phone))
        })
        .finally(() => !cancelled && setQuoting(false))
    }, QUOTE_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [locationId, quoteKey, phone])

  const upcoming = nextTier(tiers, guests)
  const minDate = quote?.earliestDate ?? firstDate(settings?.advanceDays ?? 0)
  const maxDate = firstDate(365)
  const stepAt = chosenCount === 0 || guests < minGuests ? 1 : !form.deliveryDate || !form.equipmentReturn ? 2
    : !(form.name.trim() && form.email.trim() && form.phone) ? 3 : 4

  function setQty(id: string, value: number) {
    setQuantities((q) => ({ ...q, [id]: Math.max(0, Math.min(5000, Math.round(value) || 0)) }))
    setFollowing((f) => (f.includes(id) ? f.filter((x) => x !== id) : f))
    clear('choice')
  }

  /** Paketets eget minsta antal (servern kräver inget annat: 5 av 40 gäster kan få ett vegetariskt paket). */
  const packageMin = (id: string) => cateringMenu.packages.find((p) => `p:${p.packageId}` === id)?.minGuests || 1

  /** Välj: paketet får antalet gäster (aldrig under minsta) och följer det tills gästen ändrar. */
  function pickPackage(id: string) {
    const all = guests || Math.max(minGuests, packageMin(id))
    setQuantities((q) => ({ ...q, [id]: Math.max(all, packageMin(id)) }))
    setFollowing((f) => [...f, id])
    if (!guests) set('guests', String(all))
    clear('choice')
  }

  function setGuests(value: string) {
    set('guests', value)
    // Tidigaste dagen beror på antalet gäster.
    clear('deliveryDate')
    const n = Number(value) || 0
    setQuantities((q) => ({ ...q, ...Object.fromEntries(following.map((id) => [id, Math.max(n, packageMin(id))])) }))
  }

  function setPercent(id: string, text: string) {
    const value = Math.min(100, Number(text.replace(/\D/g, '').slice(0, 3)) || 0)
    setPercents((p) => ({ ...p, [id]: value }))
    setLastShare(value > 0 ? id : null)
    clear('percent', 'split', 'choice')
  }

  /** Brytaren: andelarna börjar från de portioner som redan är ifyllda, och tvärtom. */
  function toggleSplit(on: boolean) {
    const ids = [...cateringMenu.dishes.map((d) => `d:${d.dishId}`), ...[...legacyIds].map((id) => `m:${id}`)]
    if (on) {
      const chosen = ids.filter((id) => quantities[id] > 0)
      const total = chosen.reduce((sum, id) => sum + quantities[id], 0)
      const parts = total ? toPercents(chosen.map((id) => quantities[id])) : []
      setPercents(Object.fromEntries(chosen.map((id, i) => [id, parts[i]])))
    } else {
      const chosen = ids.filter((id) => percents[id] > 0)
      const sum = chosen.reduce((s, id) => s + percents[id], 0)
      if (guests > 0 && sum === 100) {
        const parts = splitPortions(guests, chosen.map((id) => percents[id]))
        setQuantities((q) => ({ ...q, ...Object.fromEntries(ids.map((id) => [id, 0])),
          ...Object.fromEntries(chosen.map((id, i) => [id, parts[i]])) }))
      }
    }
    setSplit(on)
    setLastShare(null)
    clear('percent', 'split', 'choice')
  }

  /** "Fördela resten": det som är kvar läggs på den senast ändrade rätten, annars den sista. */
  function fillRest() {
    const left = 100 - percentSum
    const target = lastShare && percents[lastShare] > 0 ? lastShare : shareIds[shareIds.length - 1]
    if (left <= 0 || !target) return
    setPercents((p) => ({ ...p, [target]: (p[target] || 0) + left }))
    clear('percent')
  }

  /** Markera fälten, skriv felet under vart och ett och flytta fokus till det första. */
  function showAt(problems: { field: FieldKey; message: string }[]) {
    setError(null)
    setErrors(Object.fromEntries(problems.map((p) => [p.field ?? 'choice', p.message])))
    const key = problems[0]?.field
    const id = key === 'percent' ? (shareIds[0] ? percentId(shareIds[0]) : 'catering-split') : key ? `catering-${key}` : null
    if (id) document.getElementById(id)?.focus()
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!settings) return
    const problems = check(form, guests, minGuests, chosenCount, { min: minDate, max: maxDate, tooEarly },
      { on: split, count: shareIds.length, sum: percentSum })
      // Leverans och uppgifter syns först när menyn är vald: deras fel väntar tills dess.
      .filter((p) => (chosenCount > 0 && guests >= minGuests) || [null, 'guests', 'split', 'percent'].includes(p.field))
    if (problems.length) {
      showAt(problems)
      return
    }
    setErrors({})
    setError(null)
    if (!form.equipmentReturn || !quoteInput) return
    setBusy(true)
    const request = {
      ...quoteInput,
      customerType: form.customerType,
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      ...(form.customerType === 'company'
        ? { companyName: form.companyName.trim(), orgNumber: form.orgNumber.trim(),
            signatoryName: form.signatoryName.trim(), signatoryRole: form.signatoryRole.trim(),
            signatoryAuthority: true as const,
            ...(form.invoiceReference.trim() ? { invoiceReference: form.invoiceReference.trim() } : {}) }
        : {}),
      deliveryDate: form.deliveryDate,
      deliveryTime: form.deliveryTime,
      equipmentReturn: form.equipmentReturn,
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
      acceptTerms: true as const,
      language: 'sv' as const,
      ...consentFields(form.consent, config.privacy, Boolean(config.tenant.features.marketing)),
    }
    const requestId = requestIds.for(request)
    try {
      const created = await createRequest(locationId, { ...request, requestId })
      rememberToken(created.requestId, created.token)
      navigate(`/catering/${created.locationId}/${created.requestId}?skickad=1`)
    } catch (err) {
      requestIds.failed(err)
      // Servern pekar ut fältet ({"field": "deliveryTime"}): felet visas där.
      const at = errorField(err)
      const key: FieldKey = at === 'split' || at === 'percent' ? (split ? 'percent' : null)
        : at === 'deliveryAddress' ? 'street'
          : at && at in EMPTY ? (at as keyof Form) : null
      const message = err instanceof ApiError && err.message === 'changed_retry' ? RESEND_TEXT : errorMessage(err, phone)
      // Ett fält servern pekar ut får felet; allt annat står i rutan.
      if (key && (key === 'percent' || document.getElementById(`catering-${key}`))) showAt([{ field: key, message }])
      else setError(message)
    } finally {
      setBusy(false)
    }
  }

  if (loadError) {
    // Gästen kan försöka igen direkt, eller ringa restaurangen.
    return (
      <section className="page-hero page-prose catering-load-error" data-bq-theme="restaurant">
        <h1>Catering</h1>
        <p role="alert">
          {`Cateringformuläret kunde inte laddas. Försök igen, eller ring ${info.name}`}
          {info.phone ? <> på <PhoneLink phone={info.phone} /></> : null}.
        </p>
        <Button variant="primary" onClick={() => { setLoadError(false); setAttempt((n) => n + 1) }}>Försök igen</Button>
      </section>
    )
  }
  if (!settings) return <SkelCard label="Hämtar cateringmenyn" lines={6} />
  if (!settings.enabled) {
    return <p className="notice" role="status">{`${config.tenant.name} tar inte emot cateringförfrågningar just nu.`}</p>
  }

  const qtyInput = (id: string, label: string, inputId?: string) => (
    <input
      id={inputId}
      type="number"
      min={0}
      max={5000}
      inputMode="numeric"
      aria-label={inputId ? undefined : label}
      value={quantities[id] || ''}
      placeholder="0"
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setQty(id, Number(e.target.value))}
    />
  )
  /** Andel i procent för en rätt (Fördela mängden). */
  const percentInput = (id: string, name: string, inputId?: string) => {
    const own = inputId ?? percentId(id)
    const bad = Boolean(errors.percent)
    return (
      <span className="catering-percent">
        {!inputId && <label className="sr-only" htmlFor={own}>{`Andel för ${name} (%)`}</label>}
        <input
          id={own}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={3}
          value={percents[id] || ''}
          placeholder="0"
          aria-invalid={bad || undefined}
          aria-describedby={bad ? errorId('percent') : SPLIT_LEFT_ID}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setPercent(id, e.target.value)}
        />
        <span aria-hidden="true">%</span>
      </span>
    )
  }
  /** Rättens fält: portioner, eller andel när mängden är fördelad. */
  const dishInput = (id: string, name: string, inputId?: string) =>
    split ? percentInput(id, name, inputId) : qtyInput(id, `Portioner ${name}`, inputId)
  /** Ungefär så många portioner blir andelen (bara när allt är fördelat). */
  const shareNote = (id: string) => (
    <span className="dish-price catering-share">
      {split && estimated.get(id) ? `≈ ${estimated.get(id)} portioner` : ''}
    </span>
  )
  /** Antal gäster för ett paket: "Välj", sedan en stegare, och "Alla N" när det inte redan är alla. */
  const packageQty = (id: string, name: string, inputId?: string) => {
    const n = quantities[id] ?? 0
    const min = packageMin(id)
    if (!n) {
      return (
        <button type="button" id={inputId} className="btn-secondary catering-pick" aria-label={`Välj ${name}`}
          onClick={(e) => {
            e.stopPropagation()
            // Knappen blir en stegare: fokus stannar där gästen tryckte, på plus.
            const box = e.currentTarget.parentElement
            flushSync(() => pickPackage(id))
            box?.querySelector<HTMLButtonElement>('.catering-stepper [data-more]')?.focus()
          }}>
          Välj
        </button>
      )
    }
    return (
      <span className="catering-stepper" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="btn-secondary" aria-label={n <= min ? `Ta bort ${name}` : `En gäst färre för ${name}`}
          onClick={() => setQty(id, n <= min ? 0 : n - 1)}>−</button>
        <input id={inputId} type="number" min={min} max={5000} inputMode="numeric" aria-label={inputId ? undefined : `Gäster ${name}`}
          value={typing?.id === id ? typing.text : n}
          onChange={(e) => {
            const text = e.target.value
            setTyping({ id, text })
            if (Number(text) > 0) setQty(id, Math.max(min, Number(text)))
          }}
          onBlur={() => {
            if (typing?.id === id && typing.text !== '' && Number(typing.text) <= 0) setQty(id, 0)
            setTyping(null)
          }}
          onKeyDown={(e) => {
            // Enter skriver klart talet, det skickar inte förfrågan.
            if (e.key !== 'Enter') return
            e.preventDefault()
            e.currentTarget.blur()
          }} />
        <button type="button" data-more className="btn-secondary" aria-label={`En gäst till för ${name}`} onClick={() => setQty(id, n + 1)}>+</button>
        {guests >= min && n !== guests && (
          <button
            type="button"
            className="link-button"
            onClick={(e) => {
              // Knappen försvinner när värdet blir alla; fokus stannar på fältet bredvid.
              e.currentTarget.parentElement?.querySelector('input')?.focus()
              setQty(id, guests)
              setFollowing((f) => [...f, id])
            }}
          >
            Alla {guests}
          </button>
        )}
      </span>
    )
  }
  const openButton = (id: string, name: string) => (
    <h3 className="dish-name" translate="no">
      <button type="button" className="dish-open" aria-haspopup="dialog" onClick={() => setSheet(id)}>{name}</button>
    </h3>
  )
  const packageImage = (dishes: CateringDish[]) => dishes.find((d) => menuImageUrl(d.imageKey))
  // Rengöringsavgiften per bleck (äldre API: en fast avgift).
  const perTray = settings.cleaningFeePerTray
  const notCleanedLabel = perTray != null
    ? (perTray > 0 ? `Ej rengjord utrustning (${kronor(perTray * 100)} per bleck)` : 'Ej rengjord utrustning (ingen extra kostnad)')
    : 'Ej rengjord utrustning (rengöringsavgift tillkommer)'
  const notCleanedHint = perTray != null
    ? (perTray > 0 ? 'Ett bleck är en stor form med mat, cirka 14 portioner. Restaurangen räknar antalet.' : '')
    : (settings.cleaningFee ?? 0) > 0 ? kronor((settings.cleaningFee ?? 0) * 100) : ''

  /** Rutan för den valda raden: samma antal (eller andel) som raden, inget pris. */
  function renderSheet() {
    const shown = sheet ?? heldSheet
    if (!shown) return null
    const sheetOpen = sheet !== null
    const [kind, key] = [shown.slice(0, 1), shown.slice(2)]
    const close = () => setSheet(null)
    const done = <button type="button" className="btn-primary dish-sheet-done" onClick={close}>Klar</button>
    if (kind === 'p') {
      const p = cateringMenu.packages.find((x) => x.packageId === key)
      if (!p) return null
      const inside = p.dishIds.map((d) => dishById.get(d)).filter((d) => d !== undefined)
      const photo = packageImage(inside)
      const contents = [p.description, inside.length ? inside.map((d) => d.name).join(', ') : '',
        p.minGuests ? `Från ${p.minGuests} gäster` : ''].filter(Boolean).join('\n')
      return (
        <DishSheet key={shown} open={sheetOpen} name={p.name} description={contents} imageKey={photo?.imageKey} imageFocus={photo?.imageFocus}
          allergens={[...new Set(inside.flatMap((d) => d.allergens ?? []))]} onClose={close}>
          <div className="dish-sheet-qty">
            <label htmlFor={SHEET_QTY_ID}>Gäster</label>
            <span className="catering-qty">{packageQty(shown, p.name, SHEET_QTY_ID)}</span>
          </div>
          {done}
        </DishSheet>
      )
    }
    const d = kind === 'd' ? cateringMenu.dishes.find((x) => x.dishId === key) : undefined
    const m = kind === 'm' ? legacyMenu.find((x) => x.menuItemId === key) : undefined
    const item = d ?? m
    if (!item) return null
    return (
      <DishSheet key={shown} open={sheetOpen} name={item.name} description={item.description} imageKey={item.imageKey}
        imageFocus={item.imageFocus} allergens={item.allergens} dietary={d?.dietary} onClose={close}>
        <div className="dish-sheet-qty">
          <label htmlFor={SHEET_QTY_ID}>{split ? 'Andel (%)' : 'Portioner'}</label>
          <span className="catering-qty">{dishInput(shown, item.name, SHEET_QTY_ID)}</span>
        </div>
        {done}
      </DishSheet>
    )
  }

  return (
    <>
      <section className="page-hero">
        <p className="hero-kicker">Catering</p>
        <h1>Räkna på catering</h1>
        <p className="hero-sub">
          Ange antal gäster, välj meny och se ett uppskattat pris direkt. Du får en offert som du signerar med BankID.
        </p>
        <FlowSteps steps={STEPS} current={stepAt} label="Catering" />
      </section>

      <form className="order-layout" onSubmit={submit} noValidate>
        <div className="order-menu">
          <h2 className="catering-step-title">1. Antal gäster och meny</h2>
          <div className="booking-grid catering-guests">
            <div className="catering-field">
              <label className="booking-field">
                Antal gäster
                <input inputMode="numeric" value={form.guests} {...field('guests', 'catering-guest-hint')}
                  onChange={(e) => setGuests(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              </label>
              {fieldError('guests')}
            </div>
          </div>
          <p className="order-hint" id="catering-guest-hint">
            Minst {minGuests} gäster
            {tiers.length > 0 && ` · rabatt från ${Math.min(...tiers.map((t) => t.fromPortions))} gäster`}
            {' · '}förberedelsetiden beror på antalet gäster
          </p>

          {cateringMenu.packages.length > 0 && (
            <section aria-label="Paket">
              <h2 className="menu-content-title">Paket</h2>
              <p className="order-hint">Välj paket. Ändra antalet om inte alla ska ha det.</p>
              <ul className="dish-list catering-dishes">
                {cateringMenu.packages.map((p) => {
                  const id = `p:${p.packageId}`
                  const inside = p.dishIds.map((d) => dishById.get(d)).filter((d) => d !== undefined)
                  const photo = packageImage(inside)
                  return (
                    <li key={p.packageId} className="dish dish--sheet">
                      <Plate src={menuImageUrl(photo?.imageKey)} position={menuImagePosition(photo?.imageFocus)} name={p.name} />
                      <div className="dish-text">
                        {openButton(id, p.name)}
                        {p.description && <p className="dish-desc">{p.description}</p>}
                        {inside.length > 0 && <p className="dish-desc" translate="no">{inside.map((d) => d.name).join(' · ')}</p>}
                        <Tags allergens={[...new Set(inside.flatMap((d) => d.allergens ?? []))]} />
                        {p.minGuests ? <p className="dish-desc">Från {p.minGuests} gäster</p> : null}
                      </div>
                      <span className="dish-price" />
                      <span className="catering-qty">{packageQty(id, p.name)}</span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {cateringMenu.dishes.length > 0 && (
            <section aria-label="Rätter">
              <h2 className="menu-content-title">{cateringMenu.packages.length ? 'Lägg till rätter' : 'Rätter'}</h2>
              <ul className="dish-list catering-dishes">
                {cateringMenu.dishes.map((d) => (
                  <li key={d.dishId} className="dish dish--sheet">
                    <Plate src={menuImageUrl(d.imageKey)} position={menuImagePosition(d.imageFocus)} name={d.name} />
                    <div className="dish-text">
                      {openButton(`d:${d.dishId}`, d.name)}
                      {d.description && <p className="dish-desc">{d.description}</p>}
                      <Tags allergens={d.allergens} dietary={d.dietary} />
                    </div>
                    {shareNote(`d:${d.dishId}`)}
                    <span className="catering-qty">{dishInput(`d:${d.dishId}`, d.name)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {groupByCategory(legacyMenu, legacyCategories).map((group) => (
            <section key={group.category} aria-label={group.label}>
              <h2 className="menu-content-title">{group.label}</h2>
              <ul className="dish-list catering-dishes">
                {group.items.map((dish) => (
                  <li key={dish.menuItemId} className="dish dish--sheet">
                    <Plate src={menuImageUrl(dish.imageKey)} position={menuImagePosition(dish.imageFocus)} name={dish.name} />
                    <div className="dish-text">
                      {openButton(`m:${dish.menuItemId}`, dish.name)}
                      {dish.description && <p className="dish-desc">{dish.description}</p>}
                    </div>
                    {shareNote(`m:${dish.menuItemId}`)}
                    <span className="catering-qty">{dishInput(`m:${dish.menuItemId}`, dish.name)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {(split || shareIds.length > 1) && (
            <div className="catering-split">
              <label className="catering-switch">
                <input type="checkbox" role="switch" id="catering-split" checked={split}
                  aria-invalid={Boolean(errors.split) || undefined}
                  aria-describedby={errors.split ? errorId('split') : 'catering-split-hint'}
                  onChange={(e) => toggleSplit(e.target.checked)} />
                <span>Fördela mängden (valfritt)</span>
              </label>
              <p className="order-hint" id="catering-split-hint">
                Välj hur stor del av maten varje rätt ska vara. Annars väljer restaurangen.
              </p>
              {fieldError('split')}
            </div>
          )}

          {split && (
            <div className="catering-split-left">
              <p role="status" aria-live="polite" id={SPLIT_LEFT_ID}>
                {percentSum > 100 ? `Du har fördelat ${percentSum - 100} % för mycket.` : `Kvar att fördela: ${100 - percentSum} %`}
              </p>
              <button type="button" className="btn-secondary" disabled={percentSum >= 100 || shareIds.length === 0}
                onClick={fillRest}>
                Fördela resten
              </button>
              {fieldError('percent')}
            </div>
          )}

          {chosenCount === 0 || guests < minGuests ? (
            <p className="notice catering-next" role="status">
              Fyll i antal gäster och välj paket eller rätter ovan - sedan väljer du datum, leverans och dina uppgifter.
            </p>
          ) : (
          <>
          <section className="catering-details" aria-label="Leverans">
            <h2 className="catering-step-title">2. Leverans</h2>
            <fieldset className="catering-when" aria-describedby="catering-when-hint">
              <legend>Leverans</legend>
              <p className="order-hint" id="catering-when-hint">När vill du ha maten?</p>
              <div className="booking-grid">
                <div className="catering-field">
                  <label className="booking-field">
                    Datum
                    <DateInput min={minDate} max={maxDate} keepBeforeMin
                      value={form.deliveryDate} {...field('deliveryDate')}
                      onChange={(e) => {
                        set('deliveryDate', e.target.value)
                        set('dateChosen', true)
                      }} />
                  </label>
                  {fieldError('deliveryDate')}
                </div>
                <div className="catering-field">
                  <label className="booking-field">
                    Tid
                    <TimeInput value={form.deliveryTime} {...field('deliveryTime')} onChange={(e) => set('deliveryTime', e.target.value)} />
                  </label>
                  {fieldError('deliveryTime')}
                </div>
              </div>
              {quote?.earliestDate && !tooEarly && (
                <p className="order-hint">{`Tidigast ${dayText(quote.earliestDate)} för ${quote.guests} gäster.`}</p>
              )}
            </fieldset>
            {settings.pickup && settings.delivery && (
              <div className="segmented" role="radiogroup" aria-label="Hur maten kommer till er">
                {(['delivery', 'pickup'] as const).map((v) => (
                  <label key={v} className={form.fulfilment === v ? 'on' : ''}>
                    <input type="radio" name="fulfilment" checked={form.fulfilment === v}
                      onChange={() => set('fulfilment', v)} />
                    {v === 'delivery' ? 'Levereras till en adress' : 'Hämtas hos restaurangen'}
                  </label>
                ))}
              </div>
            )}
            {form.fulfilment === 'delivery' && (
              <>
                <div className="booking-grid">
                  <div className="catering-field">
                    <label className="booking-field">
                      Gatuadress
                      <input autoComplete="street-address" value={form.street} {...field('street')} onChange={(e) => set('street', e.target.value)} />
                    </label>
                    {fieldError('street')}
                  </div>
                  <div className="catering-field">
                    <label className="booking-field">
                      Postnummer
                      <input autoComplete="postal-code" inputMode="numeric" value={form.postalCode} {...field('postalCode')}
                        onChange={(e) => set('postalCode', e.target.value)} />
                    </label>
                    {fieldError('postalCode')}
                  </div>
                  <div className="catering-field">
                    <label className="booking-field">
                      Ort
                      <input autoComplete="address-level2" value={form.city} {...field('city')} onChange={(e) => set('city', e.target.value)} />
                    </label>
                    {fieldError('city')}
                  </div>
                </div>
                <p className="order-hint">Leveranspriset räknas på vägavståndet från restaurangen.</p>
              </>
            )}
            <fieldset className="equipment-return">
              <legend>Hur lämnas fat och utrustning tillbaka?</legend>
              {(['cleaned', 'not_cleaned'] as const).map((v, i) => (
                <label key={v} className={`booking-check${form.equipmentReturn === v ? ' on' : ''}`}>
                  <input type="radio" name="equipmentReturn" value={v} checked={form.equipmentReturn === v}
                    {...(i === 0 ? field('equipmentReturn') : { 'aria-invalid': Boolean(errors.equipmentReturn) || undefined })}
                    onChange={() => set('equipmentReturn', v)} />
                  <span>
                    {v === 'cleaned' ? 'Rengjord utrustning (ingen extra kostnad)' : notCleanedLabel}
                    {v === 'not_cleaned' && notCleanedHint && (
                      <span className={`equipment-return-fee${perTray != null ? ' equipment-return-hint' : ''}`}>{notCleanedHint}</span>
                    )}
                  </span>
                </label>
              ))}
              {fieldError('equipmentReturn')}
            </fieldset>
          </section>

          <section className="catering-details" aria-label="Dina uppgifter">
            <h2 className="catering-step-title">3. Dina uppgifter</h2>
            <div className="segmented" role="radiogroup" aria-label="Beställare">
              <label className={form.customerType === 'private' ? 'on' : ''}>
                <input type="radio" name="customerType" checked={form.customerType === 'private'}
                  onChange={() => set('customerType', 'private')} />
                Privatperson
              </label>
              <label className={form.customerType === 'company' ? 'on' : ''}>
                <input type="radio" name="customerType" checked={form.customerType === 'company'}
                  onChange={() => set('customerType', 'company')} />
                Företag
              </label>
            </div>
            <p className="cell-muted">
              {form.customerType === 'private'
                ? 'Du betalar online här på sidan när både du och restaurangen har signerat offerten.'
                : 'Ni får en faktura. I offerten står det vilken dag den ska vara betald senast.'}
            </p>
            <div className="booking-grid">
              {form.customerType === 'company' && (
                <>
                  <div className="catering-field">
                    <label className="booking-field">
                      Företag
                      <input autoComplete="organization" value={form.companyName} {...field('companyName')} onChange={(e) => set('companyName', e.target.value)} />
                    </label>
                    {fieldError('companyName')}
                  </div>
                  <div className="catering-field">
                    <label className="booking-field">
                      Organisationsnummer
                      <input placeholder="556677-8899" value={form.orgNumber} {...field('orgNumber')} onChange={(e) => set('orgNumber', e.target.value)} />
                    </label>
                    {fieldError('orgNumber')}
                  </div>
                  <label className="booking-field">
                    Fakturareferens (valfritt)
                    <input value={form.invoiceReference} onChange={(e) => set('invoiceReference', e.target.value)} />
                  </label>
                  <div className="catering-field">
                    <label className="booking-field">
                      Den som signerar
                      <input autoComplete="name" value={form.signatoryName} {...field('signatoryName')} onChange={(e) => set('signatoryName', e.target.value)} />
                    </label>
                    {fieldError('signatoryName')}
                  </div>
                  <div className="catering-field">
                    <label className="booking-field">
                      Roll (t.ex. VD, inköpare)
                      <input autoComplete="organization-title" value={form.signatoryRole} {...field('signatoryRole')}
                        onChange={(e) => set('signatoryRole', e.target.value)} />
                    </label>
                    {fieldError('signatoryRole')}
                  </div>
                  <label className="booking-check booking-field--wide">
                    <input type="checkbox" checked={form.signatoryAuthority} {...field('signatoryAuthority')}
                      onChange={(e) => set('signatoryAuthority', e.target.checked)} />
                    <span>Jag intygar att den som signerar har rätt att teckna avtal för företaget.</span>
                  </label>
                  {fieldError('signatoryAuthority')}
                </>
              )}
              <div className="catering-field">
                <label className="booking-field">
                  {form.customerType === 'company' ? 'Kontaktperson' : 'Namn'}
                  <input autoComplete="name" value={form.name} {...field('name')} onChange={(e) => set('name', e.target.value)} />
                    </label>
                {fieldError('name')}
              </div>
              <div className="catering-field">
                <label className="booking-field">
                  E-post
                  <input type="email" autoComplete="email" value={form.email} {...field('email')} onChange={(e) => set('email', e.target.value)} />
                    </label>
                {fieldError('email')}
              </div>
              <div className="catering-field">
                <label className="booking-field">
                  Mobilnummer
                  <PhoneInput value={form.phone} {...field('phone')} onChange={(v) => set('phone', v)} />
                    </label>
                {fieldError('phone')}
              </div>
              <label className="booking-field booking-field--wide">
                Önskemål, allergier, servering (valfritt)
                <textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
              </label>
            </div>
          </section>
          </>
          )}
        </div>

        <aside className="order-cart" ref={cart} tabIndex={-1} aria-label="Kalkyl" aria-busy={quoting}>
          <h2>Kalkyl{guests > 0 && ` · ${guests} gäster`}</h2>
          {!quote ? (
            <p className="cart-empty" role="status">
              {quoteError ?? (selection ? 'Räknar…'
                : split && guests >= minGuests && shareIds.length > 0
                  ? `Fördela 100 % mellan rätterna för att se priset. Kvar: ${100 - percentSum} %.`
                  : `Fyll i antal gäster (minst ${minGuests}) och välj paket eller rätter.`)}
            </p>
          ) : (
            <>
              <CateringLines lines={quote.lines} stale={quoting} />
              <CateringTotals totals={quote} estimate
                delivery={form.fulfilment === 'delivery' ? {
                  label: !address ? 'Leverans räknas på adressen'
                    : `Leveransavgift${quote.distanceKm != null ? ` (${String(quote.distanceKm).replace('.', ',')} km)` : ''}`,
                  value: !address ? '' : quote.deliveryFeeManual ? 'Sätts i offerten' : kronor(quote.deliveryFee),
                } : null} />
              {quoteError && <p className="notice error" role="alert">{quoteError}</p>}
            </>
          )}
          {upcoming && guests >= minGuests && (
            <p className="cart-note">
              {`${upcoming.fromPortions - guests} gäster till ger ${upcoming.discountPercent} % rabatt.`}
            </p>
          )}
          <p className="cart-note catering-estimate">Uppskattat pris, bindande först när offerten signerats.</p>
          <MarketingConsent value={form.consent} onChange={(v) => set('consent', v)} />
          <GuestDataNotice kind="catering" />
          {fieldError('choice')}
          {error && <p className="notice error" role="alert" id={ERROR_ID}>{error}</p>}
          <button type="submit" className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={busy}>
            {busy ? <><span className="spinner" aria-hidden="true" />Skickar förfrågan…</> : 'Skicka förfrågan'}
          </button>
        </aside>
      </form>
      {quote && (
        <StickyBar targets={[cartEl]} max={1073}>
          <p><strong>{`${quote.guests} gäster · ca ${kronor(quote.total)}`}</strong></p>
          <button type="button" className="btn-primary" onClick={() => glideTo(cartEl)}>Till förfrågan</button>
        </StickyBar>
      )}
      {renderSheet()}
    </>
  )
}
