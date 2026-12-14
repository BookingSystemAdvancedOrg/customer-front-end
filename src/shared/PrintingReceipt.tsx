import type { CSSProperties } from 'react'

/** Så länge en laddning får ta innan kvittot syns: snabba sidor blinkar inte. */
export const PRINT_DELAY_MS = 150

/**
 * Laddningen när en sida hämtas: site-kit:s egen utskrift (.printing, samma
 * kvitto som när restaurangen, lokalen eller beställningen laddas), så att
 * gästen ser en och samma laddning överallt. Här läggs bara fördröjningen
 * till (.receipt-delay i site.css).
 *
 * Fördröjningen är ren CSS (--print-delay), inget tillstånd: komponenten är
 * Suspense-reserven, och en tillståndsändring i reserven får React att
 * rendera den väntande sidan på nytt från början (då körs sidans
 * useState-startvärden två gånger, och t.ex. Stripes återkomstparametrar
 * som läses där hinner tas bort).
 */
export function PrintingReceipt({ label = 'Hämtar sidan' }: { label?: string }) {
  return (
    <div className="receipt-delay" style={{ '--print-delay': `${PRINT_DELAY_MS}ms` } as CSSProperties}>
      <div className="printing" role="status" aria-label={label}>
        <span className="printing__label">{label}</span>
        <i /><i /><i /><i />
      </div>
    </div>
  )
}
