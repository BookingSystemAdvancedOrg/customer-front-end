import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, Button, Printing } from '@booqy/brand'
import './ko.css'
import { ApiError } from '../../shared/api'
import { botCheckMessage } from '../../shared/botCheckMessage'
import { clock } from '../../shared/clock'
import { openStatus } from '../../shared/locationApi'
import { PhoneLink } from '../../shared/PhoneLink'
import { PhoneInput } from '../../shared/PhoneInput'
import { Select } from '../../shared/Select'
import { toE164 } from '../../shared/phone'
import { useSite } from '../../shared/SiteContext'
import { useLocationInfo } from '../../shared/useLocationInfo'
import {
  ERRORS,
  acceptTable,
  joinQueue,
  leaveQueue,
  newEntryId,
  queueStatus,
  storeToken,
  storedToken,
  type QueueStatus,
} from './koApi'

const REFRESH_MS = 20_000

function message(err: unknown, fallback: string): string {
  const botCheck = botCheckMessage(err)
  if (botCheck) return botCheck
  if (err instanceof ApiError) {
    const code = String(err.body.code ?? err.body.error ?? '')
    if (ERRORS[code]) return ERRORS[code]
    if (err.status === 404) return 'Kön finns inte längre. Fråga personalen.'
  }
  return fallback
}

/** /ko och /ko#<token>: ställ dig i kö, se din plats, ta bordet eller lämna kön. */
export default function KoPage() {
  const { config, location } = useSite()
  const { phone } = useLocationInfo()
  const [leaving, setLeaving] = useState(false)
  const fromHash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : ''
  const [token, setToken] = useState<string | null>(fromHash || storedToken(location.locationId))
  const [status, setStatus] = useState<QueueStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [booked, setBooked] = useState(false)
  // Statusen gick inte att hämta (nät, 429, 5xx): gästen får försöka igen i stället för anmälan.
  const [loadFailed, setLoadFailed] = useState(false)

  const refresh = useCallback(async () => {
    if (!token) return
    try {
      setStatus(await queueStatus(token))
      setLoadFailed(false)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        storeToken(location.locationId, null)
        setToken(null)
        setStatus(null)
      } else {
        setLoadFailed(true)
      }
    }
  }, [token, location.locationId])

  useEffect(() => {
    if (!token) return
    storeToken(location.locationId, token)
    void refresh()
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [token, refresh, location.locationId])

  // Länken i sms:et (token) gäller även när restaurangen bara lägger till gäster själv:
  // 'publicJoin' styr om man får ställa sig i kö på sajten, inte om man får se sin plats.
  const publicJoin = location.waitlist?.publicJoin
  if (!config.tenant.features?.waitlist || (!token && !publicJoin)) {
    return (
      <section className="page-hero page-prose ko-page" data-bq-theme="restaurant">
        <h1>Kö</h1>
        <p>{`${location.name} har ingen kö via hemsidan just nu.`} <Link to="/boka-bord">Boka bord</Link>{phone ? <> eller ring <PhoneLink phone={phone} />.</> : '.'}</p>
      </section>
    )
  }

  function joinAgain() {
    storeToken(location.locationId, null)
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    setToken(null)
    setStatus(null)
    setError(null)
    setBooked(false)
    setLeaving(false)
    setLoadFailed(false)
  }

  async function act(fn: () => Promise<void>, fallback: string) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(message(err, fallback))
    } finally {
      setBusy(false)
    }
  }

  if (token && status) {
    const offered = status.status === 'offered' && status.offer
    const done = status.status !== 'waiting' && status.status !== 'offered'
    return (
      <section className="page-hero page-prose ko-page" data-bq-theme="restaurant" aria-live="polite">
        <h1>Din plats i kön</h1>
        {status.status === 'waiting' ? (
          <p>Du är nummer <strong>{status.position}</strong> i kön hos <span translate="no">{status.locationName}</span>. Vi sms:ar när ditt bord är klart.</p>
        ) : null}
        {offered ? (
          <Bar variant="banner" tone="success">{`Ditt bord är klart kl. ${status.offer!.startTime}! Bekräfta senast ${clock(status.offer!.expiresAt)}.`}</Bar>
        ) : null}
        {status.status === 'booked' || booked ? <Bar variant="banner" tone="success">Bordet är ditt. Välkommen in!</Bar> : null}
        {status.status === 'seated' ? <p>Du har fått ett bord. Välkommen!</p> : null}
        {status.status === 'expired' ? <p>{ERRORS.hold_expired}</p> : null}
        {status.status === 'left' || status.status === 'removed' ? <p>Du står inte längre i kön.</p> : null}
        {error ? <Bar variant="banner" tone="danger">{error}</Bar> : null}
        {status.status === 'waiting' || offered ? (
          <Bar variant="action" label="Din plats i kön">
            {offered && !leaving ? (
              <Button variant="primary" busy={busy} busyLabel="Skickar…"
                onClick={() => void act(async () => { await acceptTable(token); setBooked(true); await refresh() }, 'Det gick inte att ta bordet.')}>
                Ta bordet
              </Button>
            ) : null}
            {leaving ? (
              <>
                <Button variant="secondary" busy={busy} busyLabel="Skickar…"
                  onClick={() => void act(async () => { await leaveQueue(token); setLeaving(false); await refresh() }, 'Det gick inte att lämna kön.')}>
                  Ja, lämna kön
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setLeaving(false)}>Avbryt</Button>
              </>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={() => setLeaving(true)}>Lämna kön</Button>
            )}
          </Bar>
        ) : null}
        {done && publicJoin ? <Button variant="primary" onClick={joinAgain}>Ställ dig i kö igen</Button> : null}
      </section>
    )
  }

  if (token) {
    return (
      <section className="page-hero page-prose ko-page" data-bq-theme="restaurant" aria-live="polite">
        <h1>Din plats i kön</h1>
        {loadFailed ? (
          <>
            <p role="alert">
              Vi kunde inte hämta din plats i kön. Försök igen, eller fråga personalen.
            </p>
            <Button variant="primary" onClick={() => { setLoadFailed(false); void refresh() }}>Försök igen</Button>
          </>
        ) : (
          <Printing label="Hämtar din plats i kön" />
        )}
      </section>
    )
  }

  // setStatus(null): ett sent svar om den förra platsen får inte visas som den nya.
  return <JoinForm onJoined={(t) => { window.location.hash = t; setStatus(null); setToken(t) }} />
}

function JoinForm({ onJoined }: { onJoined: (token: string) => void }) {
  const { config, location } = useSite()
  const [entryId] = useState(newEntryId)
  const [name, setName] = useState('')
  const [party, setParty] = useState(2)
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const out = await joinQueue(location.locationId, {
        entryId, name: name.trim(), partySize: party, phone: toE164(phone),
      })
      onJoined(out.token)
    } catch (err) {
      setError(message(err, 'Det gick inte att ställa dig i kö. Försök igen.'))
    } finally {
      setBusy(false)
    }
  }

  // Utan några öppettider alls går det inte att säga att det är stängt.
  const status = openStatus(location.businessHours ?? {}, location.specialDays ?? [], location.timezone || undefined)
  const hasHours = Object.values(location.businessHours ?? {}).some((day) => day?.length)
  const closed = !status.open && (hasHours || status.text !== 'Stängt')
  if (closed && !/^Öppnar \d/.test(status.text)) {
    return (
      <section className="page-hero page-prose ko-page" data-bq-theme="restaurant">
        <h1>Kö</h1>
        <p>{`${location.name} är stängt just nu.${status.text === 'Stängt' ? '' : ` ${status.text}.`}`}</p>
        {config.tenant.features.reservations ? <p><Link to="/boka-bord">Boka bord</Link></p> : null}
      </section>
    )
  }

  return (
    <section className="page-hero page-prose ko-page" data-bq-theme="restaurant">
      <h1>Kö</h1>
      <p>{closed
        ? `${location.name} är stängt just nu. ${status.text}. Ställ dig i kö redan nu så sms:ar vi när ett bord blir ledigt i dag.`
        : `Alla bord hos ${location.name} är upptagna just nu. Ställ dig i kö så sms:ar vi när ett bord blir ledigt i dag.`}</p>
      <form onSubmit={submit} noValidate>
        <div className="booking-grid">
          <label className="booking-field">
            <span>Namn</span>
            <input autoComplete="name" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="booking-field">
            <label htmlFor="ko-party-size">Antal personer</label>
            <Select
              id="ko-party-size"
              value={String(party)}
              onChange={(v) => setParty(Number(v))}
              options={Array.from({ length: 20 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
            />
          </div>
          <label className="booking-field">
            <span>Mobilnummer</span>
            <PhoneInput value={phone} onChange={setPhone} />
          </label>
        </div>
        <p className="guest-notice">
          Vi använder ditt namn och mobilnummer för att hålla din plats i kön och sms:a när bordet är klart.{' '}
          {`Uppgifterna raderas 30 dagar efter dagen. ${config.tenant.name} är personuppgiftsansvarig.`}{' '}
          <Link to="/integritetspolicy" target="_blank" rel="noopener">Läs integritetspolicyn</Link>
        </p>
        {error ? <Bar variant="banner" tone="danger">{error}</Bar> : null}
        <Button type="submit" variant="primary" busy={busy} busyLabel="Skickar…"
          disabled={!name.trim() || !phone.trim()}>
          Ställ mig i kö
        </Button>
      </form>
    </section>
  )
}
