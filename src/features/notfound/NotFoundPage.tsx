import { Link } from 'react-router-dom'
import { InfoTip } from '../../shared/InfoTip'

/**
 * Okänd adress (felstavad eller gammal länk): säger det rakt ut och visar
 * vägen vidare, bara till sidor restaurangen har. Varför står i (i).
 */
export default function NotFoundPage({ reservations, events }: { reservations: boolean; events: boolean }) {
  return (
    <section className="page-hero page-prose">
      <div className="notfound-head">
        <h1>Sidan finns inte</h1>
        <InfoTip label="Varför?">Adressen kan vara felstavad eller gammal. Här hittar du vidare.</InfoTip>
      </div>
      <div className="home-hero-actions">
        <Link className="btn btn-primary" to="/meny" viewTransition>Meny</Link>
        {reservations && <Link className="btn btn-secondary" to="/boka-bord" viewTransition>Boka bord</Link>}
        {events && <Link className="btn btn-secondary" to="/evenemang" viewTransition>Evenemang</Link>}
      </div>
    </section>
  )
}
