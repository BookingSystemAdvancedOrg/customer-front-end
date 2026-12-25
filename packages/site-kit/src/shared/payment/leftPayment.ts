import { useEffect, useRef, useState } from 'react'
import { stripeFor } from './stripe'

/**
 * Gästen gick vidare till Klarna eller banken och kom tillbaka med webbläsarens
 * Tillbaka i stället för att betala. Då finns ingen `redirect_status` att läsa:
 * sidan frågar Stripe hur det gick, och säger att inget har dragits bara när
 * Stripe säger det.
 */
export interface LeftPayment {
  clientSecret: string
  stripeAccount: string
}

export const NOT_PAID_TEXT = 'Betalningen blev inte klar och inget har dragits.'
export const UNSURE_TEXT = 'Vi kan inte se om betalningen gick igenom. Titta i din e-post innan du betalar igen.'

/** Hur betalningen står hos Stripe: `open` går att betala, `closed` har gått ut, null = okänt. */
export type LeftState = 'succeeded' | 'processing' | 'open' | 'closed' | null

export async function leftPaymentState(publishableKey: string | null | undefined, left: LeftPayment): Promise<LeftState> {
  if (!publishableKey) return null
  try {
    const stripe = await stripeFor(publishableKey, left.stripeAccount)
    const status = (await stripe?.retrievePaymentIntent(left.clientSecret))?.paymentIntent?.status
    if (!status) return null
    if (status === 'succeeded') return 'succeeded'
    if (status === 'processing' || status === 'requires_capture') return 'processing'
    return status === 'canceled' ? 'closed' : 'open'
  } catch {
    return null
  }
}

/**
 * Räknas upp när webbläsaren visar sidan igen precis som den lämnades
 * (Tillbaka ur minnet): ett betalformulär som väntar på svar gör det för evigt
 * och måste ritas om.
 */
export function useRestored(onRestored?: () => void): number {
  const [round, setRound] = useState(0)
  const latest = useRef(onRestored)
  useEffect(() => {
    latest.current = onRestored
  })
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      latest.current?.()
      setRound((n) => n + 1)
    }
    window.addEventListener('pageshow', shown)
    return () => window.removeEventListener('pageshow', shown)
  }, [])
  return round
}
