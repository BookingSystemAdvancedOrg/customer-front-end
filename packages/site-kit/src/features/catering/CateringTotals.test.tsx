import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CateringTotals } from './CateringTotals'

describe('CateringTotals', () => {
  it('shows the discount for the food before the fees, never next to the cleaning fee', () => {
    const { container } = render(
      <CateringTotals totals={{
        discountPercent: 10, deliveryFee: 39500, cleaningFee: 39600, cleaningTrays: 4, cleaningFeePerTray: 9900,
        totalExVat: 500000, vat: 60000, total: 560000, vatRate: 12,
      }} />,
    )
    const note = screen.getByText('Mängdrabatt 10 % på maten ingår')
    const box = container.querySelector('.catering-totals')!
    expect(box.firstElementChild).toBe(note)
    const fee = screen.getByText(/Rengöringsavgift om utrustningen/).closest('.catering-fee')!
    expect(note.compareDocumentPosition(fee) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(fee.nextElementSibling).not.toBe(note)
    expect(screen.queryByText('Mängdrabatt 10 % ingår')).not.toBeInTheDocument()
  })

  it('shows no discount note without a discount', () => {
    render(<CateringTotals totals={{ discountPercent: 0, deliveryFee: 0, total: 100, vat: 11 }} />)
    expect(screen.queryByText(/Mängdrabatt/)).not.toBeInTheDocument()
  })
})
