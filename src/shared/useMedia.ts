import { useSyncExternalStore } from 'react'

/** Om en mediafråga stämmer just nu; false där matchMedia saknas. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (l) => {
      const media = window.matchMedia?.(query)
      media?.addEventListener('change', l)
      return () => media?.removeEventListener('change', l)
    },
    () => window.matchMedia?.(query).matches ?? false,
  )
}
