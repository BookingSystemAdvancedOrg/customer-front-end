import { amountText, cleaningLabel, exVat, kronor } from './cateringApi'
import type { Line, Totals } from './cateringApi'

/** Rätterna gästen valt: namn, antal och (fördelat) andel. Inga priser (D4). */
export function CateringLines({ lines, stale }: { lines: Line[]; stale?: boolean }) {
  return (
    <ul className={`cart-list catering-lines${stale ? ' is-stale' : ''}`}>
      {lines.map((l, i) => (
        <li key={`${l.kind ?? ''}:${l.packageId ?? l.dishId ?? l.menuItemId ?? i}`}>
          <span className="cart-item-name" translate="no">{l.name}</span>
          <span className="cell-muted">{l.percent != null ? `${l.percent} %` : ''}</span>
          <span className="cart-item-price">{amountText(l)}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * Avgifterna som egna rader (leverans, rengöring) och de tre summorna:
 * Pris exkl. moms, Moms och Totalt inkl. moms. Rabatten står som text,
 * utan belopp, först (direkt under rätterna) och aldrig bland avgifterna. `delivery` ersätter leveransraden (kalkylen visar km och
 * "Sätts i offerten").
 */
export function CateringTotals({ totals, estimate, delivery }: {
  totals: Totals
  /** Kalkylen och förfrågan: ett uppskattat pris (bleck "cirka"). */
  estimate?: boolean
  delivery?: { label: string; value: string } | null
}) {
  const fee = totals.cleaningFee ?? 0
  const deliveryRow = delivery === undefined
    ? (totals.deliveryFee > 0 ? { label: 'Leveransavgift', value: kronor(totals.deliveryFee) } : null)
    : delivery
  return (
    <div className="catering-totals">
      {/* Rabatten gäller maten, inte avgifterna: den står direkt under rätterna. */}
      {totals.discountPercent > 0 && (
        <p className="cart-note catering-discount">{`Mängdrabatt ${totals.discountPercent} % på maten ingår`}</p>
      )}
      {deliveryRow && (
        <div className="cart-total"><span>{deliveryRow.label}</span><span>{deliveryRow.value}</span></div>
      )}
      {fee > 0 && (
        <div className="cart-total catering-fee"><span>{cleaningLabel(totals, estimate)}</span><span>{kronor(fee)}</span></div>
      )}
      {estimate && <p className="catering-totals-title">Uppskattat pris</p>}
      <dl className="catering-sums">
        <div><dt>Pris exkl. moms</dt><dd>{kronor(exVat(totals))}</dd></div>
        <div><dt>Moms <small>{totals.vatRate ?? 12} %</small></dt><dd>{kronor(totals.vat)}</dd></div>
        <div className="catering-sum-total"><dt>Totalt inkl. moms</dt><dd>{kronor(totals.total)}</dd></div>
      </dl>
    </div>
  )
}
