import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Plate } from './Plate'
import { useExit } from './useExit'
import { useModalFocus } from './useModalFocus'
import { allergenText, menuImagePosition, menuImageUrl } from '../features/meny/menuApi'
import { DIETARY_LABEL } from '../features/catering/cateringApi'

/**
 * En rätt i en egen ruta: stort foto (eller tallriken med första bokstaven),
 * hela beskrivningen, kost och allergener och (på menyn) priset. Samma ruta
 * för menyn och cateringen; priset kommer som färdig text och är valfritt:
 * cateringen visar aldrig ett pris per rätt (bara offertens summor), så där
 * saknas det. `children` blir rutans fot, till exempel cateringens antal.
 * På telefon glider rutan upp nerifrån och ner igen när den stängs; på bredare
 * skärmar tonas den bort. Stängd (`open` false) spelar rutan sin utgång
 * (`--closing`, ungefär 200 ms) innan den tas bort, så anroparen ska hålla
 * kvar rätens uppgifter medan den lämnar. Under utgången är rutan `inert`
 * och fokus har redan gått tillbaka till det som öppnade den.
 *
 * Fokus flyttas in när rutan öppnas, Tab stannar i den, Escape stänger och
 * fokus går tillbaka dit den kom ifrån. Sidan bakom scrollar inte.
 */
export function DishSheet({
  open = true,
  name,
  description,
  imageKey,
  imageFocus,
  allergens,
  dietary,
  priceText,
  allergenLine = allergenText(allergens),
  extra,
  onClose,
  children,
}: {
  /** False: rutan spelar sin utgång och tas sedan bort (standard true). */
  open?: boolean
  name: string
  description?: string | null
  /** Menybildens nyckel (menu-images/...); utan den visas tallriken. */
  imageKey?: string | null
  imageFocus?: { x: number; y: number } | null
  /** EU-allergener som koder (ALLERGEN_LABEL). */
  allergens?: string[]
  /** Kost som koder (DIETARY_LABEL). */
  dietary?: string[]
  /** Utan pris (cateringen) visas ingen prisrad. */
  priceText?: string
  /** Allergenraden; utan den visas "Innehåller: ..." när rätten har allergener. */
  allergenLine?: string | null
  /** Mellan allergenerna och foten, till exempel tillvalen. */
  extra?: ReactNode
  onClose: () => void
  children?: ReactNode
}) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useModalFocus({ active: open, panelRef, initialRef: closeRef, onClose })
  const src = menuImageUrl(imageKey)
  const [failed, setFailed] = useState(false)
  const { mounted, closing, resumed } = useExit(open, panelRef)
  if (!mounted) return null

  return createPortal(
    // Under utgången går rutan inte att nå (inert) och tar inga tryck.
    <div
      className={`opening-hours-modal-root dish-sheet-root${closing ? ' opening-hours-modal-root--closing' : ''}${resumed ? ' opening-hours-modal-root--resumed' : ''}`}
      inert={closing}
    >
      <button type="button" className="opening-hours-modal-backdrop" aria-hidden="true" tabIndex={-1} onClick={onClose} />
      <div
        ref={panelRef}
        className="opening-hours-modal-panel dish-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="opening-hours-modal-header">
          <h2 id={titleId} className="opening-hours-modal-heading dish-sheet-name" translate="no">{name}</h2>
          <button ref={closeRef} type="button" className="opening-hours-modal-close" onClick={onClose} aria-label="Stäng">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        {src && !failed ? (
          <div className="dish-sheet-photo">
            <img
              src={src}
              alt={name}
              decoding="async"
              style={{ objectPosition: menuImagePosition(imageFocus) }}
              onError={() => setFailed(true)}
            />
          </div>
        ) : (
          <div className="dish-sheet-plate">
            <Plate src={null} name={name} size="lg" />
          </div>
        )}
        {description && <p className="dish-sheet-desc">{description}</p>}
        {(dietary?.length || allergenLine) && (
          <div className="dish-sheet-tags">
            {dietary?.length ? (
              <p className="dish-tags">
                {dietary.map((d) => <span key={d} className="dish-tag">{DIETARY_LABEL[d] ?? d}</span>)}
              </p>
            ) : null}
            {allergenLine && <p className="dish-allergens">{allergenLine}</p>}
          </div>
        )}
        {extra}
        {priceText ? <p className="dish-sheet-price">{priceText}</p> : null}
        {children && <div className="dish-sheet-foot">{children}</div>}
      </div>
    </div>,
    document.body,
  )
}
