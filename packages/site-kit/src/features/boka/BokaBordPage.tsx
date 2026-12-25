import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useSite } from '../../shared/SiteContext'
import { SkelTimes } from '../../shared/Skeleton'
import { Slot } from '../../shared/slots'
import { openStatus } from '../../shared/locationApi'
import { PhoneInput } from '../../shared/PhoneInput'
import { useLocationInfo } from '../../shared/useLocationInfo'
import AddToCalendar from '../../shared/AddToCalendar'
import { bookingEvent, restaurantName, timeSpan } from '../../shared/calendar'
import {
  EMAIL_MAX,
  NAME_MAX,
  NOTES_MAX,
  bookableDates,
  closedDay,
  nextOpenDate,
  HOLD_EXPIRED_TEXT,
  bookingErrorMessage,
  createReservation,
  dayMessage,
  formatDate,
  formatShortDate,
  getAvailability,
  holdTables,
  lengthText,
  manageLink,
  needsCard,
  normalizePhone,
  releaseHold,
  staleSelection,
  tableReasonText,
  todayIn,
  validEmail,
} from './bookingApi'
import type { Availability, AvailabilitySlot, GuestReservation, TableHold, TableOption, TableUnavailable } from './bookingApi'
import { CardNeeded, cardLine, GuaranteeConfirmation, GuaranteeNotice, GuaranteeStep } from './GuaranteeStep'
import { ApiError } from '../../shared/api'
import { DateTiles, HoldBanner, LargerPartyNote, NoTimes, PartyStepper, TablePlan, TimePills } from './BookingPicker'
import { bestOption, sameTables, useFloors, useTableLabels } from './pickerState'
import { PICK_EFFECT_MS, playPickEffect } from './pickEffect'
import { tableNames, tableTitle } from './tableNames'
import { glideTo, prefersReducedMotion } from '../../shared/glide'
import { FlowSteps } from '../../shared/FlowSteps'
import { persons } from '../../shared/bookingTerms'
import { currentLang, language } from '../../shared/lang/languages'
import { useLanguage } from '../../shared/lang/LanguageContext'
import { Celebrate } from '../../shared/Celebrate'
import { GuestDataNotice } from '../../shared/GuestDataNotice'
import { MarketingConsent, NO_CONSENT, consentFields } from '../../shared/MarketingConsent'
import type { ConsentChoice } from '../../shared/MarketingConsent'
import { PhoneLink } from '../../shared/PhoneLink'
import { formatPhoneNational } from '../../shared/phone'
import { BookingStep } from './BookingStep'

const DEFAULT_MAX_PARTY = 12
/** Hur ofta lediga tider hämtas om medan gästen väljer (tider inom 30
 * minuter försvinner ur listan när klockan går). */
export const SLOTS_REFRESH_MS = 60_000

interface Guest {
  name: string
  email: string
  phone: string
  notes: string
  consent: ConsentChoice
  acceptTerms: boolean
}

const EMPTY_GUEST: Guest = {
  name: '', email: '', phone: '', notes: '', consent: NO_CONSENT, acceptTerms: false,
}

type GuestField = 'name' | 'email' | 'phone' | 'acceptTerms'

type GuestErrors = Partial<Record<GuestField, string>>

/** Alla fel på en gång, i fältens ordning. */
function guestErrors(g: Guest): GuestErrors {
  const errors: GuestErrors = {}
  if (!g.name.trim()) errors.name = 'Fyll i ditt namn.'
  if (!validEmail(g.email)) errors.email = 'Skriv e-posten så här: namn@exempel.se.'
  if (!normalizePhone(g.phone)) errors.phone = 'Skriv numret så här: 070-123 45 67.'
  if (!g.acceptTerms) errors.acceptTerms = 'Godkänn bokningsvillkoren.'
  return errors
}

export const HOLD_LET_GO_TEXT = 'Bordet hålls inte längre åt dig. Bekräfta det igen, dina uppgifter är kvar.'

/** Stämmer mediafrågan? Utan matchMedia (tester, gamla webbvyer) räknas skärmen som smal. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener?.('change', changed)
      return () => list?.removeEventListener?.('change', changed)
    },
    () => Boolean(window.matchMedia?.(query).matches),
  )
}


/**
 * Boka bord: datum och sällskap -> tid -> bord på planritningen -> dina
 * uppgifter -> bekräftelse. Lediga tider och bord kommer från
 * GET /availability?partySize= (samma regler som backend kontrollerar vid
 * bokningen): varje tid listar bara bord - eller restaurangens
 * bordskombinationer - som passar sällskapet, så gästen väljer bland dem.
 * Bokningen görs med POST /reservations. Hann någon annan ta bordet får
 * gästen välja igen med uppdaterad ledighet.
 *
 * Avvikande dagar (stängt, andra tider, ingen onlinebokning) förklaras vid
 * tiderna och syns i datumlistan. Säkerhetskontrollen (AWS WAF) sköts i
 * bakgrunden av shared/api.ts, utan någon ruta att klicka i.
 *
 * Kortgaranti: kräver platsen kort för sällskapets storlek visas villkoren
 * innan gästen bokar, och efter bokningen (status "pending") Stripes
 * inbäddade kortformulär. Först när kortet är bekräftat är bordet bokat.
 *
 * Bordet hålls: när gästen bekräftar sina bord (POST /holds, med
 * säkerhetskontrollen) är de spärrade för alla andra i 15 minuter medan
 * uppgifterna - och kortet - fylls i. En nedräkning visas. Går tiden ut
 * släpps borden (DELETE /holds/{id}; servern släpper dem ändå själv) och
 * gästen börjar om från början med allt nollställt. "Byt bord" släpper
 * dem direkt, liksom att lämna sidan.
 */
export default function BokaBordPage() {
  const { config, location } = useSite()
  const { intlLocale } = useLanguage()
  const info = useLocationInfo()
  const enabled = config.tenant.features.reservations
  const maxParty = location.maxPartySizeOnline || DEFAULT_MAX_PARTY
  const today = todayIn(location.timezone)
  const dates = useMemo(() => bookableDates(today), [today])

  const hours = location.businessHours ?? {}
  // Kön gäller bord i dag: bara när dagens datum är valt och restaurangen är öppen eller öppnar senare i dag.
  const status = openStatus(hours, location.specialDays, location.timezone || undefined)
  const queueOpen = status.open || /^Öppnar \d/.test(status.text)
  // Har restaurangen stängt i dag börjar väljaren på nästa öppna dag.
  const firstDate =
    (closedDay(hours, location.specialDays, today) && nextOpenDate(dates, today, hours, location.specialDays)) || today

  const [partySize, setPartySize] = useState(2)
  const [date, setDate] = useState(firstDate)
  /** Gästen har rört dag eller sällskap: då räknas första steget som klart. */
  const [touched, setTouched] = useState(false)
  // Hämta om: efter en nekad bokning (refresh) och varje minut (tick). Listan
  // som visas ligger kvar under tiden - bara en ny dag visar "Hämtar…".
  const [refresh, setRefresh] = useState(0)
  const [tick, setTick] = useState(0)
  const slotsKey = `${location.locationId}|${date}|${partySize}`
  const [fetched, setFetched] = useState<{
    key: string
    availability: Availability | null
    error: string | null
    /** Felet var tillfälligt (nätet, servern): visa Försök igen. */
    retry?: boolean
  } | null>(null)
  const current = fetched?.key === slotsKey ? fetched : null
  const availability = current?.availability ?? null
  const slotsError = current?.error ?? null
  const slotsRetry = Boolean(current?.retry)
  const loadingSlots = enabled && current === null
  const [startTime, setStartTime] = useState<string | null>(null)
  // Det valda bordet - eller den valda bordskombinationen - för tiden.
  const [option, setOption] = useState<TableOption | null>(null)
  const selected = useMemo(() => new Set(option?.tableIds ?? []), [option])
  // Förklaring när en vald tid eller ett valt bord försvann vid en omhämtning.
  const [slotNotice, setSlotNotice] = useState<{ step: 'time' | 'tables'; text: string } | null>(null)
  // Förklaringen när gästen trycker på ett bord som inte går att välja.
  const [tableInfo, setTableInfo] = useState<string | null>(null)
  // 3D först: det är så gästen känner igen lokalen. 2D finns kvar en knapp bort.
  const [view, setView] = useState<'2d' | '3d'>('3d')
  const [guest, setGuest] = useState<Guest>(EMPTY_GUEST)
  const [formError, setFormError] = useState<string | null>(null)
  // Felen vid senaste försöket, under sina fält. formError är för servern.
  const [errors, setErrors] = useState<GuestErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [booked, setBooked] = useState<GuestReservation | null>(null)
  const [pending, setPending] = useState<GuestReservation | null>(null)
  // Borden som hålls åt gästen och när tiden går ut (lokal klocka, räknad
  // från svaret - inte från serverns tidsstämpel, så en fel klocka i
  // telefonen inte ger fel nedräkning).
  const [hold, setHold] = useState<TableHold | null>(null)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [holding, setHolding] = useState(false)
  const [restartNotice, setRestartNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const copiedTimer = useRef<number | undefined>(undefined)
  const manageLinkRef = useRef<HTMLAnchorElement>(null)
  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])
  // Gick kopieringen inte visas adressen, markerad, så att gästen kan kopiera den själv.
  useEffect(() => {
    const el = manageLinkRef.current
    const selection = window.getSelection()
    if (!copyFailed || !el || !selection) return
    const range = document.createRange()
    range.selectNodeContents(el)
    selection.removeAllRanges()
    selection.addRange(range)
  }, [copyFailed])
  const secondsLeft = deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000))
  const headRef = useRef<HTMLElement>(null)
  const confirmRef = useRef<HTMLDivElement>(null)
  const confirmButtonRef = useRef<HTMLButtonElement>(null)
  /** Steg 3 ("Ert bord"): hit glider sidan när gästen valt en tid. */
  const choiceRef = useRef<HTMLDivElement>(null)
  /** Bordslistan och planen: klickeffekten letar bord och knappar här. */
  const tablesRef = useRef<HTMLDivElement>(null)
  /** Steg 4:s rubrik: fokus flyttas hit när bordet hålls. */
  const detailsHeadRef = useRef<HTMLHeadingElement>(null)
  /** Satt när borden just blivit hållna: rulla till steg 4 och flytta fokus dit. */
  const justHeld = useRef(false)
  // Från 1024 px är planen framme, från 1200 px står den bredvid valet. Smalare
  // än så öppnar "Välj bord själv" den.
  const planAlways = useMedia('(min-width: 1024px)')
  const wide = useMedia('(min-width: 1200px)')
  const [planOpen, setPlanOpen] = useState(false)
  /** Gästens egen rörelse som sidan ska följa: en tid eller ett bord. Aldrig en omhämtning. */
  const [glide, setGlide] = useState<{ to: 'time' | 'pick' } | null>(null)
  const terms = location.guarantee ?? null
  const cardNeeded = needsCard(terms, partySize, true)

  // Gästens senaste val - läses när en ny lista kommer, utan att varje
  // klick startar en ny hämtning.
  const latest = useRef({ startTime, option })
  useEffect(() => {
    latest.current = { startTime, option }
  })

  // Nollställ allt och börja om (tiden gick ut).
  function restart(text: string) {
    setHold(null)
    setDeadline(null)
    setPending(null)
    setPartySize(2)
    setDate(firstDate)
    setTouched(false)
    setStartTime(null)
    setOption(null)
    setGuest(EMPTY_GUEST)
    setErrors({})
    setFormError(null)
    setSlotNotice(null)
    setRefresh((n) => n + 1)
    setRestartNotice(text)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // Det som släpps om gästen lämnar sidan: bara ett hållet bord som inte
  // blivit en bokning.
  const holdRef = useRef<TableHold | null>(null)
  const expired = useRef(false)
  /** Släppt när sidan lämnades (pagehide), tills gästen är tillbaka. */
  const letGone = useRef(false)
  /** Tillbaka på sidan: rulla till bordet när det visas igen. */
  const returned = useRef(false)
  const onExpire = useRef<() => void>(() => {})
  useEffect(() => {
    holdRef.current = hold && !booked && !pending ? hold : null
    onExpire.current = () => {
      // letGone: redan släppt när sidan lämnades, och gästen är på väg tillbaka (onBack).
      if (expired.current || !hold || letGone.current) return
      expired.current = true
      void releaseHold(location.locationId, hold).catch(() => undefined)
      restart(HOLD_EXPIRED_TEXT)
    }
  })

  // Nedräkningen: en gång i sekunden; vid 0 släpps borden.
  useEffect(() => {
    if (deadline === null) return
    expired.current = false
    const timer = window.setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= deadline) onExpire.current()
    }, 1000)
    return () => window.clearInterval(timer)
  }, [deadline])

  // Släppt när sidan lämnades: kommer gästen tillbaka (sidan sparad av
  // webbläsaren) får bordet bekräftas igen. Uppgifterna ligger kvar.
  const onBack = useRef<() => void>(() => {})
  useEffect(() => {
    onBack.current = () => {
      if (!letGone.current) return
      letGone.current = false
      returned.current = true
      // En nedräkning som gått ut under tiden får inte nollställa uppgifterna.
      expired.current = true
      setHold(null)
      setDeadline(null)
      setFormError(null)
      setSlotNotice({ step: 'tables', text: HOLD_LET_GO_TEXT })
      setRefresh((n) => n + 1)
    }
  })

  // Lämnar gästen sidan släpps borden direkt (annars när tiden gått ut).
  useEffect(() => {
    const letGo = () => {
      const h = holdRef.current
      if (h) void releaseHold(location.locationId, h, { keepalive: true }).catch(() => undefined)
      holdRef.current = null
      return h
    }
    const leave = () => {
      if (letGo()) letGone.current = true
    }
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) onBack.current()
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', back)
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', back)
      letGo()
    }
  }, [location.locationId])

  // Medan bordet hålls hämtas inget: listan saknar gästens eget bord, och valet skulle bytas mot ett annat.
  const choosing = enabled && !booked && !pending && !hold
  useEffect(() => {
    if (!choosing) return
    const timer = window.setInterval(() => setTick((n) => n + 1), SLOTS_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [choosing])

  // Lediga tider för vald dag. Försvinner den valda tiden (eller ett valt
  // bord) i en ny lista tas valet bort med en förklaring - annars skulle
  // gästen fylla i allt och få nej när bokningen skickas.
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    getAvailability(location.locationId, date, partySize)
      .then((a) => {
        if (cancelled) return
        setFetched({ key: slotsKey, availability: a, error: null })
        const cur = latest.current
        // Svaret kom efter att bordet börjat hållas: se choosing.
        if (!cur.startTime || holdRef.current) return
        const still = a.slots.find((s) => s.startTime === cur.startTime)
        if (!still) {
          setStartTime(null)
          setOption(null)
          setSlotNotice({ step: 'time', text: `${cur.startTime} går inte att boka längre. Välj en annan tid.` })
          return
        }
        if (cur.option && !(still.options ?? []).some((o) => sameTables(o, cur.option))) {
          const next = bestOption(still.options ?? [])
          setOption(next)
          // Notisen säger att vi valt ett annat; "Välj ett annat bord" från servern gäller inte längre.
          if (next) setFormError(null)
          setSlotNotice({
            step: 'tables',
            text: next
              ? 'Bordet du valt har hunnit bokas. Vi har valt ett annat åt dig.'
              : 'Bordet du valt har hunnit bokas. Välj bord igen.',
          })
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const refused = err instanceof ApiError && err.status === 400
        setFetched((prev) =>
          // En misslyckad omhämtning (nätet) behåller listan - bokningen
          // kontrolleras ändå igen av servern.
          !refused && prev?.key === slotsKey && prev.availability
            ? prev
            : {
                key: slotsKey,
                availability: null,
                error: refused ? 'Den dagen går inte att boka online.' : 'Vi kunde inte hämta tiderna just nu.',
                retry: !refused,
              },
        )
      })
    return () => {
      cancelled = true
    }
  }, [enabled, location.locationId, date, partySize, slotsKey, refresh, tick])

  // Planritningen (för bordsvalet).
  const { floors, activeFloor, setFloorId } = useFloors(location.locationId, enabled)

  const slots = availability?.slots ?? []
  const slot: AvailabilitySlot | null = slots.find((s) => s.startTime === startTime) ?? null
  // Bord som ingår i något alternativ för sällskapet - bara de går att välja.
  const free = useMemo(
    () => new Map((slot?.tables ?? []).map((t) => [t.tableId, t.seats] as const)),
    [slot],
  )
  const options = slot?.options ?? []
  const unavailable = useMemo(
    () => new Map((slot?.unavailable ?? []).map((u) => [u.tableId, u] as const)),
    [slot],
  )
  const hasCombinations = options.some((o) => o.tableIds.length > 1)
  const day = availability?.day ?? null
  const dayText = dayMessage(day, formatPhoneNational(info.phone))
  const { nameOf, planLabels } = useTableLabels(floors, slot)
  const optionLabels = option ? option.tableIds.map(nameOf) : []
  const nextDate = nextOpenDate(dates, date, hours, location.specialDays)

  // Stegraden: var gästen är. Första steget är aktuellt tills gästen rört det.
  const steps = useMemo(
    () => [
      { label: 'Dag & sällskap' },
      { label: 'Tid' },
      { label: 'Bord' },
      { label: 'Uppgifter' },
      ...(cardNeeded ? [{ label: 'Kort' }] : []),
      { label: 'Klart' },
    ],
    [cardNeeded],
  )
  const stepAt = pending ? 5 : hold ? 4 : slot ? 3 : touched ? 2 : 1

  // En vald tid: glid till "Ert bord", där knappen står. Ett eget bordsval: låt
  // klickeffekten spela klart (en halv sekund), visa valet och flytta fokus
  // till knappen. Med reducerad rörelse hoppar sidan direkt.
  useEffect(() => {
    if (!glide) return undefined
    if (glide.to === 'time') {
      void glideTo(choiceRef.current, { block: wide ? 'nearest' : 'start' })
      return undefined
    }
    const id = window.setTimeout(() => {
      void glideTo(confirmRef.current, { block: 'nearest' }).then(() =>
        confirmButtonRef.current?.focus({ preventScroll: true }),
      )
    }, prefersReducedMotion() ? 0 : PICK_EFFECT_MS)
    return () => window.clearTimeout(id)
    // Bara gästens egna val, inte en ny fönsterbredd.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glide])

  // Borden hålls: stegen 1-3 viks ihop. Visa stegraden och uppgifterna från
  // början (inte sidfoten som sidan annars står kvar vid på en telefon) och
  // flytta fokus till steg 4:s rubrik.
  useEffect(() => {
    if (!hold || !justHeld.current) return
    justHeld.current = false
    void glideTo(headRef.current, { block: 'start' }).then(() => detailsHeadRef.current?.focus({ preventScroll: true }))
  }, [hold])

  // Tillbaka från en annan sida: visa bordet som ska bekräftas igen.
  useEffect(() => {
    if (!returned.current || hold || !slot) return
    returned.current = false
    void glideTo(choiceRef.current, { block: wide ? 'nearest' : 'start' })
  }, [hold, slot, wide])

  /** Klickeffekten på de valda borden och deras knapp i listan. */
  function celebrate(o: TableOption) {
    const key = o.tableIds.join('+')
    const chip = tablesRef.current?.querySelector<HTMLElement>(`[data-option="${CSS.escape(key)}"]`)
    playPickEffect(tablesRef.current, o.tableIds, chip)
  }

  // Byter man dag, tid eller sällskap gäller inte gamla bordsval längre.
  function choose(change: () => void) {
    change()
    setOption(null)
    setFormError(null)
    setSlotNotice(null)
    setTableInfo(null)
  }

  function reasonText(u: TableUnavailable): string {
    return tableReasonText(u, {
      label: nameOf(u.tableId),
      partySize,
      startTime: slot?.startTime ?? '',
      phone: formatPhoneNational(info.phone),
      hasCombinations,
    })
  }

  /** Ett tryck på ett bord som inte går att välja: förklara varför. */
  function explainTable(tableId: string) {
    const u = unavailable.get(tableId)
    const label = nameOf(tableId)
    setTableInfo(u ? reasonText(u) : `${label ? tableTitle(label) : 'Bordet'} går inte att välja vid den här tiden.`)
  }

  /** En vald tid får det bästa bordet förvalt, så att ett tryck räcker för att gå vidare. */
  function chooseTime(time: string) {
    choose(() => setStartTime(time))
    setOption(bestOption(slots.find((s) => s.startTime === time)?.options ?? []))
    setGlide({ to: 'time' })
  }

  function chooseDate(d: string) {
    // En annan dag har egna tider - välj tid igen.
    setTouched(true)
    choose(() => {
      setDate(d)
      setStartTime(null)
    })
  }

  function choosePartySize(n: number) {
    // Ett annat sällskap får andra bord (och kanske andra tider): välj om.
    setTouched(true)
    choose(() => {
      setPartySize(n)
      setStartTime(null)
    })
  }

  /** Ett klick på ett bord väljer bordet - eller, om det bara går att boka
   * tillsammans med andra, den kombination det ingår i. */
  function pickTable(tableId: string) {
    setSlotNotice(null)
    setFormError(null)
    setTableInfo(null)
    if (option?.tableIds.includes(tableId)) {
      setOption(null)
      return
    }
    const next =
      options.find((o) => o.tableIds.length === 1 && o.tableIds[0] === tableId) ??
      options.find((o) => o.tableIds.includes(tableId)) ??
      null
    if (next) celebrate(next)
    setOption(next)
    setGlide(next ? { to: 'pick' } : null)
  }

  function pickOption(o: TableOption) {
    setSlotNotice(null)
    setFormError(null)
    setTableInfo(null)
    if (sameTables(o, option)) {
      setOption(null)
      setGlide(null)
      return
    }
    celebrate(o)
    setOption(o)
    setGlide({ to: 'pick' })
  }

  /** Bekräfta bord: borden spärras för andra i 15 minuter. */
  async function confirmTables() {
    const problem =
      !slot ? 'Välj en tid.'
      : !option ? 'Välj ett bord.'
      : cardNeeded && !config.stripe.publishableKey
        ? `Onlinebokning för ${persons(partySize)} kräver kortgaranti, som inte är tillgänglig just nu. Ring oss på ${formatPhoneNational(info.phone) || 'restaurangen'}.`
      : null
    if (problem) {
      setFormError(problem)
      return
    }
    setHolding(true)
    setFormError(null)
    setRestartNotice(null)
    setSlotNotice(null)
    try {
      const held = await holdTables(location.locationId, {
        date,
        startTime: slot!.startTime,
        tableIds: option!.tableIds,
        partySize,
      })
      setGlide(null)
      setHold(held)
      setNow(Date.now())
      setDeadline(Date.now() + held.holdMinutes * 60_000)
      justHeld.current = true
    } catch (err) {
      setFormError(bookingErrorMessage(err, formatPhoneNational(info.phone) || undefined))
      const stale = staleSelection(err)
      if (stale) {
        // Tiden passerade 30-minutersgränsen eller bordet hann tas: välj
        // igen ur en nyhämtad lista. Ett taget bord byts mot det näst bästa
        // när listan kommer.
        if (stale === 'time') {
          setStartTime(null)
          setOption(null)
        }
        setSlotNotice(null)
        setRefresh((n) => n + 1)
      }
    } finally {
      setHolding(false)
    }
  }

  /** Byt bord: släpp de hållna borden och välj igen. */
  function changeTables() {
    if (hold) void releaseHold(location.locationId, hold).catch(() => undefined)
    setHold(null)
    setDeadline(null)
    setOption(null)
    setFormError(null)
    setRefresh((n) => n + 1)
    void glideTo(headRef.current, { block: 'start' })
  }

  /** Ändra gästens uppgifter; ett rättat fält tappar sitt fel. */
  function editGuest(patch: Partial<Guest>) {
    const next = { ...guest, ...patch }
    setGuest(next)
    const now = guestErrors(next)
    setErrors((shown) => Object.fromEntries(
      (Object.keys(shown) as GuestField[]).filter((f) => now[f]).map((f) => [f, now[f]]),
    ))
  }

  const fieldProps = (f: GuestField) => ({
    id: `booking-${f}`,
    'aria-invalid': errors[f] ? true : undefined,
    'aria-describedby': errors[f] ? `booking-${f}-error` : undefined,
  })
  const fieldError = (f: GuestField) =>
    errors[f] && <p className="field-error" id={`booking-${f}-error`}>{errors[f]}</p>

  async function copyLink(link: string) {
    window.clearTimeout(copiedTimer.current)
    try {
      await navigator.clipboard.writeText(link)
      setCopyFailed(false)
      setCopied(true)
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ingen Clipboard API (http, äldre webbvyer) eller nekad: gästen kopierar själv.
      setCopied(false)
      setCopyFailed(true)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!hold) {
      setFormError('Bekräfta ditt bord först.')
      return
    }
    const problems = guestErrors(guest)
    setErrors(problems)
    const [first] = Object.keys(problems)
    if (first) {
      setFormError(null)
      const field = document.getElementById(`booking-${first}`)
      field?.focus({ preventScroll: true })
      field?.scrollIntoView?.({ block: 'center' })
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      const result = await createReservation(
        location.locationId,
        {
          date: hold.date,
          startTime: hold.startTime,
          tableIds: hold.tableIds,
          partySize: hold.partySize,
          name: guest.name.trim(),
          email: guest.email.trim(),
          phone: guest.phone.trim(),
          notes: guest.notes.trim() || undefined,
          // SMS och mejl: svenska, annars engelska (API:t har bara de två).
          language: language(currentLang()).messageLanguage,
          ...consentFields(guest.consent, config.privacy, !!config.tenant.features.marketing),
          acceptTerms: true,
          holdId: hold.holdId,
        },
        hold.manageToken,
      )
      if (result.status === 'pending' && result.setup) {
        // Kortsteget fortsätter på samma klocka.
        setPending(result)
      } else {
        setBooked(result)
        setHold(null)
        setDeadline(null)
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      if (err instanceof ApiError && err.message === 'hold_expired') {
        restart(HOLD_EXPIRED_TEXT)
        return
      }
      setFormError(bookingErrorMessage(err, formatPhoneNational(info.phone) || undefined))
    } finally {
      setSubmitting(false)
    }
  }

  if (!enabled) {
    return (
      <section className="page-hero">
        <h1>Boka bord</h1>
        <p className="hero-sub">
          Ring oss på {info.phone ? <PhoneLink phone={info.phone} /> : 'restaurangen'} så hjälper vi dig att boka bord.
        </p>
      </section>
    )
  }

  const heldLabels = hold
    ? hold.tableIds.map((id, i) => hold.tableLabels?.[i]?.trim() || nameOf(id))
    : []
  const heldTables = tableNames(heldLabels)

  if (pending && !booked) {
    return (
      <>
      {hold && secondsLeft !== null && (
        <HoldBanner secondsLeft={secondsLeft} totalSeconds={hold.holdMinutes * 60} tables={heldTables} />
      )}
      <section className="page-head page-head--rail">
        <FlowSteps steps={steps} current={stepAt} label="Bokning" />
      </section>
      <GuaranteeStep
        booking={pending}
        guest={{ name: guest.name.trim(), email: guest.email.trim(), phone: normalizePhone(guest.phone) }}
        locationId={location.locationId}
        publishableKey={config.stripe.publishableKey}
        returnUrl={manageLink(window.location.origin, pending, location.locationId, pending.manageToken!)}
        onConfirmed={(b) => {
          setBooked({ ...b, manageToken: pending.manageToken })
          setPending(null)
          setHold(null)
          setDeadline(null)
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      />
      </>
    )
  }

  if (booked) {
    const bookedLabels = booked.tableIds.map((id, i) => booked.tableLabels?.[i]?.trim() || nameOf(id))
    const guestName = booked.customerName || guest.name.trim()
    const link = booked.manageToken
      ? manageLink(window.location.origin, booked, location.locationId, booked.manageToken)
      : null
    return (
      <>
      <section className="page-head page-head--rail">
        <FlowSteps steps={steps} current={steps.length} done label="Bokning" />
      </section>
      <section className="booking-confirmation is-success">
        <Celebrate />
        <p className="booking-status stamp-ok" aria-live="polite">Bokat</p>
        <h1>{guestName ? <>Välkommen, <span translate="no">{guestName}</span></> : 'Välkommen'}</h1>
        <dl className="booking-summary">
          <div><dt>Restaurang</dt><dd translate="no">{booked.location?.name ?? info.name}</dd></div>
          <div><dt>Datum</dt><dd>{formatDate(booked.date)}</dd></div>
          <div><dt>Tid</dt><dd>{timeSpan(booked)}</dd></div>
          {lengthText(booked) && <div><dt>Bokningstid</dt><dd>{lengthText(booked)}</dd></div>}
          <div><dt>Antal</dt><dd>{persons(booked.partySize)}</dd></div>
          {bookedLabels.every(Boolean) && bookedLabels.length > 0 && (
            <div>
              <dt>Bord</dt>
              <dd>{bookedLabels.join(', ')}</dd>
            </div>
          )}
          {booked.location?.address && <div><dt>Adress</dt><dd translate="no">{booked.location.address}</dd></div>}
        </dl>
        <AddToCalendar
          event={bookingEvent(booked, {
            restaurant: restaurantName(config.tenant.name, booked.location?.name ?? location.name),
            address: booked.location?.address ?? info.address,
            link,
          })}
        />
        <GuaranteeConfirmation booking={booked} />
        <p className="booking-sent">Bekräftelsen skickas till <strong translate="no">{guest.email.trim()}</strong></p>
        {link && (
          <div className="booking-manage">
            <a className="btn-secondary btn-outline" href={link}>Ändra eller avboka</a>
            <button type="button" className="booking-text-link" onClick={() => void copyLink(link)}>
              {copied ? 'Länken är kopierad' : 'Kopiera länken'}
            </button>
            <p className="cell-muted" role="status">{copyFailed ? 'Markera länken och kopiera den.' : ''}</p>
            {copyFailed && (
              <p className="booking-manage-link">
                <a ref={manageLinkRef} href={link}>{link}</a>
              </p>
            )}
          </div>
        )}
        <p className="cell-muted">
          Frågor? Ring {info.phone ? <PhoneLink phone={info.phone} /> : 'restaurangen'}{info.email ? ` eller mejla ${info.email}` : ''}.
        </p>
      </section>
      </>
    )
  }

  const split = wide && !!slot && !hold
  const showPlan = planAlways || planOpen || !option
  const picker = slot && (
    <div className="booking-picker" ref={tablesRef} id="booking-picker">
      <p className="cell-muted">
        Borden som lyser går att boka för ert sällskap. Tryck på ett mörkt bord så berättar vi varför det inte går.
      </p>
      <TablePlan
        floors={floors}
        activeFloor={activeFloor}
        onFloor={setFloorId}
        view={view}
        onView={setView}
        free={free}
        selected={selected}
        unavailable={unavailable}
        partySize={partySize}
        planLabels={planLabels}
        onToggle={pickTable}
        onExplain={explainTable}
        tableInfo={tableInfo}
        options={options}
        option={option}
        nameOf={nameOf}
        onPickOption={pickOption}
        reasonText={reasonText}
      />
    </div>
  )

  return (
    <>
      <section className="page-head" ref={headRef}>
        {info.name !== config.tenant.name && <p className="hero-kicker" translate="no">{info.name}</p>}
        <h1>Boka bord</h1>
        <FlowSteps steps={steps} current={stepAt} label="Bokning" />
        {restartNotice && <p className="notice error" role="alert">{restartNotice}</p>}
      </section>

      <form className={`booking${split ? ' is-split' : ''}`} onSubmit={submit} noValidate>
        <div className="booking-col">
        {/* När bordet hålls visas bara uppgifterna - "Byt bord" tar tillbaka stegen. */}
        {!hold && (<>
        <BookingStep title="Hur många och när?" disabled={holding}>
          <PartyStepper value={partySize} max={maxParty} onChange={choosePartySize} />
          {cardNeeded && terms && <CardNeeded terms={terms} partySize={partySize} />}
          <DateTiles dates={dates} today={today} value={date} onChange={chooseDate}
            hours={hours} specialDays={location.specialDays} intlLocale={intlLocale} />
          <LargerPartyNote max={maxParty} phone={info.phone || undefined} />
        </BookingStep>

        <BookingStep title="Välj tid" disabled={holding}>
          {loadingSlots && (
            <SkelTimes />
          )}
          {slotsError && (
            <div className="notice error notice--stack" role="alert">
              <p>{slotsError}</p>
              {slotsRetry && (
                <button type="button" className="btn-secondary btn-small" onClick={() => setRefresh((n) => n + 1)}>
                  Försök igen
                </button>
              )}
            </div>
          )}
          {!loadingSlots && dayText && <p className="notice" role="status">{dayText}</p>}
          {!loadingSlots && !slotsError && slots.length === 0 && (!day || day.kind === 'hours') && (
            <div className="notice notice--stack" role="status">
              <p>{`Inga lediga tider för ${persons(partySize)} ${formatDate(date)}.`}</p>
              <p className="cell-muted">Prova en annan dag, eller ändra antalet personer.</p>
              {date === today && queueOpen && <Slot id="boka.full" props={{ locationId: location.locationId }} />}
            </div>
          )}
          {!loadingSlots && !slotsRetry && slots.length === 0 && (
            <NoTimes next={nextDate} onNext={chooseDate}
              phone={day?.kind === 'no_online' ? info.phone || undefined : undefined} />
          )}
          {slotNotice?.step === 'time' && <p className="notice" role="status">{slotNotice.text}</p>}
          <TimePills slots={slots} closed={availability?.closedTimes} value={startTime} onChange={chooseTime} />
        </BookingStep>

        {slot && (
          <BookingStep title="Ert bord" disabled={holding} stepRef={choiceRef}>
            {slotNotice?.step === 'tables' && <p className="notice" role="status">{slotNotice.text}</p>}
            {option ? (
              <div className="booking-confirm-tables step-enter" ref={confirmRef}>
                <p className="booking-summary-line" aria-live="polite">
                  <span className="summary-kicker">Ditt val</span>
                  <span>
                    {`${formatShortDate(date)} · ${timeSpan(slot)} · ${persons(partySize)} · ${tableNames(option.tableIds.map(nameOf), { word: 'bord' })}`}
                  </span>
                </p>
                {lengthText(slot) && <p className="cell-muted booking-length">{`Bokningstid: ${lengthText(slot)}.`}</p>}
                {option.tableIds.length > 1 && (
                  <p className="cell-muted">
                    {optionLabels.every(Boolean)
                      ? `Borden ${optionLabels.join(' och ')} ställs ihop för ert sällskap.`
                      : 'Borden ställs ihop för ert sällskap.'}
                  </p>
                )}
                {formError && <p className="notice error" role="alert">{formError}</p>}
                <button
                  ref={confirmButtonRef}
                  type="button"
                  className={`btn-primary${holding ? ' is-busy' : ''}`}
                  disabled={holding}
                  onClick={() => void confirmTables()}
                >
                  {holding
                    ? <><span className="spinner" aria-hidden="true" />Håller bordet åt dig…</>
                    : `Fortsätt med ${tableNames(option.tableIds.map(nameOf), { word: 'bord' })}`}
                </button>
                <p className="cell-muted">
                  När du fortsätter hålls bordet åt dig i 15 minuter medan du fyller i dina uppgifter.
                </p>
              </div>
            ) : (
              <p className="cell-muted">Välj ett bord.</p>
            )}
            {!planAlways && option && (
              <button type="button" className="btn-secondary btn-outline booking-own-pick" aria-expanded={planOpen}
                aria-controls="booking-picker" onClick={() => setPlanOpen((open) => !open)}>
                Välj bord själv
              </button>
            )}
            {!split && showPlan && picker}
          </BookingStep>
        )}
        </>)}

        {hold && secondsLeft !== null && (
          <HoldBanner secondsLeft={secondsLeft} totalSeconds={hold.holdMinutes * 60} tables={heldTables} onChange={changeTables} />
        )}

        {hold && (
          <BookingStep title="Dina uppgifter" enter busy={submitting} titleRef={detailsHeadRef}>
            <div className="booking-summary-line" aria-live="polite">
              <span className="summary-kicker">Ditt bord</span>
              <span>
                {`${formatDate(hold.date)} kl ${timeSpan(hold)} · ${persons(hold.partySize)} · ${tableNames(heldLabels, { word: 'bord' })}`}
              </span>
            </div>
            {lengthText(hold) && <p className="cell-muted booking-length">{`Bokningstid: ${lengthText(hold)}.`}</p>}
            {cardNeeded && terms && <GuaranteeNotice terms={terms} partySize={partySize} />}
            <div className="booking-grid">
              <div className="booking-cell">
                <label className="booking-field">
                  <span>Namn</span>
                  <input {...fieldProps('name')} autoComplete="name" maxLength={NAME_MAX} value={guest.name}
                    onChange={(e) => editGuest({ name: e.target.value })} />
                </label>
                {fieldError('name')}
              </div>
              <div className="booking-cell">
                <label className="booking-field">
                  <span>E-post</span>
                  <input {...fieldProps('email')} type="email" autoComplete="email" maxLength={EMAIL_MAX} value={guest.email}
                    onChange={(e) => editGuest({ email: e.target.value })} />
                </label>
                {fieldError('email')}
              </div>
              <div className="booking-cell">
                <label className="booking-field">
                  <span>Telefon</span>
                  <PhoneInput {...fieldProps('phone')} value={guest.phone} onChange={(phone) => editGuest({ phone })} />
                </label>
                {fieldError('phone')}
              </div>
              <label className="booking-field booking-field--wide">
                <span>Meddelande till restaurangen (valfritt)</span>
                <textarea maxLength={NOTES_MAX} rows={3} placeholder="Allergier, barnstol, firande…" value={guest.notes} onChange={(e) => setGuest({ ...guest, notes: e.target.value })} />
              </label>
            </div>
            <GuestDataNotice kind="booking" />
            <label className="booking-check">
              <input {...fieldProps('acceptTerms')} type="checkbox" checked={guest.acceptTerms}
                onChange={(e) => editGuest({ acceptTerms: e.target.checked })} />
              <span>
                Jag godkänner <Link to="/bokningsvillkor" target="_blank">bokningsvillkoren</Link>.
              </span>
            </label>
            {fieldError('acceptTerms')}
            <MarketingConsent value={guest.consent} onChange={(consent) => setGuest({ ...guest, consent })} />
            {formError && <p className="notice error" role="alert">{formError}</p>}
            {cardNeeded && terms && <p className="booking-card-line">{cardLine(terms, partySize)}</p>}
            <button type="submit" className={`btn-primary${submitting ? ' is-busy' : ''}`} disabled={submitting}>
              {submitting
                ? <><span className="spinner" aria-hidden="true" />{cardNeeded ? 'Förbereder kortsteget…' : 'Bokar bordet…'}</>
                : cardNeeded ? 'Fortsätt till kortgaranti' : 'Boka bordet'}
            </button>
          </BookingStep>
        )}
        {formError && !hold && !(slot && option) && (
          <p className="notice error" role="alert">{formError}</p>
        )}
        </div>
        {split && (
          <div className="booking-plan">
            <BookingStep title="Bordsplan" disabled={holding}>{picker}</BookingStep>
          </div>
        )}
      </form>
    </>
  )
}
