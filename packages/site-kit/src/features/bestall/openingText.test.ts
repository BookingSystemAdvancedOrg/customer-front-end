import { describe, expect, it } from 'vitest'
import { mergeLineNotes, openingText } from './orderApi'
import { allergenAnswer } from '../meny/menuApi'

const day = [{ opensAt: '12:00', closesAt: '21:00' }]
const location = (businessHours: object) => ({ businessHours, timezone: 'Europe/Stockholm' }) as never
// 2026-12-25 är en fredag.
const at = (time: string) => new Date(`2026-12-25T${time}:00+01:00`)

describe('openingText', () => {
  it('says when ordering opens today, tomorrow or later, and when the last order has passed', () => {
    expect(openingText(location({ friday: day }), at('09:00'))).toBe('Beställningen öppnar 12:00')
    expect(openingText(location({ friday: day, saturday: day }), at('22:00'))).toBe('Beställningen öppnar lördag 12:00')
    expect(openingText(location({ monday: day }), at('09:00'))).toBe('Beställningen öppnar måndag 12:00')
    expect(openingText(location({ friday: day }), at('20:50'))).toBe('Sista beställning har passerat')
    expect(openingText(location({}), at('09:00'))).toBeNull()
  })

  it('names the right day the night the clocks go back', () => {
    // Söndag 2026-10-25 00:30 har 25 timmar: 24 timmar senare är det fortfarande söndag.
    expect(openingText(location({ monday: day }), new Date('2026-10-25T00:30:00+02:00'))).toBe('Beställningen öppnar måndag 12:00')
  })
})

describe('mergeLineNotes', () => {
  it('keeps both texts and refuses to cut an allergy', () => {
    expect(mergeLineNotes({ allergy: 'ägg' }, { allergy: 'nötter', note: 'ingen lök' })).toEqual({ note: 'ingen lök', allergy: 'ägg, nötter' })
    expect(mergeLineNotes({ allergy: 'a'.repeat(100) }, { allergy: 'b'.repeat(100) })).toBeNull()
  })
})

describe('allergenAnswer', () => {
  it('never reads a missing answer as none', () => {
    expect(allergenAnswer({})).toBe('Fråga oss om allergener')
    expect(allergenAnswer({ allergens: [] })).toBe('Fråga oss om allergener')
    expect(allergenAnswer({ allergensNone: true })).toBe('Inga av de 14 allergenerna')
    expect(allergenAnswer({ allergens: ['milk'], allergensNone: true })).toBe('Innehåller: Mjölk')
  })
})
