import { useEffect, useSyncExternalStore, type RefObject } from 'react'

/** Startsidans två stora knappar: syns de, eller har gästen rullat förbi dem? */
let gone = false
const listeners = new Set<() => void>()

function set(next: boolean) {
  if (next === gone) return
  gone = next
  listeners.forEach((l) => l())
}

/** Sidan med knapparna talar om när de lämnar bilden, under sidhuvudet räknat. */
export function useTrackHeroActions(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const header = document.querySelector('.site-header')?.getBoundingClientRect().height ?? 0
    const io = new IntersectionObserver(([entry]) => set(!entry.isIntersecting), { rootMargin: `-${Math.round(header)}px 0px 0px 0px` })
    io.observe(el)
    return () => {
      io.disconnect()
      set(false)
    }
  }, [ref])
}

/** true när gästen rullat förbi knapparna. */
export function useHeroActionsGone(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => gone,
  )
}
