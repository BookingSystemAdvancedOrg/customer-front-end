import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useExit } from './useExit'
import { useLocationInfo } from './useLocationInfo'
import { useModalFocus } from './useModalFocus'

/**
 * Öppettider som modal: den valda platsens öppettider per veckodag
 * (intilliggande dagar med samma tider ihopslagna). Stängd glider rutan
 * kort uppåt och tonas bort med bakgrunden (`--closing`) innan den tas bort;
 * fokus går tillbaka till knappen som öppnade den med en gång.
 */
export function OpeningHoursModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const { openingHours, specialDays } = useLocationInfo()
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useModalFocus({ active: open, panelRef, initialRef: closeRef, onClose })

  const { mounted, closing, resumed } = useExit(open, panelRef)
  if (!mounted) return null

  return createPortal(
    // Under utgången går rutan inte att nå (inert) och tar inga tryck.
    <div
      className={`opening-hours-modal-root${closing ? ' opening-hours-modal-root--closing' : ''}${resumed ? ' opening-hours-modal-root--resumed' : ''}`}
      inert={closing}
    >
      <button
        type="button"
        className="opening-hours-modal-backdrop"
        aria-label="Stäng öppettider"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="opening-hours-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="opening-hours-modal-header">
          <h2 id={titleId} className="opening-hours-modal-heading">
            Öppettider
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="opening-hours-modal-close"
            onClick={onClose}
            aria-label="Stäng öppettider"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <table className="opening-hours-table" dir="ltr">
          <tbody>
            {openingHours.map((row) => (
              <tr key={row.days}>
                <th scope="row">{row.days}</th>
                <td>{row.hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {specialDays.length > 0 && (
          <>
            <h3 className="opening-hours-special-heading">Avvikande öppettider</h3>
            <table className="opening-hours-table" dir="ltr">
              <tbody>
                {specialDays.map((row) => (
                  <tr key={row.date}>
                    <th scope="row">{row.label}</th>
                    <td>{row.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
