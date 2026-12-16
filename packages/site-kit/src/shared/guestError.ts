import { ApiError } from './api'
import { botCheckMessage } from './botCheckMessage'

export const TIMEOUT_TEXT = 'Det tog för lång tid att svara. Försök igen.'
export const OFFLINE_TEXT = 'Ingen kontakt med restaurangen. Kontrollera din anslutning och försök igen.'
export const UNKNOWN_TEXT = 'Något gick fel. Försök igen.'

/** Webbläsarnas text när fetch inte når fram (Chrome, Firefox, Safari). */
const NETWORK_MESSAGE = /fetch|network|load failed/i

/** Tappad uppkoppling: fetch kastar TypeError. Ett TypeError med annan text är vårt eget fel. */
function isNetworkFailure(err: unknown): boolean {
  return err instanceof TypeError && NETWORK_MESSAGE.test(err.message)
}

/**
 * Det som är gemensamt för alla gästflödens felmeddelanden: tidsgräns, tappad
 * uppkoppling (fetch kastar TypeError), andra fel som inte kom från API:t och
 * säkerhetskontrollen. null = felet är ett ApiError som flödet själv tolkar.
 */
export function guestErrorPrelude(err: unknown): string | null {
  if (err instanceof DOMException && err.name === 'TimeoutError') return TIMEOUT_TEXT
  if (isNetworkFailure(err)) return OFFLINE_TEXT
  if (!(err instanceof ApiError)) return UNKNOWN_TEXT
  return botCheckMessage(err)
}
