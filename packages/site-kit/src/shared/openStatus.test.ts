import { describe, expect, it } from 'vitest'
import { openStatus, todayHours } from './locationApi'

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
  it('fullbokade pass stänger inte restaurangen', () => {
    const day = {
      date: '2026-10-19', kind: 'hours' as const,
      intervals: [{ opensAt: '11:00', closesAt: '13:00' }, { opensAt: '17:00', closesAt: '22:00' }],
      closedIntervals: [{ opensAt: '13:00', closesAt: '17:00' }],
    }
    expect(openStatus(hours, [day], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: true, text: 'Öppet till 22:00' })
  })
  it('en helt fullbokad dag är fortfarande öppen', () => {
    const day = { date: '2026-10-19', kind: 'closed' as const, closedIntervals: [{ opensAt: '11:00', closesAt: '22:00' }] }
    expect(openStatus(hours, [day], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: true, text: 'Öppet till 22:00' })
    expect(openStatus(hours, [day], 'Europe/Stockholm', at('2026-10-19T06:00:00Z'))).toEqual({ open: false, text: 'Öppnar 11:00' })
  })
  it('fullbokat efter midnatt kortar inte kvällens pass', () => {
    const saturday = [{ date: '2026-10-24', kind: 'closed' as const, closedIntervals: [{ opensAt: '00:00', closesAt: '03:00' }] }]
    // Fredag 23:00 och lördag 00:30 lokal tid.
    for (const now of ['2026-10-23T21:00:00Z', '2026-10-23T22:30:00Z']) {
      expect(openStatus(hours, saturday, 'Europe/Stockholm', at(now))).toEqual({ open: true, text: 'Öppet till 02:00' })
    }
  })
  it('inga tider alls', () => {
    expect(openStatus({}, [], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual({ open: false, text: 'Stängt' })
  })
})

describe('todayHours', () => {
  it('a closing at midnight adds nothing to the next day, open or closed', () => {
    const late = { friday: [{ opensAt: '17:00', closesAt: '00:00' }], saturday: [{ opensAt: '17:00', closesAt: '00:00' }] }
    // Lördag och söndag.
    expect(todayHours(late, [], 'Europe/Stockholm', at('2026-10-24T10:00:00Z'))).toEqual([{ opensAt: '17:00', closesAt: '00:00' }])
    expect(todayHours(late, [], 'Europe/Stockholm', at('2026-10-25T10:00:00Z'))).toEqual([])
  })

  it('veckodagens tider', () => {
    expect(todayHours(hours, [], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual([{ opensAt: '11:00', closesAt: '22:00' }])
  })
  it('stängd dag i schemat ger en tom lista', () => {
    expect(todayHours(hours, [], 'Europe/Stockholm', at('2026-10-21T12:00:00Z'))).toEqual([])
  })
  it('avvikande stängd dag', () => {
    expect(todayHours(hours, [{ date: '2026-10-19', kind: 'closed' }], 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual([])
  })
  it('avvikande tider', () => {
    const special = [{ date: '2026-10-19', kind: 'hours' as const, intervals: [{ opensAt: '16:00', closesAt: '20:00' }] }]
    expect(todayHours(hours, special, 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual([{ opensAt: '16:00', closesAt: '20:00' }])
  })
  it('fullbokade pass följer schemat', () => {
    const special = [{ date: '2026-10-19', kind: 'hours' as const, closedIntervals: [{ opensAt: '11:00', closesAt: '14:00' }] }]
    expect(todayHours(hours, special, 'Europe/Stockholm', at('2026-10-19T12:00:00Z'))).toEqual([{ opensAt: '11:00', closesAt: '22:00' }])
  })
  it('gårdagens pass över midnatt står först', () => {
    // lördag 2026-10-24: fredagens 18:00-02:00 spiller över, lördagen själv har inga tider
    expect(todayHours(hours, [], 'Europe/Stockholm', at('2026-10-24T10:00:00Z'))).toEqual([{ opensAt: '00:00', closesAt: '02:00' }])
  })
  it('okänd tidszon faller tillbaka på Stockholm', () => {
    expect(todayHours(hours, [], 'Mars/Olympus', at('2026-10-19T12:00:00Z'))).toEqual([{ opensAt: '11:00', closesAt: '22:00' }])
  })
})
