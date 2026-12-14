import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

/** Gästen vill ha mindre rörelse (operativsystemets inställning). */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Längsta tid en utgång får ta innan rutan tas bort ändå (om animationen
 * aldrig körs, till exempel när en sajt stängt av den i sin egen CSS).
 */
export const EXIT_FALLBACK_MS = 320

/**
 * Håller kvar en ruta medan den stänger: `open` false ger först `closing`
 * (rutan får sin stängklass och spelar utgången), och när utgångens
 * animation på `ref` är klar (animationend, eller efter EXIT_FALLBACK_MS)
 * är `mounted` false. Bara rutans egen animation räknas, inte de som
 * bubblar upp från innehållet. Öppnas rutan igen under utgången är den
 * öppen direkt och `resumed` är true tills den stängs igen: då ska rutan
 * inte spela sin öppning från början (den hoppade annars till osynlig och
 * föll in på nytt). Med reducerad rörelse stängs den på en gång.
 */
export function useExit(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
): { mounted: boolean; closing: boolean; resumed: boolean } {
  const [mounted, setMounted] = useState(open)
  const [prevOpen, setPrevOpen] = useState(open)
  const [resumed, setResumed] = useState(false)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      // Fortfarande monterad = utgången pågick.
      setResumed(mounted)
      setMounted(true)
    } else {
      setResumed(false)
      if (prefersReducedMotion()) setMounted(false)
    }
  }
  const closing = mounted && !open

  useEffect(() => {
    if (!closing) return
    const el = ref.current
    const done = (e: Event) => {
      if (e.target === el) setMounted(false)
    }
    el?.addEventListener('animationend', done)
    const timer = window.setTimeout(() => setMounted(false), EXIT_FALLBACK_MS)
    return () => {
      el?.removeEventListener('animationend', done)
      window.clearTimeout(timer)
    }
  }, [closing, ref])

  return { mounted, closing, resumed: resumed && !closing }
}
