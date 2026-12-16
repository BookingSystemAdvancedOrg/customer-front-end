import { ApiError } from './api'
import { botCheckMessage } from './botCheckMessage'

export const TIMEOUT_TEXT = 'Det tog för lång tid att svara. Försök igen.'
export const OFFLINE_TEXT = 'Ingen kontakt med restaurangen. Kontrollera din anslutning och försök igen.'
export const UNKNOWN_TEXT = 'Något gick fel. Försök igen.'

/**
 * Det som är gemensamt för alla gästflödens felmeddelanden: tidsgräns, tappad
 * uppkoppling (fetch kastar TypeError), andra fel som inte kom från API:t och
 * säkerhetskontrollen. null = felet är ett ApiError som flödet själv tolkar.
 */
export function guestErrorPrelude(err: unknown): string | null {
  if (err instanceof DOMException && err.name === 'TimeoutError') return TIMEOUT_TEXT
  if (err instanceof TypeError) return OFFLINE_TEXT
  if (!(err instanceof ApiError)) return UNKNOWN_TEXT
  return botCheckMessage(err)
}
