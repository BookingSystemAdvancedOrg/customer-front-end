import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PRINT_DELAY_MS, PrintingReceipt } from './PrintingReceipt'

describe('PrintingReceipt', () => {
  it('is site-kit\'s printing receipt (the same loader as data loads), a status named "Hämtar sidan" with four printed lines', () => {
    const { container } = render(<PrintingReceipt />)
    const status = screen.getByRole('status', { name: 'Hämtar sidan' })
    expect(status).toHaveClass('printing')
    expect(status.querySelector('.printing__label')).toHaveTextContent('Hämtar sidan')
    expect(container.querySelectorAll('.printing i')).toHaveLength(4)
  })

  it('waits 150 ms before it shows, in CSS only, so a fast load does not flash and the waiting page is not rendered again', () => {
    const { container } = render(<PrintingReceipt label="Laddar menyn" />)
    expect(screen.getByRole('status', { name: 'Laddar menyn' })).toBeInTheDocument()
    const wrap = container.querySelector<HTMLElement>('.receipt-delay')!
    expect(PRINT_DELAY_MS).toBe(150)
    expect(wrap.style.getPropertyValue('--print-delay')).toBe('150ms')
    const css = readFileSync(join(process.cwd(), 'src', 'site.css'), 'utf8')
    expect(css).toMatch(/\.receipt-delay \{[^}]*visibility: hidden;[^}]*animation: receipt-show 1ms linear var\(--print-delay, 0ms\) forwards;/)
  })
})
