import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WithSite } from '../test/siteFixture'
import { siteConfig } from '../test/siteData'
import { Slot } from './slots'

// Bitarna finns inte längre på servern (en ny version är ute).
vi.mock('../features/ko/JoinQueueLink', () => { throw new TypeError('Failed to fetch dynamically imported module') })
vi.mock('../features/presentkort/GiftCardField', () => { throw new TypeError('Failed to fetch dynamically imported module') })

const FEATURES = { reservations: true, ordering: true, catering: false, terminal: false, giftCards: true, waitlist: true }

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Slot whose component cannot be fetched', () => {
  it('says so in its place and leaves the checkout around it alone', async () => {
    render(
      <WithSite config={siteConfig({ features: FEATURES })}>
        <form>
          <Slot id="bestall.checkout.giftcard" props={{ value: '', onChange: () => {}, totalOre: 12500 }} />
          <button type="submit">Till betalning</button>
        </form>
      </WithSite>,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Fältet för presentkort kunde inte visas. Det går att betala utan presentkort.')
    expect(screen.getByRole('button', { name: 'Till betalning' })).toBeEnabled()
    // Får inte skicka formuläret runt platsen.
    expect(screen.getByRole('button', { name: 'Ladda om' })).toHaveAttribute('type', 'button')
  })

  it('the queue link says the queue could not be shown', async () => {
    const config = siteConfig({ features: FEATURES })
    config.locations[0].waitlist = { publicJoin: true }
    render(<WithSite config={config}><Slot id="boka.full" props={{ locationId: 'loc-1' }} /></WithSite>)
    expect(await screen.findByRole('alert')).toHaveTextContent('Kön kunde inte visas.')
  })
})
