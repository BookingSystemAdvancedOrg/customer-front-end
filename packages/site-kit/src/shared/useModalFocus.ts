import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * Det en modal ruta ska göra för tangentbord och skärmläsare: fokus in när
 * den öppnas (på `initialRef`), Tab stannar i panelen, Escape stänger, sidan
 * bakom scrollar inte och fokus går tillbaka till det som öppnade rutan.
 */
export function useModalFocus({
  active = true,
  panelRef,
  initialRef,
  onClose,
}: {
  active?: boolean
  panelRef: RefObject<HTMLElement | null>
  initialRef: RefObject<HTMLElement | null>
  onClose: () => void
}): void {
  // Senaste onClose utan att effekten körs om (och flyttar fokus) vid varje render.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!active) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    initialRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      const panel = panelRef.current
      if (e.key !== 'Tab' || !panel) return
      const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const current = document.activeElement
      const inside = current instanceof Node && panel.contains(current)
      if (e.shiftKey && (current === first || !inside)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (current === last || !inside)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const prev = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.documentElement.style.overflow = prev
      if (opener?.isConnected) opener.focus()
    }
  }, [active, panelRef, initialRef])
}
