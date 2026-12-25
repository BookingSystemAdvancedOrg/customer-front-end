import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPhoneNational, phoneHref, useLocationInfo, useSite, type Weekday } from '@booqy/site-kit'
import { mapsHref } from '../../shared/maps'

/** Hur länge "Adressen är kopierad" står kvar. */
const COPIED_MS = 2400

const DAYS: [Weekday, string][] = [
  ['monday', 'Mån'], ['tuesday', 'Tis'], ['wednesday', 'Ons'], ['thursday', 'Tor'], ['friday', 'Fre'], ['saturday', 'Lör'], ['sunday', 'Sön'],
]

/** Dagens datum och veckodag hos restaurangen (Stockholm om tidszonen är okänd). */
function today(timeZone: string): { date: string; day: string } {
  const now = new Date()
  const read = (tz: string) => ({
    date: new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(now),
    day: new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(now).toLowerCase(),
  })
  try {
    return read(timeZone)
  } catch {
    return read('Europe/Stockholm')
  }
}

/**
 * Kontakt: ring, mejla eller hitta hit med ett tryck, och öppettiderna med
 * dagens rad i fetstil. Allt från den valda platsen i GET /site-config; det
 * som saknas där visas inte.
 */
export default function KontaktPage() {
  const { email, phone, address, specialDays } = useLocationInfo()
  const { config, location } = useSite()
  const [copy, setCopy] = useState<'copied' | 'failed' | null>(null)
  const copiedTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])

  function copyAddress() {
    window.clearTimeout(copiedTimer.current)
    if (!navigator.clipboard?.writeText) return setCopy('failed')
    navigator.clipboard.writeText(email).then(() => {
      setCopy('copied')
      copiedTimer.current = window.setTimeout(() => setCopy(null), COPIED_MS)
    }, () => setCopy('failed'))
  }

  const hours = location.businessHours ?? {}
  const hasHours = specialDays.length > 0 || Object.values(hours).some((ranges) => ranges && ranges.length > 0)
  const now = today(location.timezone ?? 'Europe/Stockholm')
  // Stängt eller andra tider i dag gäller före veckans rad. Är det bara
  // onlinebokningen som är full eller stängd gäller veckans tider som vanligt.
  const day = location.specialDays?.find((d) => d.date === now.date)
  const special = day && day.kind !== 'no_online' && !day.closedIntervals?.length
    ? specialDays.find((row) => row.date === now.date)
    : undefined

  return (
    <section className="contact-card">
      <h1>Kontakt</h1>

      {phone || email || address ? (
        <ul className="contact-ways">
          {phone && (
            <li>
              <a className="action action--primary contact-way" href={phoneHref(phone)}>
                <span>Ring</span>{' '}
                <span translate="no" dir="ltr">{formatPhoneNational(phone)}</span>
              </a>
            </li>
          )}
          {email && (
            <li className="contact-mail">
              <a
                className={`action ${phone ? 'action--secondary' : 'action--primary'} contact-way`}
                href={`mailto:${email}?subject=${encodeURIComponent(`Fråga till ${config.tenant.name}`)}`}
              >
                <span>Mejla</span>{' '}
                <span translate="no">{email}</span>
              </a>
              <button type="button" className="contact-copy" onClick={copyAddress}>
                Kopiera{' '}<span className="sr-only">e-postadressen</span>
              </button>
            </li>
          )}
          {address && (
            <li>
              <a className="action action--secondary contact-way" href={mapsHref(address)} target="_blank" rel="noopener">
                <span>Hitta hit</span>{' '}
                <span translate="no">{address}</span>
              </a>
            </li>
          )}
        </ul>
      ) : (
        <p className="notice" role="status">Kontaktuppgifter saknas just nu.</p>
      )}

      {/* Live-regionen finns alltid, så skärmläsare läser upp texten när den fylls. */}
      <p className="contact-status" role="status" aria-label="Kopiering">
        {copy === 'copied' && (
          <span className="copy-btn-label">
            <svg className="copy-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>
            Adressen är kopierad
          </span>
        )}
        {copy === 'failed' && 'Kunde inte kopiera. Markera adressen och kopiera den själv.'}
      </p>

      {hasHours && <div className="contact-hours">
        <h2>Öppettider</h2>
        <table dir="ltr">
          <tbody>
            {DAYS.map(([day, label]) => (
              <tr key={day} aria-current={day === now.day ? 'date' : undefined}>
                <th scope="row">{label}</th>
                <td>{day === now.day && special ? special.text : (hours[day] ?? []).map((r) => `${r.opensAt}-${r.closesAt}`).join(', ') || 'Stängt'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {specialDays.length > 0 && (
          <>
            <h3>Avvikande öppettider</h3>
            <table dir="ltr">
              <tbody>
                {specialDays.map((row) => (
                  <tr key={row.date} aria-current={row.date === now.date ? 'date' : undefined}>
                    <th scope="row">{row.label}</th>
                    <td>{row.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>}

      {config.tenant.features.reservations && (
        <Link className="action action--secondary" to="/boka-bord" viewTransition>Boka bord</Link>
      )}
    </section>
  )
}
