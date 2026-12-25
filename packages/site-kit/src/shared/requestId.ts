import { useState } from 'react'
import { ApiError } from './api'
import { botCheckMessage } from './botCheckMessage'

/**
 * Id:t som gör ett skrivanrop (beställning, cateringförfrågan, presentkortsköp)
 * säkert att skicka om: samma innehåll får samma id, så att servern svarar med
 * det som redan sparats i stället för att skapa en till när svaret gick
 * förlorat. Nytt id när innehållet ändras eller servern säkert har nekat.
 */
export function useRequestId() {
  const [keeper] = useState(requestIdKeeper)
  return keeper
}

function requestIdKeeper() {
  let held: { key: string; id: string } | null = null
  return {
    /** 32 hexadecimala tecken för just det här innehållet. */
    for(content: unknown): string {
      const key = JSON.stringify(content)
      if (held?.key !== key) held = { key, id: crypto.randomUUID().replace(/-/g, '') }
      return held.id
    },
    /**
     * Anropet misslyckades. Ett 4xx från servern betyder att inget sparades:
     * nästa försök får ett nytt id. Annars (tidsgräns, tappat svar, 5xx, 429,
     * säkerhetskontrollen) kan ett tidigare försök ha gått igenom: id:t står kvar,
     * och svaret är true. Då får bara gästen ändra innehållet.
     */
    failed(err: unknown): boolean {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408
        && err.status !== 429 && !botCheckMessage(err)) held = null
      return held !== null
    },
  }
}
