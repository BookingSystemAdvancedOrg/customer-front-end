import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/**
 * (i) bredvid en knapp eller rubrik: förklaringen står här i stället för en
 * extra rad på sidan. Tryck (eller fokus och Enter) visar och döljer den,
 * Esc, att lämna knappen och ett tryck någon annanstans stänger (iPhone och
 * iPad fokuserar inte knappen vid tryck, så blur kommer aldrig där); på en
 * dator syns den också vid hover.
 */
export function InfoTip({ children, label = 'Mer information' }: { children: ReactNode; label?: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  return (
    <span className="info-tip" ref={root}>
      <button
        type="button"
        className="info-tip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={id}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault()
            setOpen(false)
          }
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <path d="M12 7.5v.01" />
        </svg>
      </button>
      <span id={id} role="tooltip" className={`info-tip-pop${open ? ' is-open' : ''}`}>
        {children}
      </span>
    </span>
  )
}
