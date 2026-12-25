import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Menu, openStatus, sitePages, todayHours, useSite } from '@booqy/site-kit'
import { useTrackHeroActions } from '../../shared/heroActions'

const PRINTED = 'booqy-today-printed'

/** Kvittot matas ut en gång per besök; sedan ligger det bara där. */
function usePrintOnce(): boolean {
  const [print] = useState(() => {
    try {
      return sessionStorage.getItem(PRINTED) === null
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(PRINTED, '1')
    } catch {
      // privat läge utan lagring: kvittot matas ut varje gång, det gör inget
    }
  }, [])
  return print
}

/** Bokningsflödet hämtas när gästen siktar på Boka bord, så att sidbytet har något att visa direkt. */
const prefetchBooking = () => {
  void sitePages.booking().catch(() => undefined)
}

/**
 * Startsidan: restaurangen (namn, tagline, öppet just nu, foto eller
 * restaurangens färg) med de två viktigaste knapparna, Beställ och Boka
 * bord, och sedan hela menyn (site-kit:s Menu). Utan foto ligger dagens
 * kvitto i heron: idag, tiderna, öppet just nu och adressen.
 */
export default function MenyPage() {
  const { config, location } = useSite()
  const { tenant } = config
  const tz = location.timezone ?? 'Europe/Stockholm'
  const status = openStatus(location.businessHours ?? {}, location.specialDays ?? [], tz)
  const canOrder = Boolean(tenant.features.ordering && location.ordering?.pickup)
  const canBook = Boolean(tenant.features.reservations)
  const photo = Boolean(tenant.branding.heroImageUrl)
  const print = usePrintOnce()
  const actionsRef = useRef<HTMLDivElement>(null)
  useTrackHeroActions(actionsRef)
  const ranges = photo ? [] : todayHours(location.businessHours ?? {}, location.specialDays ?? [], tz)

  // Boka bord är startsidans viktigaste väg: flödet hämtas när sidan är
  // still, så att knappen kan bli sidans rubrik i sidbytet (motion.css).
  useEffect(() => {
    if (!canBook) return
    const idle = window.requestIdleCallback
    if (idle) {
      const id = idle(prefetchBooking, { timeout: 3000 })
      return () => window.cancelIdleCallback(id)
    }
    const t = window.setTimeout(prefetchBooking, 1500)
    return () => window.clearTimeout(t)
  }, [canBook])

  return (
    <>
      <section className={`home-hero${photo ? ' home-hero--photo' : ' home-hero--today'}`}>
        {photo && <img className="home-hero-img" src={tenant.branding.heroImageUrl!} alt="" />}
        <div className="home-hero-body">
          <h1>{location.name && config.locations.length > 1 ? location.name : tenant.name}</h1>
          {tenant.branding.tagline && <p className="home-hero-tagline">{tenant.branding.tagline}</p>}
          {photo && (
            <div className="home-hero-meta">
              <p className={`home-hero-status${status.open ? ' is-open' : ''}`}>
                <span className="open-chip-dot" aria-hidden="true" />
                {status.text}
              </p>
              {location.address ? <p className="home-hero-address">{location.address}</p> : null}
            </div>
          )}
          {(canOrder || canBook) && (
            <div className="home-hero-actions" ref={actionsRef}>
              {canOrder && (
                <Link className="action action--primary" to="/bestall" viewTransition>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1.2 10.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
                  Beställ mat
                </Link>
              )}
              {canBook && (
                <Link
                  className={`action${canOrder ? ' action--secondary' : ' action--primary'}`}
                  to="/boka-bord"
                  viewTransition
                  onPointerEnter={prefetchBooking}
                  onFocus={prefetchBooking}
                  onTouchStart={prefetchBooking}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5" /><circle cx="12" cy="3.5" r="1.5" /><circle cx="12" cy="20.5" r="1.5" /><circle cx="3.5" cy="12" r="1.5" /><circle cx="20.5" cy="12" r="1.5" /></svg>
                  Boka bord
                </Link>
              )}
            </div>
          )}
        </div>
        {!photo && (
          <div className="today-receipt">
            <div className={`today-receipt-paper${print ? ' is-printing' : ''}`}>
              <p className="today-receipt-head">Idag</p>
              <ul className="today-receipt-hours" aria-label="Öppettider idag">
                {ranges.length ? (
                  ranges.map((r) => (
                    <li key={`${r.opensAt}-${r.closesAt}`}>
                      <span>Öppet</span>
                      <span>{`${r.opensAt}-${r.closesAt}`}</span>
                    </li>
                  ))
                ) : (
                  <li>
                    <span>Stängt</span>
                  </li>
                )}
              </ul>
              <p className={`today-receipt-status home-hero-status${status.open ? ' is-open' : ''}`}>
                <span className="open-chip-dot" aria-hidden="true" />
                {status.text}
              </p>
              {location.address ? <p className="today-receipt-address" translate="no">{location.address}</p> : null}
            </div>
          </div>
        )}
      </section>

      <Menu />
    </>
  )
}
