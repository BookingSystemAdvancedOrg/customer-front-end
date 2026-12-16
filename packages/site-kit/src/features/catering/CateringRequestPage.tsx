import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { Printing } from '@booqy/brand'
import {
  acceptOffer,
  bankIdMessage,
  dayText,
  deliveryText,
  documentLink,
  errorMessage,
  forgetReturnToken,
  getRequest,
  headline,
  isOfferChanged,
  isRetryablePollError,
  isSigningInProgress,
  isSigningNotConfigured,
  kronor,
  rejectOffer,
  rememberReturnToken,
  requestChange,
  signingStatus,
  startCheckout,
  startSigning,
  tokenFor,
} from './cateringApi'
import type { CateringPayment, GuestOffer, GuestRequest } from './cateringApi'
import { CateringLines, CateringTotals } from './CateringTotals'
import { ApiError } from '../../shared/api'
import { useSite } from '../../shared/SiteContext'
import { PaidStamp, PaymentTicket } from '../../shared/payment/PaymentTicket'
import type { PayOutcome } from '../../shared/payment/checkout'
import { PaidWithNote } from '../../shared/payment/PaidWithNote'
import { PhoneLink } from '../../shared/PhoneLink'
import { BackButton } from '../../shared/BackButton'
import { CATERING_BANKID_PREFIX } from '../../shared/storageRegistry'

/**
 * BankID: en fråga i sekunden, så QR-koden byts varje sekund. Varannan fråga
 * hämtar bara QR-koden (qr=1), så BankID:s collect körs var 2:a sekund.
 */
export const SIGN_POLL_MS = 1_000
/** En pågående BankID-signering tas upp igen efter omladdning så här länge (ordern gäller 3 minuter). */
export const SIGN_RESUME_MS = 3.5 * 60_000
/** Statusfrågan misslyckades (nätet, 5xx): nästa försök efter 1, 2, 4, 8, 8 ... sekunder. */
export const POLL_RETRY_MS = 1_000
export const POLL_RETRY_MAX_MS = 8_000
/** Så länge sidan försöker igen efter ett nät- eller serverfel innan den ger upp. */
export const POLL_GIVE_UP_MS = 30_000
/** QR-koden och länken till appen visas bara tills appen har läst av ordern. */
const SHOW_QR = new Set(['outstandingTransaction', 'noClient'])
/** Tillbaka från signeringstjänsten: så många statusfrågor, med så långt mellanrum. */
export const RETURN_CHECKS = 5
export const RETURN_CHECK_MS = 2_000
/** Efter gästens signering: så ofta sidan frågar om restaurangen har signerat (flik i förgrunden). */
export const SIGNED_REFRESH_MS = 20_000
/** Så länge sidan väntar på att Stripe bekräftar betalningen innan Betala visas igen. */
export const PAYMENT_WAIT_MS = 3 * 60_000

function isMobile(): boolean {
  return /android|iphone|ipad|ipod/i.test(navigator.userAgent)
}

/**
 * Länken som startar BankID-appen på den här enheten. Datorn: bankid:///.
 * Telefon: app.bankid.com, med redirect som BankID:s egen webb: på iOS
 * tillbaka till webbläsaren (Chrome och Firefox med sitt eget schema, annars
 * offertsidan med ?signering=klar så sidan frågar hur det gick), på Android
 * null (Android går tillbaka av sig själv). Adressen tillbaka har aldrig
 * gästens token: den går via app.bankid.com, en tredje part.
 */
export function bankIdAppLink(autoStartToken: string, returnUrl: string, ua: string = navigator.userAgent): string {
  const t = encodeURIComponent(autoStartToken)
  if (!/android|iphone|ipad|ipod/i.test(ua)) return `bankid:///?autostarttoken=${t}&redirect=null`
  if (!/iphone|ipad|ipod/i.test(ua)) return `https://app.bankid.com/?autostarttoken=${t}&redirect=null`
  const back = returnsToPage(ua) ? returnUrl : /CriOS/i.test(ua) ? 'googlechrome://' : 'firefox://'
  return `https://app.bankid.com/?autostarttoken=${t}&redirect=${encodeURIComponent(back)}`
}

/** iOS Safari: BankID-appen öppnar offertsidan igen (inte bara webbläsaren). */
export function returnsToPage(ua: string = navigator.userAgent): boolean {
  return /iphone|ipad|ipod/i.test(ua) && !/CriOS|FxiOS/i.test(ua)
}

const BOUND = ['signed', 'confirmed', 'delivered', 'closed']

/** Pågående BankID-signering i den här fliken (sessionStorage), så en omladdning fortsätter fråga. */
const signKey = (requestId: string) => `${CATERING_BANKID_PREFIX}${requestId}`

function rememberSigning(requestId: string) {
  try {
    sessionStorage.setItem(signKey(requestId), JSON.stringify({ requestId, startedAt: Date.now() }))
  } catch {
    // Privat läge eller full lagring: då fortsätter bara inte signeringen efter omladdning.
  }
}

function forgetSigning(requestId: string) {
  forgetReturnToken(requestId)
  try {
    sessionStorage.removeItem(signKey(requestId))
  } catch {
    // se ovan
  }
}

function signingInProgress(requestId: string): boolean {
  try {
    const saved = JSON.parse(sessionStorage.getItem(signKey(requestId)) ?? 'null') as { startedAt?: number } | null
    const fresh = typeof saved?.startedAt === 'number' && Date.now() - saved.startedAt < SIGN_RESUME_MS
    if (!fresh && !recentlyCancelled(requestId)) forgetSigning(requestId)
    return fresh
  } catch {
    return false
  }
}

/**
 * Avbryt: gästen stängde signeringen här. Servern kan fortfarande säga
 * signingOpen (ordern gäller 3 minuter hos BankID); i den här fliken tas den
 * då inte upp igen av sig själv.
 */
function rememberCancel(requestId: string) {
  try {
    sessionStorage.setItem(signKey(requestId), JSON.stringify({ requestId, cancelledAt: Date.now() }))
  } catch {
    // se ovan
  }
}

function recentlyCancelled(requestId: string): boolean {
  try {
    const saved = JSON.parse(sessionStorage.getItem(signKey(requestId)) ?? 'null') as { cancelledAt?: number } | null
    return typeof saved?.cancelledAt === 'number' && Date.now() - saved.cancelledAt < SIGN_RESUME_MS
  } catch {
    return false
  }
}

/** Små ikoner till de tre datumen (dekor, skärmläsare läser rubriken). */
function DateIcon({ kind }: { kind: 'delivery' | 'sign' | 'pay' }) {
  const paths = {
    delivery: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
    sign: 'M4 20h16M6 16l9.5-9.5 3 3L9 19H6z',
    pay: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  }
  return (
    <svg className="catering-date-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path d={paths[kind]} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Offertens tre datum, var för sig så de aldrig blandas ihop: Leverans (när
 * maten kommer), Sista dag att signera (offerten) och, för företag, Fakturan
 * ska vara betald senast. En privatperson betalar här på sidan i stället.
 */
function OfferDates({ request, offer }: { request: GuestRequest; offer: GuestOffer }) {
  const company = request.customerType === 'company'
  const iSigned = Boolean(request.customerSigned) || request.status === 'customer_signed' || BOUND.includes(request.status)
  const due = offer.invoiceDueDate ?? request.invoiceDueDate
  const paid = Boolean(request.paid || request.paidWith)
  return (
    // Ett div (inte section): sajtens look gör varje section i sidan till ett eget kort.
    <div className="catering-dates" role="region" aria-labelledby="catering-dates-title">
      <h2 id="catering-dates-title">Datum</h2>
      <div className="catering-dates-grid">
        <div className="catering-date">
          <h3><DateIcon kind="delivery" />Leverans</h3>
          <p className="catering-date-value">
            {deliveryText(offer.deliveryDate ?? request.deliveryDate, offer.deliveryTime ?? request.deliveryTime)}
          </p>
          <p className="catering-date-note">{request.fulfilment === 'pickup' ? 'Då hämtar du maten.' : 'Då kommer maten.'}</p>
        </div>
        <div className="catering-date">
          <h3><DateIcon kind="sign" />Sista dag att signera</h3>
          <p className="catering-date-value">{dayText(offer.validUntil, true)}</p>
          <p className="catering-date-note">
            {iSigned ? 'Du har signerat.' : 'Signera offerten senast den dagen. Annars går den ut.'}
          </p>
        </div>
        {company ? (
          <div className="catering-date">
            <h3><DateIcon kind="pay" />Fakturan ska vara betald senast</h3>
            <p className="catering-date-value">
              {due ? dayText(due, true) : `${request.paymentTermsDays ?? 30} dagar efter att fakturan skickats`}
            </p>
            <p className="catering-date-note">Fakturan kommer till din e-post när båda har signerat.</p>
          </div>
        ) : (
          <div className="catering-date">
            <h3><DateIcon kind="pay" />Betalning</h3>
            <p className="catering-date-value">{paid ? 'Betald' : 'Direkt här på sidan när båda har signerat.'}</p>
            {request.payBy && !paid && (
              <p className="catering-date-note">{`Betala senast ${dayText(request.payBy, true)}.`}</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Gästens sida för en cateringförfrågan (länken i mejl/sms:
 * /catering/<plats>/<id>#t=<token>). Visar status, offertens tre datum,
 * rätterna och de tre summorna (aldrig pris per rätt), och låter gästen
 * signera med BankID (QR-kod på en annan enhet eller BankID-appen på samma
 * enhet), be om ändringar, avböja och - som privatperson - betala.
 *
 * Gästen signerar först, restaurangen sedan (signOrder 'customer_first';
 * status customer_signed däremellan). Äldre offerter utan signOrder
 * signerades av restaurangen först och visar då den gamla texten.
 */
export default function CateringRequestPage() {
  const { locationId = '', requestId = '' } = useParams()
  const { hash, search } = useLocation()
  const [token] = useState(() => tokenFor(requestId, hash, new URLSearchParams(search).get('signering') === 'klar'))
  const [request, setRequest] = useState<GuestRequest | null>(null)
  const [error, setError] = useState<string | null>(token ? null : 'Länken är ofullständig. Använd länken i ditt mejl eller sms.')
  const [busy, setBusy] = useState(false)
  const [signing, setSigning] = useState<{ hint?: string; qr?: string; autoStartToken?: string } | null>(null)
  const [mode, setMode] = useState<'change' | 'reject' | 'accept' | null>(null)
  const [acceptForm, setAcceptForm] = useState({ name: '', role: '', authority: false, terms: false })
  const [message, setMessage] = useState('')
  const timer = useRef<number | undefined>(undefined)
  // Varje start (och Avbryt) får ett nytt nummer: ett svar från en äldre signering ignoreras.
  const signRun = useRef(0)
  // Gästen har tryckt Öppna BankID (appen startas på den här enheten).
  const [launched, setLaunched] = useState(false)
  // Telefon: gästen valde BankID på en annan enhet (QR-koden).
  const [otherDevice, setOtherDevice] = useState(false)
  const errorRef = useRef<HTMLParagraphElement>(null)
  // Fokus: in i BankID-rutan när gästen startar, tillbaka till Signera när den stängs.
  const boxRef = useRef<HTMLDivElement>(null)
  const signBtnRef = useRef<HTMLButtonElement>(null)
  const focusBox = useRef(false)
  const wasSigning = useRef(false)
  // Räknar BankID-frågorna: udda = bara QR-koden, jämna = collect.
  const pollTick = useRef(0)
  const resumed = useRef(false)
  // En statusfråga är på väg: synlighet startar då ingen andra loop.
  const polling = useRef(false)
  // När statusfrågorna började misslyckas (nätet, 5xx); null när senaste gick bra.
  const failingSince = useRef<number | null>(null)
  const retries = useRef(0)
  const params = new URLSearchParams(search)
  const { config } = useSite()
  const [payment, setPayment] = useState<CateringPayment | null>(null)
  // Signeringen var inte registrerad efter returen: gästen kan fråga igen på plats.
  const [returnCheck, setReturnCheck] = useState(0)
  const [signPending, setSignPending] = useState(false)
  // Betald här på sidan (eller tillbaka från Swish/Klarna): Stripes webhook bekräftar strax.
  // 'paid' bara när Stripe sagt betald; tillbaka från en omdirigering vet sidan inte än.
  const [justPaid, setJustPaid] = useState<PayOutcome | null>(null)
  // Efter PAYMENT_WAIT_MS utan bekräftelse visas Betala igen (en nekad
  // Swish- eller Klarnabetalning kommer också tillbaka med betalning=klar).
  const [waitedOut, setWaitedOut] = useState(false)
  const waitStart = useRef<number | null>(null)
  const awaitingConfirm = (justPaid !== null || params.get('betalning') === 'klar') && request?.status === 'signed'
    && !waitedOut
  // Offerten visas så länge den gäller (inte efter nej eller när den gått ut).
  const showOffer = Boolean(request?.offer) && !['declined', 'expired'].includes(request?.status ?? '')
  // Äldre offert: restaurangen signerade först (ingen signOrder från servern).
  const legacy = request?.signOrder !== 'customer_first'
  const paid = useCallback((outcome: PayOutcome) => {
    setPayment(null)
    setJustPaid(outcome)
    setWaitedOut(false)
    waitStart.current = null
  }, [])

  const load = useCallback(async () => {
    try {
      setRequest(await getRequest(locationId, requestId, token))
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [locationId, requestId, token])

  // Ett fel efter att sidan laddats (signering, formulär, betalning) visas
  // överst: scrolla dit och flytta fokus, annars ser gästen inget hända.
  useEffect(() => {
    if (!error || !request) return
    errorRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    errorRef.current?.focus({ preventScroll: true })
    // Bara när felet ändras, inte när förfrågan laddas om.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error])

  useEffect(() => {
    if (!token) return
    let active = true
    getRequest(locationId, requestId, token).then(
      (r) => active && setRequest(r),
      (err: unknown) => active && setError(errorMessage(err)),
    )
    return () => {
      active = false
      // Ett svar som kommer efter att sidan stängts startar ingen ny fråga.
      signRun.current += 1
      window.clearTimeout(timer.current)
    }
  }, [locationId, requestId, token])

  // Gästen har signerat och väntar på restaurangen: fråga var 20:e sekund medan
  // fliken syns, och direkt när den blir synlig eller får fokus igen.
  const waitingForRestaurant = request?.status === 'customer_signed'
  useEffect(() => {
    if (!waitingForRestaurant || !token) return
    let active = true
    let inFlight = false
    // Fokus och synlighet kommer ofta samtidigt: ett anrop i taget, så ett äldre svar inte skriver över ett nyare.
    const refresh = () => {
      if (inFlight) return
      inFlight = true
      getRequest(locationId, requestId, token).then(
        (r) => active && setRequest(r),
        () => undefined,
      ).finally(() => { inFlight = false })
    }
    const visible = () => document.visibilityState !== 'hidden'
    const id = window.setInterval(() => { if (visible()) refresh() }, SIGNED_REFRESH_MS)
    const onVisible = () => { if (visible()) refresh() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      active = false
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [waitingForRestaurant, locationId, requestId, token])

  // Tillbaka från signeringstjänstens sida: fråga hur det gick, några
  // gånger om tjänsten inte hunnit registrera signaturen.
  const returnedFromSigning = params.get('signering') === 'klar'
  useEffect(() => {
    if (!returnedFromSigning || request?.status !== 'offer_sent' || !token) return
    let active = true
    let tries = 0
    setSigning({ hint: 'checking' })
    const check = async () => {
      try {
        const state = await signingStatus(locationId, requestId, token)
        if (!active) return
        if (state.status === 'pending' && ++tries < RETURN_CHECKS) {
          timer.current = window.setTimeout(() => void check(), RETURN_CHECK_MS)
          return
        }
        setSigning(null)
        if (state.status === 'failed') setError(bankIdMessage(state.hintCode, isMobile(), 'failed'))
        else if (state.status === 'pending') {
          setError('Signeringen är inte klar än. Vänta en liten stund och försök igen.')
          setSignPending(true)
        }
        if (state.request) setRequest(state.request)
      } catch (err) {
        if (!active) return
        setSigning(null)
        setError(errorMessage(err))
      }
    }
    void check()
    return () => {
      active = false
    }
  }, [returnedFromSigning, request?.status, locationId, requestId, token, returnCheck])

  // Tillbaka från betalningen: Stripe bekräftar via webhook - fråga några gånger.
  useEffect(() => {
    if (!awaitingConfirm) return
    waitStart.current ??= Date.now()
    const t = window.setTimeout(() => {
      if (Date.now() - (waitStart.current ?? Date.now()) > PAYMENT_WAIT_MS) setWaitedOut(true)
      else void load()
    }, 3000)
    return () => window.clearTimeout(t)
  }, [request, load, awaitingConfirm])

  async function showQr(data: string | undefined) {
    if (!data) return undefined
    try {
      return await QRCode.toDataURL(data, { margin: 1, width: 280, color: { light: '#fdfaf6' } })
    } catch {
      return undefined
    }
  }

  // BankID-appen på den här enheten (inte QR-koden): styr vilka BankID-texter som visas.
  const sameDevice = launched || (isMobile() && !otherDevice)
  // Telefon utan autostarttoken (signeringen togs upp igen): bara Starta om kan öppna appen.
  const needsRestart = Boolean(signing && !signing.autoStartToken && isMobile() && !otherDevice
    && SHOW_QR.has(signing.hint ?? ''))

  async function poll(run = signRun.current) {
    const qrOnly = pollTick.current++ % 2 === 1
    polling.current = true
    try {
      const state = await signingStatus(locationId, requestId, token, qrOnly)
      if (run !== signRun.current) return
      failingSince.current = null
      if (state.status === 'pending') {
        // Ett svar med bara QR-koden har ingen hint: behåll den senaste.
        setSigning((s) => ({ ...s, hint: state.hintCode ?? s?.hint }))
        const qr = await showQr(state.qrData)
        if (run !== signRun.current) return
        if (qr) setSigning((s) => (s ? { ...s, qr } : s))
        timer.current = window.setTimeout(() => void poll(run), SIGN_POLL_MS)
        return
      }
      forgetSigning(requestId)
      if (state.status === 'complete' && state.request) {
        setSigning(null)
        setRequest(state.request)
        return
      }
      setSigning(null)
      setError(state.status === 'failed' ? bankIdMessage(state.hintCode, sameDevice, 'failed') : null)
      await load()
    } catch (err) {
      if (run !== signRun.current) return
      // En annan flik startade en order samtidigt: den gäller, fortsätt fråga.
      if (isSigningInProgress(err)) {
        timer.current = window.setTimeout(() => void poll(run), SIGN_POLL_MS)
        return
      }
      // Nätet eller servern: fråga igen med allt längre mellanrum, i högst
      // POLL_GIVE_UP_MS. BankID-ordern gäller ändå, så signaturen går inte förlorad.
      const now = Date.now()
      if (failingSince.current === null) {
        failingSince.current = now
        retries.current = 0
      } else retries.current += 1
      if (isRetryablePollError(err) && now - failingSince.current < POLL_GIVE_UP_MS) {
        const wait = Math.min(POLL_RETRY_MAX_MS, POLL_RETRY_MS * 2 ** retries.current)
        pollTick.current = 0 // nästa fråga är en collect
        timer.current = window.setTimeout(() => void poll(run), wait)
        return
      }
      failingSince.current = null
      forgetSigning(requestId)
      setSigning(null)
      setError(errorMessage(err, request?.location?.phoneNumber))
      await load()
    } finally {
      if (run === signRun.current) polling.current = false
    }
  }

  /** Börja fråga om en BankID-order som redan finns (omladdning, en annan flik, tillbaka från appen). */
  function resumeSigning() {
    window.clearTimeout(timer.current)
    pollTick.current = 0
    failingSince.current = null
    signRun.current += 1
    setSigning((s) => s ?? { hint: 'outstandingTransaction' })
    void poll()
  }

  // Sidan laddades om (eller öppnades igen i fliken) medan BankID-ordern
  // fortfarande gäller: fortsätt fråga, så en signering i appen inte går förlorad.
  // Servern säger det (signingOpen); fliken minns det också (sessionStorage).
  const canResume = request?.status === 'offer_sent' && Boolean(token) && !returnedFromSigning
  const signingOpen = Boolean(request?.signingOpen)
  useEffect(() => {
    if (!canResume || resumed.current) return
    resumed.current = true
    if (!signingInProgress(requestId) && !(signingOpen && !recentlyCancelled(requestId))) return
    resumeSigning()
    // poll läser bara stabila värden (id, token) och refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResume, requestId])

  // Tillbaka i fliken (från BankID-appen, en annan flik): fråga direkt. Webbläsaren
  // pausar timers i en dold flik, så annars kan det dröja innan sidan ser signaturen.
  const signingNow = useRef(signing)
  signingNow.current = signing
  useEffect(() => {
    if (!canResume) return
    let checking = false
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return
      if (signingNow.current) {
        if (!polling.current) resumeSigning()
        return
      }
      if (recentlyCancelled(requestId)) return
      if (signingInProgress(requestId)) {
        resumeSigning()
        return
      }
      // Ingen signering i den här fliken: servern vet om en order (en annan flik, enhet) är öppen.
      if (checking) return
      checking = true
      getRequest(locationId, requestId, token).then(
        (r) => {
          setRequest(r)
          if (r.status === 'offer_sent' && r.signingOpen && !signingNow.current && !recentlyCancelled(requestId)) {
            resumeSigning()
          }
        },
        () => undefined,
      ).finally(() => { checking = false })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
    // resumeSigning läser bara stabila värden och refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResume, locationId, requestId, token])

  // Restaurangen har hunnit ändra offerten: hämta den nya versionen och säg det.
  async function offerChanged() {
    setMode(null)
    setSigning(null)
    await load()
    setError(errorMessage(new ApiError(409, 'offer_changed')))
  }

  async function sign() {
    setError(null)
    setSignPending(false)
    setBusy(true)
    try {
      const start = await startSigning(locationId, requestId, token, request?.offer?.version)
      // Den förra ordern var redan signerad i appen: servern registrerade den nu.
      if (start.status === 'complete' && start.request) {
        forgetSigning(requestId)
        setSigning(null)
        setRequest(start.request)
        return
      }
      if (start.kind === 'redirect' && start.url) {
        window.location.assign(start.url)
        return
      }
      rememberSigning(requestId)
      pollTick.current = 0
      failingSince.current = null
      const run = ++signRun.current
      setLaunched(false)
      setOtherDevice(false)
      // Appen startas bara av gästens eget tryck på Öppna BankID: en navigering
      // efter ett await räknas inte som ett tryck, och iOS lämnar då inte över till appen.
      focusBox.current = true
      setSigning({ hint: 'outstandingTransaction', qr: await showQr(start.qrData), autoStartToken: start.autoStartToken })
      timer.current = window.setTimeout(() => void poll(run), SIGN_POLL_MS)
    } catch (err) {
      if (isOfferChanged(err)) await offerChanged()
      else if (isSigningInProgress(err)) {
        // En annan flik startade en order i samma ögonblick: fråga om den i stället.
        rememberSigning(requestId)
        setLaunched(false)
        setOtherDevice(false)
        resumeSigning()
      } else {
        // Starta om från en upptagen signering: rutan stängs och felet visas.
        restartFocus.current = false
        setSigning(null)
        if (isSigningNotConfigured(err) && request?.canAccept) {
          setError(`${errorMessage(err, request.location?.phoneNumber).replace(/\.$/, '')}, eller välj Godkänn utan BankID.`)
        } else setError(errorMessage(err, request?.location?.phoneNumber))
      }
    } finally {
      setBusy(false)
    }
  }

  // Telefon, signeringen togs upp igen (omladdning, signingOpen) utan
  // autostarttoken: appen på telefonen hittar inte den ordern. Starta om
  // avbryter ingenting här; en ny start låter servern först fråga om (eller
  // avbryta) den gamla ordern. Appen öppnas sedan av gästens tryck på Öppna BankID.
  const restartFocus = useRef(false)
  const appLinkRef = useRef<HTMLAnchorElement>(null)
  function restartSigning() {
    signRun.current += 1
    polling.current = false
    window.clearTimeout(timer.current)
    restartFocus.current = true
    void sign()
  }
  useEffect(() => {
    if (!restartFocus.current || !signing?.autoStartToken) return
    restartFocus.current = false
    appLinkRef.current?.focus()
  }, [signing?.autoStartToken])

  // Avbryt: sluta fråga och visa offertens val igen. En ny signering avbryter
  // den gamla ordern hos BankID (servern gör cancel på den förra orderRef).
  function cancelSigning() {
    signRun.current += 1
    polling.current = false
    window.clearTimeout(timer.current)
    rememberCancel(requestId)
    forgetReturnToken(requestId)
    setLaunched(false)
    setOtherDevice(false)
    setSigning(null)
  }

  // Tillbaka till offertsidan efter BankID-appen (iOS): sidan frågar hur det gick.
  function returnUrl(): string {
    return `${window.location.origin}${window.location.pathname}?signering=klar`
  }

  const isSigning = Boolean(signing)
  useEffect(() => {
    if (isSigning && focusBox.current) {
      focusBox.current = false
      boxRef.current?.focus({ preventScroll: true })
    } else if (!isSigning && wasSigning.current) {
      const active = document.activeElement
      // Ett fel har redan tagit fokus (errorRef): låt det vara.
      if (!active || active === document.body || boxRef.current?.contains(active)) signBtnRef.current?.focus()
    }
    wasSigning.current = isSigning
  }, [isSigning])

  async function pay() {
    setError(null)
    setSignPending(false)
    setBusy(true)
    try {
      setPayment(await startCheckout(locationId, requestId, token))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function openDocument(docId: 'offer' | 'signed') {
    setError(null)
    setSignPending(false)
    try {
      // Same tab: a window opened after an await is blocked by iOS Safari. The link lives 5 minutes.
      window.location.assign((await documentLink(locationId, requestId, token, docId)).url)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function send() {
    setError(null)
    setSignPending(false)
    const company = request?.customerType === 'company'
    if (mode === 'accept') {
      if (!acceptForm.name.trim()) return setError('Fyll i ditt namn.')
      if (company && !acceptForm.role.trim()) return setError('Fyll i din roll i företaget.')
      if (company && !acceptForm.authority) return setError('Bekräfta att du får teckna avtal för företaget.')
      if (!acceptForm.terms) return setError('Kryssa i att du godkänner offerten och villkoren.')
    }
    setBusy(true)
    try {
      setRequest(mode === 'accept'
        ? await acceptOffer(locationId, requestId, token, {
          name: acceptForm.name.trim(), acceptTerms: true,
          ...(request?.offer ? { offerVersion: request.offer.version } : {}),
          ...(company ? { role: acceptForm.role.trim(), confirmAuthority: true as const } : {}),
        })
        : mode === 'change'
          ? await requestChange(locationId, requestId, token, message.trim())
          : await rejectOffer(locationId, requestId, token, message.trim()))
      setMode(null)
      setMessage('')
    } catch (err) {
      if (isOfferChanged(err)) await offerChanged()
      else setError(errorMessage(err, request?.location?.phoneNumber))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="booking-confirmation catering-request">
      <h1>Catering</h1>
      {!request && !error && <Printing label="Hämtar förfrågan" />}
      {error && <p ref={errorRef} tabIndex={-1} className="notice error" role="alert">{error}</p>}
      {error && token && (!request || signPending) && (
        <button type="button" className="btn-primary" onClick={() => {
          setError(null)
          if (signPending) {
            setSignPending(false)
            setReturnCheck((n) => n + 1)
          } else void load()
        }}>
          Försök igen
        </button>
      )}
      {request && (
        <>
          <p className="booking-status" aria-live="polite">{headline(request.status)}</p>
          {request.status === 'offer_sent' && request.offer && request.offer.version > 1 && (
            <p className="order-hint">{`Restaurangen har ändrat offerten (version ${request.offer.version}).`}</p>
          )}
          {request.status === 'requested' && (
            <p className="order-hint">
              Restaurangen går igenom förfrågan och skickar en offert till <span translate="no">{request.customerName.split(' ')[0]}</span> via
              mejl och sms. Spara länken i mejlet - där kan du följa förfrågan.
            </p>
          )}
          {request.status === 'customer_signed' && (
            <p className="order-hint" role="status">
              Du har signerat. Nu väntar vi på att restaurangen signerar. Du får ett mejl när avtalet är klart. Vill du ändra något nu? Ring restaurangen.
            </p>
          )}
          {/* Inga datum att passa när erbjudandet har tagit slut (nekat, avböjt, avbokat, utgånget). */}
          {showOffer && request.offer && !['rejected', 'cancelled'].includes(request.status) && (
            <OfferDates request={request} offer={request.offer} />
          )}
          <dl className="booking-summary">
            {request.location?.name && <div><dt>Restaurang</dt><dd translate="no">{request.location.name}</dd></div>}
            {!showOffer && (
              <div><dt>Leverans</dt><dd>{deliveryText(request.deliveryDate, request.deliveryTime)}</dd></div>
            )}
            <div>
              <dt>{request.fulfilment === 'delivery' ? 'Leveransadress' : 'Hämtas hos'}</dt>
              <dd>
                {request.fulfilment === 'delivery' && request.deliveryAddress
                  ? `${request.deliveryAddress.street}, ${request.deliveryAddress.city}`
                  : request.location?.address ?? ''}
              </dd>
            </div>
            <div><dt>Beställare</dt><dd translate="no">{`${request.companyName ? `${request.companyName}, ` : ''}${request.customerName}`}</dd></div>
          </dl>

          {showOffer && request.offer ? (
            <div className="catering-offer">
              <h2>Offert{request.offer.version > 1 ? ` (version ${request.offer.version})` : ''}</h2>
              {request.offer.message && <p className="catering-message" translate="no">”{request.offer.message}”</p>}
              <CateringLines lines={request.offer.lines} />
              <CateringTotals totals={request.offer} />
              {request.customerType === 'private' && <PaidWithNote paidWith={request.paidWith} />}
              {request.request?.split && (
                <details className="catering-terms">
                  <summary>Din förfrågan</summary>
                  <CateringLines lines={request.request.lines} />
                </details>
              )}
              {request.offer.terms && (
                <details className="catering-terms">
                  <summary>Villkor</summary>
                  <p>{request.offer.terms}</p>
                </details>
              )}
              {request.documents && request.documents.length > 0 && (
                <p className="catering-documents">
                  {request.documents.includes('offer') && (
                    <button type="button" className="link-button" onClick={() => void openDocument('offer')}>
                      Offerten som PDF
                    </button>
                  )}
                  {request.documents.includes('signed') && (
                    <button type="button" className="link-button" onClick={() => void openDocument('signed')}>
                      Signerad offert (PDF)
                    </button>
                  )}
                </p>
              )}
            </div>
          ) : (
            request.request && (
              <div className="catering-offer">
                <h2>Din förfrågan</h2>
                <CateringLines lines={request.request.lines} />
                <CateringTotals totals={request.request} estimate />
              </div>
            )
          )}

          {request.status === 'offer_sent' && !request.canSign && legacy && (
            <p className="order-hint" role="status">
              Restaurangen signerar offerten först. Du får ett mejl och sms när du kan signera.
            </p>
          )}
          {request.canSign && !signing && !mode && (
            <div className="catering-actions">
              <p>
                {legacy
                  ? 'Restaurangen har signerat. Genom att signera godkänner du offerten och villkoren och avtalet blir bindande. Beställningen kan sedan bara avbokas av restaurangen.'
                  : 'Genom att signera godkänner du offerten. Restaurangen signerar sedan. Avtalet blir bindande när båda har signerat.'}
              </p>
              <button type="button" ref={signBtnRef} className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={busy}
                onClick={() => void sign()}>
                Signera med BankID
              </button>
              {request.canAccept && (
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('accept')}>
                  Godkänn utan BankID
                </button>
              )}
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('change')}>
                Be om ändringar
              </button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode('reject')}>
                Avböj offerten
              </button>
            </div>
          )}

          {/* Rutan och statusraden finns alltid på sidan (tom utan signering), så
              att skärmläsaren läser upp även den första texten. */}
          <div ref={boxRef} className={signing ? 'bankid-box' : 'bankid-idle'} tabIndex={signing ? -1 : undefined}
            role={signing ? 'group' : undefined} aria-label={signing ? 'Signera med BankID' : undefined}>
            <p className="bankid-hint" role="status" aria-live="polite">
              {signing && (needsRestart ? 'Tryck Starta om för att öppna BankID-appen här.'
                : bankIdMessage(signing.hint, sameDevice, 'pending', launched))}
              {signing?.hint === 'checking' && <span className="checking-dots" aria-hidden="true" />}
            </p>
            {signing && (
              <>
                {signing.qr && (!isMobile() || otherDevice) && SHOW_QR.has(signing.hint ?? '') && (
                  <img className="bankid-qr" src={signing.qr} alt="QR-kod för BankID" />
                )}
                {needsRestart && (
                  <button type="button" className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={busy}
                    onClick={restartSigning}>
                    Starta om
                  </button>
                )}
                {signing.autoStartToken && SHOW_QR.has(signing.hint ?? '') && (
                  <a ref={appLinkRef} className={isMobile() && !otherDevice ? 'btn-primary' : 'btn-secondary'}
                    href={bankIdAppLink(signing.autoStartToken, returnUrl())}
                    onClick={() => {
                      // iOS kan öppna offertsidan i en ny flik: en kort kopia av token, aldrig i adressen.
                      if (returnsToPage()) rememberReturnToken(requestId, token)
                      setOtherDevice(false)
                      setLaunched(true)
                    }}>
                    {isMobile() && !otherDevice ? 'Öppna BankID' : 'Öppna BankID på den här enheten'}
                  </a>
                )}
                {isMobile() && !otherDevice && signing.qr && SHOW_QR.has(signing.hint ?? '') && (
                  <button type="button" className="btn-secondary" disabled={busy}
                    onClick={() => { setLaunched(false); setOtherDevice(true) }}>
                    BankID på en annan enhet
                  </button>
                )}
                {signing.hint !== 'checking' && (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={cancelSigning}>
                    Avbryt
                  </button>
                )}
              </>
            )}
          </div>

          {mode === 'accept' && (
            <div className="catering-actions" role="group" aria-label="Godkänn utan BankID">
              <p>
                Har du inte svenskt BankID kan du godkänna offerten här. Vi sparar ditt namn, tidpunkten och vilken
                version du godkände.
              </p>
              <label className="booking-field booking-field--wide">
                Ditt namn
                <input autoComplete="name" value={acceptForm.name}
                  onChange={(e) => setAcceptForm({ ...acceptForm, name: e.target.value })} />
              </label>
              {request.customerType === 'company' && (
                <>
                  <label className="booking-field booking-field--wide">
                    Din roll i företaget
                    <input autoComplete="organization-title" value={acceptForm.role}
                      onChange={(e) => setAcceptForm({ ...acceptForm, role: e.target.value })} />
                  </label>
                  <label className="booking-check">
                    <input type="checkbox" checked={acceptForm.authority}
                      onChange={(e) => setAcceptForm({ ...acceptForm, authority: e.target.checked })} />
                    <span>Jag har rätt att teckna avtal för {request.companyName ? <span translate="no">{request.companyName}</span> : 'företaget'}.</span>
                  </label>
                </>
              )}
              <label className="booking-check">
                <input type="checkbox" checked={acceptForm.terms}
                  onChange={(e) => setAcceptForm({ ...acceptForm, terms: e.target.checked })} />
                <span>
                  {legacy
                    ? 'Jag godkänner offerten och villkoren. Avtalet blir bindande.'
                    : 'Jag godkänner offerten och villkoren. Avtalet blir bindande när restaurangen också har signerat.'}
                </span>
              </label>
              <button type="button" className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={busy} onClick={() => void send()}>
                Godkänn offerten
              </button>
              <BackButton onClick={() => setMode(null)} />
            </div>
          )}

          {(mode === 'change' || mode === 'reject') && (
            <div className="catering-actions" role="group" aria-label={mode === 'change' ? 'Be om ändringar' : 'Avböj offerten'}>
              <label className="booking-field booking-field--wide">
                {mode === 'change' ? 'Vad vill du ändra?' : 'Varför avböjer du? (valfritt)'}
                <textarea rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
              </label>
              <button type="button" className="btn-primary" disabled={busy || (mode === 'change' && !message.trim())}
                onClick={() => void send()}>
                {mode === 'change' ? 'Skicka till restaurangen' : 'Avböj offerten'}
              </button>
              <BackButton onClick={() => setMode(null)} />
            </div>
          )}

          {request.status === 'change_requested' && request.changeMessage && (
            <p className="order-hint">Du skrev: ”{request.changeMessage}”. Du får en ny offert via mejl och sms.</p>
          )}
          {(request.signedBy || request.customerSignedAt) && (
            <p className="order-hint">
              {request.signedBy
                ? `${request.signedMethod === 'simple_acceptance' ? 'Godkänd' : 'Signerad med BankID'} av ${request.signedBy}`
                : 'Signerad av dig'}
              {(request.customerSignedAt ?? request.signedAt) ? ` ${(request.customerSignedAt ?? request.signedAt)!.slice(0, 10)}` : ''}.
            </p>
          )}
          {BOUND.includes(request.status) && request.restaurantSignedAt && (
            <p className="order-hint">{`Signerad av restaurangen ${request.restaurantSignedAt.slice(0, 10)}.`}</p>
          )}
          {awaitingConfirm && (justPaid === 'paid'
            ? <PaidStamp text="Betalt" next="Tack! Vi bekräftar betalningen hos restaurangen - sidan uppdateras av sig själv." />
            : <PaidStamp pending text="Betalningen behandlas" next="Sidan uppdateras av sig själv när den är klar." />
          )}
          {request.canPay && !awaitingConfirm && payment && (
            <PaymentTicket
              publishableKey={config.stripe.publishableKey}
              stripeAccount={payment.stripeAccount}
              clientSecret={payment.clientSecret}
              title="Betala cateringen"
              summary={
                <div className="cart-total">
                  <span>Totalt inkl. moms</span>
                  <span>{request.offer ? kronor(request.offer.total) : ''}</span>
                </div>
              }
              payLabel={`Betala ${request.offer ? kronor(request.offer.total) : ''}`.trim()}
              onPaid={paid}
              onBack={() => setPayment(null)}
              backLabel="Inte nu"
            />
          )}
          {request.canPay && !awaitingConfirm && !payment && (
            <div className="catering-actions">
              {!request.paid && <p>Båda har signerat. Betala här för att bekräfta beställningen.</p>}
              {params.get('betalning') === 'avbruten' && (
                <p className="notice" role="status">Betalningen avbröts - inget har dragits. Signaturen gäller fortfarande.</p>
              )}
              {waitedOut && (
                <p className="notice" role="status">
                  Vi har inte fått någon bekräftelse på betalningen. Har inget dragits kan du betala igen.
                </p>
              )}
              <button type="button" className={`btn-primary${busy ? ' is-busy' : ''}`} disabled={busy} onClick={() => void pay()}>
                {busy
                  ? <><span className="spinner" aria-hidden="true" />Förbereder betalningen…</>
                  : `Betala ${request.offer ? kronor(request.offer.total) : ''}`.trim()}
              </button>
            </div>
          )}
          {request.status === 'signed' && request.customerType === 'company' && (
            <p className="order-hint">Båda har signerat. Fakturan skickas till din e-post.</p>
          )}
          {request.invoiceUrl && (
            <p className="order-hint">
              Faktura {request.invoiceNumber}: <a href={request.invoiceUrl} target="_blank" rel="noreferrer">visa och betala</a>
            </p>
          )}
          {request.status === 'declined' && request.declineReason && <p className="order-hint">”{request.declineReason}”</p>}
          {request.status === 'cancelled' && (
            <p className="order-hint">
              {request.cancelReason ? `”${request.cancelReason}” ` : ''}Det du har betalat betalas tillbaka.
            </p>
          )}
          {['declined', 'rejected', 'expired'].includes(request.status) && (
            <p className="order-hint"><Link to="/catering">Gör en ny förfrågan</Link></p>
          )}
          {request.location?.phoneNumber && (
            <p className="cell-muted">Frågor? Ring <PhoneLink phone={request.location.phoneNumber} />{request.location.email ? ` eller mejla ${request.location.email}` : ''}.</p>
          )}
        </>
      )}
    </section>
  )
}
