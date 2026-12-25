import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { siteConfig } from '../test/siteData'
import { PageMeta } from './PageMeta'

const blocks = () => [...document.head.querySelectorAll('script[type="application/ld+json"]')]
const data = () => JSON.parse(blocks()[0].textContent!)

function page(config = siteConfig(), at = 0) {
  return <MemoryRouter><PageMeta config={config} location={config.locations[at]} /></MemoryRouter>
}

afterEach(() => {
  document.head.replaceChildren()
})

describe('PageMeta: the restaurant for search engines', () => {
  it('describes the chosen location', () => {
    render(page())
    expect(blocks()).toHaveLength(1)
    expect(data()).toEqual({
      '@context': 'https://schema.org', '@type': 'Restaurant',
      name: 'Testkrogen City', url: window.location.origin, address: 'Gatan 1, Stockholm', telephone: '08-123 456 78',
      menu: `${window.location.origin}/meny`, acceptsReservations: true,
      openingHoursSpecification: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((day) => (
        { '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${day}`, opens: '11:00', closes: '22:00' }
      )),
    })
  })

  it('replaces the block when the location changes, and leaves none behind', () => {
    const config = siteConfig()
    config.locations.push({ ...config.locations[0], locationId: 'loc-2', name: 'Söder', address: null, phoneNumber: null })
    const view = render(page(config))
    view.rerender(page(config, 1))
    expect(blocks()).toHaveLength(1)
    expect(data()).toMatchObject({ name: 'Testkrogen Söder' })
    expect(data()).not.toHaveProperty('address')
    expect(data()).not.toHaveProperty('telephone')
    view.unmount()
    expect(blocks()).toHaveLength(0)
  })

  it('says nothing about reservations when bookings are off', () => {
    render(page(siteConfig({ features: { reservations: false } })))
    expect(data()).not.toHaveProperty('acceptsReservations')
  })

  it('a name can never end the script block', () => {
    const name = 'Krog</script><script>alert(1)</script>'
    const config = siteConfig({ name })
    config.locations[0].name = null
    render(page(config))
    expect(blocks()[0].textContent).not.toContain('<')
    expect(data().name).toBe(name)
  })

  it('keeps hours past midnight on the day they start, and several per day', () => {
    const config = siteConfig()
    config.locations[0].businessHours = {
      friday: [{ opensAt: '11:00', closesAt: '14:00' }, { opensAt: '18:00', closesAt: '02:00' }],
      saturday: [{ opensAt: '00:00', closesAt: '00:00' }],
      sunday: [],
    }
    render(page(config))
    const hours = data().openingHoursSpecification.map((h: Record<string, string>) => [h.dayOfWeek.split('/').pop(), h.opens, h.closes])
    expect(hours).toEqual([['Friday', '11:00', '14:00'], ['Friday', '18:00', '02:00'], ['Saturday', '00:00', '23:59']])
  })
})
