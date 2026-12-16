import { describe, expect, it } from 'vitest'
import { clock } from './clock'

describe('clock', () => {
  it('shows Stockholm time whatever the device time zone is', () => {
    expect(clock('2026-11-04T17:10:00Z')).toBe('18:10')
    expect(clock('2026-07-04T17:10:00Z')).toBe('19:10')
  })

  it("uses the restaurant's own time zone, with Stockholm as fallback for an unknown one", () => {
    expect(clock('2026-11-04T17:10:00Z', 'Europe/London')).toBe('17:10')
    expect(clock('2026-11-04T17:10:00Z', 'Not/AZone')).toBe('18:10')
    expect(clock('2026-11-04T17:10:00Z', null)).toBe('18:10')
  })

  it('is empty when the time is missing or invalid', () => {
    expect(clock(undefined)).toBe('')
    expect(clock('nonsense')).toBe('')
  })
})
