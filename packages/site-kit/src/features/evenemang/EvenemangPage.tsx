import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, Button, Printing } from '@booqy/brand'
import './evenemang.css'
import { useSite } from '../../shared/SiteContext'
import { eventImage, holdsSeats, isNotFound, kr, listEvents, time, type PublicEventSummary } from './eventsApi'

type State = { kind: 'loading' } | { kind: 'ready'; events: PublicEventSummary[] } | { kind: 'error' }

/** Biljettens talong: "FRE 20 NOV" i restaurangens tidszon. */
function stub(iso: string, tz?: string | null): string[] {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ['', '', '']
  const format = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(date)
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = format(tz || 'Europe/Stockholm')
  } catch {
    parts = format('Europe/Stockholm')
  }
  return (['weekday', 'day', 'month'] as const).map((type) => (parts.find((p) => p.type === type)?.value ?? '').replace('.', '').toUpperCase())
}

/**
 * /evenemang: restaurangens kommande evenemang (K15), närmaste först, som
 * biljetter; slutsålda sist. Utan funktionen svarar API:t 404 och sidan visar
 * bara att inget finns.
 */
export default function EvenemangPage() {
  const { config, location } = useSite()
  const tz = location.timezone
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let live = true
    listEvents(location.locationId)
      .then((out) => live && setState({ kind: 'ready', events: Array.isArray(out?.events) ? out.events.map((ev) => ({ ...ev, soldOut: ev.soldOut && !holdsSeats(ev.eventId) })) : [] }))
      .catch((err) => live && setState(isNotFound(err) ? { kind: 'ready', events: [] } : { kind: 'error' }))
    return () => {
      live = false
    }
  }, [location.locationId, reloadKey])

  return (
    <section className="page-hero page-prose evenemang-page" data-bq-theme="restaurant">
      <h1>Evenemang</h1>
      {state.kind === 'loading' ? <Printing label="Hämtar evenemang" /> : null}
      {state.kind === 'error' ? (
        <>
          <Bar variant="banner" tone="danger">Evenemangen gick inte att hämta just nu. Kontrollera anslutningen och försök igen.</Bar>
          <Button variant="primary" onClick={() => { setState({ kind: 'loading' }); setReloadKey((n) => n + 1) }}>Försök igen</Button>
        </>
      ) : null}
      {state.kind === 'ready' && state.events.length === 0 ? (
        <>
          <p>Inga evenemang just nu.</p>
          <p className="evenemang-actions">
            {config.tenant.features.reservations ? <Link className="btn-primary" to="/boka-bord">Boka bord</Link> : null}
            <Link className="btn-secondary" to="/meny">Se menyn</Link>
          </p>
        </>
      ) : null}
      {state.kind === 'ready' && state.events.length > 0 ? (
        <ul className="evenemang-list">
          {[...state.events].sort((a, b) => Number(a.soldOut) - Number(b.soldOut)).map((ev) => {
            const image = eventImage(ev)
            const [weekday, day, month] = stub(ev.nextOccurrence, tz)
            return (
              <li key={ev.eventId} className={`evenemang-item guest-receipt${ev.soldOut ? ' is-sold-out' : ''}`}>
                {image ? <img className="evenemang-item__img" src={image.src} alt={image.alt} loading="lazy" width={640} height={360} /> : null}
                <p className="evenemang-item__stub"><span>{weekday} </span><strong>{day} </strong><span>{month}</span></p>
                <div className="evenemang-item__text">
                  <h2 className="evenemang-item__title">
                    <Link to={`/evenemang/${encodeURIComponent(ev.eventId)}`}>{ev.title}</Link>
                  </h2>
                  <p className="evenemang-item__meta">
                    {`${time(ev.nextOccurrence, tz)}, `}
                    {ev.soldOut ? <strong>Slutsålt</strong> : ev.fromPriceSek > 0 ? `från ${kr(ev.fromPriceSek)}` : 'gratis'}
                    {ev.moreDates ? <span>{` · +${ev.moreDates}\u00a0datum`}</span> : null}
                  </p>
                </div>
                <span className="evenemang-item__arrow" aria-hidden="true">→</span>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
