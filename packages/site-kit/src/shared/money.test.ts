import { describe, expect, it } from 'vitest'
import { formatOre } from './money'
import { kr as eventKr } from '../features/evenemang/eventsApi'
import { kr as giftKr } from '../features/presentkort/giftApi'
import { kronor as cateringKronor } from '../features/catering/cateringApi'
import { kronor as orderKronor } from '../features/bestall/orderApi'

describe('formatOre', () => {
  it('prints whole amounts without decimals and groups thousands with a no-break space', () => {
    expect(formatOre(350000000)).toBe('3 500 000 kr')
    expect(formatOre(12900)).toBe('129 kr')
  })

  it('prints decimals only when the amount is not whole', () => {
    expect(formatOre(4950)).toBe('49,50 kr')
  })

  it('treats a missing amount as 0 kr', () => {
    expect(formatOre(undefined)).toBe('0 kr')
    expect(formatOre(null)).toBe('0 kr')
  })

  it('renders the same amount the same way on every page', () => {
    const ore = 123450
    const text = formatOre(ore)
    expect(orderKronor(ore)).toBe(text)
    expect(cateringKronor(ore)).toBe(text)
    expect(giftKr(ore / 100)).toBe(text)
    expect(eventKr(ore / 100)).toBe(text)
  })
})
