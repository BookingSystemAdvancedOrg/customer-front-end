import { useEffect, useRef } from 'react'

/**
 * Kör `run` när fliken visas igen eller nätet kommer tillbaka, och med jämna
 * mellanrum så länge den syns. En flik i bakgrunden frågar aldrig.
 */
export function useWhileVisible(run: () => void, everyMs: number, on = true): void {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  useEffect(() => {
    if (!on) return
    const tick = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    const timer = setInterval(tick, everyMs)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('online', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('online', tick)
    }
  }, [everyMs, on])
}
