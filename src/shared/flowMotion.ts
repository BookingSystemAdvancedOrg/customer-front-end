/**
 * Små rörelser i flödena som site-kit ritar, utan att röra deras tillstånd:
 *
 * - Dagraden i Boka bord (.booking-dates) får data-scroll-end="false" så
 *   länge det finns fler dagar åt sidan; kanten tonar då ut (booqy-look.css)
 *   i stället för att klippa en dag på mitten.
 * - När gästen väljer en dag eller en tid och nästa steg (nästa kvitto)
 *   ligger nedanför fönstret, rullas det fram precis så mycket att det
 *   syns. Bara efter gästens eget klick, aldrig av sig själv.
 *
 * Sätter bara data-attribut och rullar; React äger allt annat.
 */

const ROW = '.booking-dates'
const PICK = '.booking-dates .date-tile, .booking-times button'

export function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Sätter data-scroll-end på en rullbar rad: "true" när inget mer finns åt sidan. */
export function markScrollEnd(row: HTMLElement) {
  const max = row.scrollWidth - row.clientWidth
  // RTL rullar åt negativt håll i moderna webbläsare
  const at = Math.abs(row.scrollLeft)
  const end = max <= 1 || at >= max - 1
  const value = end ? 'true' : 'false'
  if (row.dataset.scrollEnd !== value) row.dataset.scrollEnd = value
}

/** Nästa kvitto efter det som innehåller elementet, om det ligger under fönstret: rulla fram det. */
export function revealNextStep(from: Element) {
  const step = from.closest('.booking-step')
  let next = step?.nextElementSibling ?? null
  while (next && !next.classList.contains('booking-step')) next = next.nextElementSibling
  if (!(next instanceof HTMLElement)) return
  const top = next.getBoundingClientRect().top
  if (top < window.innerHeight - 96) return
  next.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
}

let installed = false

export function installFlowMotion() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true

  const rows = new WeakSet<HTMLElement>()
  let queued = false
  const scan = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      document.querySelectorAll<HTMLElement>(ROW).forEach((row) => {
        markScrollEnd(row)
        if (rows.has(row)) return
        rows.add(row)
        row.addEventListener('scroll', () => markScrollEnd(row), { passive: true })
      })
    })
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true })
  window.addEventListener('resize', scan)
  scan()

  document.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target.closest(PICK) : null
    if (!target || (target as HTMLButtonElement).disabled) return
    // nästa steg kan dyka upp först när valet har ritats
    requestAnimationFrame(() => requestAnimationFrame(() => revealNextStep(target)))
  })
}
