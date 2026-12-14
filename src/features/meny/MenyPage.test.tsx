import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WithSite, siteConfig } from '@booqy/site-kit/testing'
import type { SiteConfig } from '@booqy/site-kit'
import MenyPage from './MenyPage'

// Menyn själv (site-kit) hämtar rätter; här gäller bara heron och dagens kvitto.
vi.mock('@booqy/site-kit', async (orig) => ({ ...(await orig<typeof import('@booqy/site-kit')>()), Menu: () => null }))

type Loc = SiteConfig['locations'][number]

function site(loc: Partial<Loc> = {}): SiteConfig {
  const c = siteConfig()
  return { ...c, locations: [{ ...c.locations[0], ...loc }] }
}

const receiptHours = () => within(screen.getByRole('list', { name: 'Öppettider idag' }))

beforeEach(() => {
  sessionStorage.clear()
  // 2026-10-19 är en måndag, 14:00 i Stockholm
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-19T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MenyPage today receipt', () => {
  it('prints the weekday hours from site-kit todayHours, with the open status below', () => {
    render(<WithSite config={site()}><MenyPage /></WithSite>)
    const item = receiptHours().getByRole('listitem')
    expect(item).toHaveTextContent('Öppet')
    expect(item).toHaveTextContent('11:00-22:00')
    expect(document.querySelector('.today-receipt-status')).toHaveTextContent('Öppet till 22:00')
  })

  it('says Stängt on a special closed day', () => {
    render(<WithSite config={site({ specialDays: [{ date: '2026-10-19', kind: 'closed' }] })}><MenyPage /></WithSite>)
    expect(receiptHours().getByRole('listitem')).toHaveTextContent('Stängt')
  })

  it('prints the special hours of the day instead of the schedule', () => {
    const specialDays = [{ date: '2026-10-19', kind: 'hours' as const, intervals: [{ opensAt: '16:00', closesAt: '20:00' }] }]
    render(<WithSite config={site({ specialDays })}><MenyPage /></WithSite>)
    expect(receiptHours().getByRole('listitem')).toHaveTextContent('16:00-20:00')
  })

  it('feeds the receipt out only on the first visit in a session', () => {
    const first = render(<WithSite config={site()}><MenyPage /></WithSite>)
    expect(document.querySelector('.today-receipt-paper')).toHaveClass('is-printing')
    first.unmount()
    render(<WithSite config={site()}><MenyPage /></WithSite>)
    expect(document.querySelector('.today-receipt-paper')).not.toHaveClass('is-printing')
  })
})
