import { describe, expect, it } from 'vitest'
import { ApiError, BOT_CHECK_FAILED } from './api'
import { guestErrorPrelude, OFFLINE_TEXT, TIMEOUT_TEXT, UNKNOWN_TEXT } from './guestError'
import { bookingErrorMessage } from '../features/boka/bookingApi'
import { errorMessage } from '../features/catering/cateringApi'
import { orderErrorMessage } from '../features/bestall/orderApi'
import { eventsErrorMessage } from '../features/evenemang/eventsApi'
import { giftErrorMessage } from '../features/presentkort/giftApi'

const timeout = new DOMException('timed out', 'TimeoutError')
const offline = new TypeError('Failed to fetch')

describe('guestErrorPrelude', () => {
  it('names a timeout, a dropped connection and an unknown error, and leaves API errors to the flow', () => {
    expect(guestErrorPrelude(timeout)).toBe(TIMEOUT_TEXT)
    expect(guestErrorPrelude(offline)).toBe(OFFLINE_TEXT)
    expect(guestErrorPrelude(new Error('boom'))).toBe(UNKNOWN_TEXT)
    expect(guestErrorPrelude(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(UNKNOWN_TEXT)
    expect(guestErrorPrelude(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(OFFLINE_TEXT)
    expect(guestErrorPrelude(new TypeError('Load failed'))).toBe(OFFLINE_TEXT)
    expect(guestErrorPrelude(new ApiError(409, 'table_taken'))).toBeNull()
  })

  it('says what the guest can do when the connection is gone', () => {
    expect(OFFLINE_TEXT).toMatch(/Kontrollera din anslutning/)
  })

  it('returns the bot check text for a failed security check', () => {
    expect(guestErrorPrelude(new ApiError(403, BOT_CHECK_FAILED))).toMatch(/Säkerhetskontrollen/)
  })
})

describe.each([
  ['booking', bookingErrorMessage],
  ['catering', errorMessage],
  ['order', orderErrorMessage],
  ['events', (err: unknown) => eventsErrorMessage(err, 'x')],
  ['gift card', (err: unknown) => giftErrorMessage(err, 'x')],
])('%s errors', (_name, message) => {
  it('say the same thing for a timeout and a dropped connection', () => {
    expect(message(timeout)).toBe(TIMEOUT_TEXT)
    expect(message(offline)).toBe(OFFLINE_TEXT)
  })
})
