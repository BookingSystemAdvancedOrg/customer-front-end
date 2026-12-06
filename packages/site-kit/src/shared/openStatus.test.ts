import { describe, expect, it } from 'vitest'
import { openStatus } from './locationApi'

// 2026-10-19 är en måndag. Tider i Stockholm (UTC+2 i oktober före omställningen).
const at = (iso: string) => new Date(iso)
const hours = {
  monday: [{ opensAt: '11:00', closesAt: '22:00' }],
  tuesday: [{ opensAt: '11:00', closesAt: '22:00' }],
  friday: [{ opensAt: '18:00', closesAt: '02:00' }],
}

describe('openStatus', () => {
  it('öppet just nu', () => {
    expect(openStatus(hours, [], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: true, text: 'Öppet till 22:00' })
  })
  it('öppnar senare idag', () => {
    expect(openStatus(hours, [], 'Europe/Stockholm', at('2026-10-19T06:00:00Z'))).toEqual({ open: false, text: 'Öppnar 11:00' })
  })
  it('stängt för dagen: nästa öppning i morgon', () => {
    expect(openStatus(hours, [], 'Europe/Stockholm', at('2026-10-19T21:00:00Z'))).toEqual({ open: false, text: 'Öppnar i morgon 11:00' })
  })
  it('hoppar över stängda dagar', () => {
    expect(openStatus(hours, [], 'Europe/Stockholm', at('2026-10-20T21:00:00Z'))).toEqual({ open: false, text: 'Öppnar fre 18:00' })
  })
  it('pass över midnatt räknas efter midnatt', () => {
    expect(openStatus(hours, [], 'Europe/Stockholm', at('2026-10-23T23:30:00Z'))).toEqual({ open: true, text: 'Öppet till 02:00' })
  })
  it('avvikande stängd dag går före schemat', () => {
    const s = openStatus(hours, [{ date: '2026-10-19', kind: 'closed' }], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))
    expect(s).toEqual({ open: false, text: 'Öppnar i morgon 11:00' })
  })
  it('stängt vissa tider: stängt under passet, öppnar efter', () => {
    const day = {
      date: '2026-10-19', kind: 'hours' as const,
      intervals: [{ opensAt: '11:00', closesAt: '13:00' }, { opensAt: '17:00', closesAt: '22:00' }],
      closedIntervals: [{ opensAt: '13:00', closesAt: '17:00' }],
    }
    expect(openStatus(hours, [day], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: false, text: 'Öppnar 17:00' })
  })
  it('stängda pass efter midnatt kortar gårdagens pass', () => {
    const saturday = (opensAt: string, closesAt: string) => [
      { date: '2026-10-24', kind: 'closed' as const, closedIntervals: [{ opensAt, closesAt }] },
    ]
    // Fredag 23:00, 00:30 och 01:30 lokal tid.
    const friday = at('2026-10-23T21:00:00Z')
    const early = at('2026-10-23T22:30:00Z')
    const late = at('2026-10-23T23:30:00Z')
    expect(openStatus(hours, saturday('01:00', '23:59'), 'Europe/Stockholm', friday)).toEqual({ open: true, text: 'Öppet till 01:00' })
    expect(openStatus(hours, saturday('00:00', '03:00'), 'Europe/Stockholm', friday)).toEqual({ open: true, text: 'Öppet till 00:00' })
    expect(openStatus(hours, saturday('01:00', '23:59'), 'Europe/Stockholm', early)).toEqual({ open: true, text: 'Öppet till 01:00' })
    expect(openStatus(hours, saturday('01:00', '23:59'), 'Europe/Stockholm', late).open).toBe(false)
    expect(openStatus(hours, saturday('00:00', '01:00'), 'Europe/Stockholm', early)).toEqual({ open: false, text: 'Öppnar 01:00' })
  })
  it('stängda pass i morgon kortar kvällen också när i morgon har öppet kvar', () => {
    // Så publicerar API:t lördagen; fredagen publiceras inte alls.
    const saturday = {
      date: '2026-10-24', kind: 'hours' as const,
      intervals: [{ opensAt: '11:00', closesAt: '22:00' }],
      closedIntervals: [{ opensAt: '00:00', closesAt: '03:00' }],
    }
    const week = { ...hours, saturday: [{ opensAt: '11:00', closesAt: '22:00' }] }
    // Fredag 23:30 lokal tid.
    expect(openStatus(week, [saturday], 'Europe/Stockholm', at('2026-10-23T21:30:00Z'))).toEqual({ open: true, text: 'Öppet till 00:00' })
    // Skulle API:t även publicera fredagens kortade tider blir svaret detsamma.
    const friday = { date: '2026-10-23', kind: 'hours' as const, intervals: [{ opensAt: '18:00', closesAt: '00:00' }] }
    expect(openStatus(week, [friday, saturday], 'Europe/Stockholm', at('2026-10-23T21:30:00Z'))).toEqual({ open: true, text: 'Öppet till 00:00' })
  })
  it('inga tider alls', () => {
    expect(openStatus({}, [], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: false, text: 'Stängt' })
  })
})
