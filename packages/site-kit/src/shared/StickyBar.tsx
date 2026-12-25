import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

function useNarrow(max: number): boolean {
  const query = `(max-width: ${max}px)`
  return useSyncExternalStore(
    (l) => {
      const media = window.matchMedia?.(query)
      media?.addEventListener?.('change', l)
      return () => media?.removeEventListener?.('change', l)
    },
    () => window.matchMedia?.(query)?.matches ?? false,
  )
}

/**
 * En tät rad längst ner på smala skärmar med nästa steg. Den göms så länge
 * någon av `targets` (knappen eller kortet den leder till) syns.
 */
export function StickyBar({ targets, max = 600, children }: { targets: (Element | null)[]; max?: number; children: ReactNode }) {
  const narrow = useNarrow(max)
  const [seen, setSeen] = useState(true)
  const [a = null, b = null] = targets

  useEffect(() => {
    const els = [a, b].filter((el) => el !== null)
    if (!narrow || !els.length || typeof IntersectionObserver === 'undefined') {
      setSeen(!els.length)
      return
    }
    const visible = new Set<Element>()
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)
      setSeen(visible.size > 0)
    })
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [narrow, a, b])

  if (!narrow || seen) return null
  return createPortal(<div className="guest-bar">{children}</div>, document.querySelector('.site') ?? document.body)
}

/** Glid till ett ställe på sidan (utan rörelse när gästen har valt det) och sätt fokus där. */
export function glideTo(el: HTMLElement | null | undefined, focus: HTMLElement | null | undefined = el) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  el?.scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  focus?.focus({ preventScroll: true })
}
