import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BokaBordPage, { HOLD_LET_GO_TEXT, SLOTS_REFRESH_MS } from './BokaBordPage'
import { WithSite } from '../../test/siteFixture'
import { guestView, json, partyOf, siteConfig } from '../../test/siteData'
import { pickOption } from '../../test/select'

const LAYOUT = {
  floors: [],
  elements: [
    { elementId: 'table-a', type: 'table', x: 1, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 2, zone: 'main' },
    { elementId: 'table-b', type: 'table', x: 3, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 4, zone: 'main' },
  ],
}

function availability(tables = [{ tableId: 'table-a', seats: 2 }, { tableId: 'table-b', seats: 4 }]) {
  return {
    locationId: 'loc-1', date: 'x', timezone: 'Europe/Stockholm',
    slots: [
      { startTime: '18:00', endTime: '20:00', layoutVersion: 1, tables },
      { startTime: '20:00', endTime: '22:00', layoutVersion: 1, tables: [{ tableId: 'table-a', seats: 2 }] },
    ],
  }
}

let fetchMock: ReturnType<typeof vi.fn>
let bookingResponse: () => Response
let holdResponse: () => Response
let layoutResponse: () => Response
let availabilityBody: ReturnType<typeof availability> & { day?: unknown }
let combos: { tableIds: string[]; minParty: number; maxParty: number }[] = []
const availabilityCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/availability')).length

beforeEach(() => {
  bookingResponse = () =>
    json({
      reservationId: 'r1', status: 'reserved', date: '2026-09-20', startTime: '18:00', endTime: '20:00',
      partySize: 3, tableIds: ['table-b'], customerName: 'Anna', cancellable: true,
      location: { locationId: 'loc-1', name: 'Testkrogen City', address: 'Gatan 1' },
      manageToken: 'tok123',
    }, 201)
  holdResponse = () =>
    json({
      holdId: 'h'.repeat(32), manageToken: 'tok123', expiresAt: '2026-09-08T12:15:00Z', holdMinutes: 15,
      date: '2026-09-20', startTime: '18:00', endTime: '20:00', tableIds: ['table-b'], partySize: 3,
      cardRequired: false,
    }, 201)
  layoutResponse = () => json(LAYOUT)
  availabilityBody = availability()
  combos = []
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/availability')) return json(guestView(availabilityBody, partyOf(url), combos))
    if (url.includes('/layout/active')) return layoutResponse()
    if (url.endsWith('/reservations') && init?.method === 'POST') return bookingResponse()
    if (url.endsWith('/holds') && init?.method === 'POST') return holdResponse()
    if (url.includes('/holds/') && init?.method === 'DELETE') return json({ released: true })
    return json({ error: 'not found' }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const posts = (path: string) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith(path) && init?.method === 'POST')
const deletes = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')

/** Trycker på en tid och öppnar bordsvalet, som är stängt på en telefon tills gästen vill välja själv. */
async function pickTime(user: ReturnType<typeof userEvent.setup>, name = '18:00') {
  await user.click(await screen.findByRole('button', { name }))
  const own = screen.queryByRole('button', { name: 'Välj bord själv', expanded: false })
  if (own) await user.click(own)
}

/** Öppnar bordsvalet (stängt på en telefon) och trycker på bordet, om det inte redan är valt. */
async function pickChip(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  const own = screen.queryByRole('button', { name: 'Välj bord själv', expanded: false })
  if (own) await user.click(own)
  const chip = screen.getByRole('button', { name })
  if (chip.getAttribute('aria-pressed') !== 'true') await user.click(chip)
  return chip
}

async function chooseTable(user: ReturnType<typeof userEvent.setup>) {
  await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
  await pickTime(user)
  // Only tables free at 18:00 are selectable; pick table-b (4 seats).
  await pickChip(user, /Bord 2 · 4 platser/)
}

async function chooseAndFill(user: ReturnType<typeof userEvent.setup>) {
  await chooseTable(user)
  await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
  await user.type(await screen.findByLabelText('Namn'), 'Anna')
  await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
  await user.type(screen.getByLabelText('Telefon'), '0701234567')
}

describe('BokaBordPage', () => {
  it('books a table end to end and shows the manage link', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)

    await chooseAndFill(user)
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByText('Godkänn bokningsvillkoren.')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))

    expect(await screen.findByRole('heading', { name: /^Välkommen, / })).toBeInTheDocument()
    const [hold] = posts('/holds')
    expect(JSON.parse(hold[1].body)).toEqual({ date: expect.any(String), startTime: '18:00', tableIds: ['table-b'], partySize: 3 })
    const [post] = posts('/reservations')
    expect(JSON.parse(post[1].body)).toMatchObject({
      startTime: '18:00', tableIds: ['table-b'], partySize: 3, name: 'Anna', holdId: 'h'.repeat(32),
      email: 'anna@example.se', phone: '+46701234567', acceptTerms: true,
    })
    // Inget samtycke utan kryss: fälten skickas inte alls.
    expect(JSON.parse(post[1].body)).not.toHaveProperty('marketingConsent')
    expect(JSON.parse(post[1].body)).not.toHaveProperty('marketingOptIn')
    expect((post[1].headers as Record<string, string>)['X-Manage-Token']).toBe('tok123')
    expect(screen.getByRole('link', { name: 'Ändra eller avboka' }))
      .toHaveAttribute('href', expect.stringMatching(/\/bokning\/loc-1\/r1#tok123$/))
    // Adressen skrivs inte ut: den visas bara om kopieringen misslyckas.
    expect(screen.queryByText(/bokning\/loc-1\/r1#tok123/)).toBeNull()
    expect(screen.getByText('anna@example.se').closest('p')).toHaveTextContent('Bekräftelsen skickas till anna@example.se')
    const ics = decodeURIComponent(screen.getByRole('link', { name: 'Lägg till i kalendern' }).getAttribute('href')!.split(',')[1])
    expect(ics).toContain('UID:r1@booqy.se')
    expect(ics.replace(/\r\n /g, '')).toContain('/bokning/loc-1/r1#tok123')
  })

  it('shows every fault at once under its field, and clears the one that is corrected', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseTable(user)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    await user.click(await screen.findByRole('button', { name: 'Boka bordet' }))

    const fields: [HTMLElement, string][] = [
      [screen.getByLabelText('Namn'), 'Fyll i ditt namn.'],
      [screen.getByLabelText('E-post'), 'Skriv e-posten så här: namn@exempel.se.'],
      [screen.getByLabelText('Telefon'), 'Skriv numret så här: 070-123 45 67.'],
      [screen.getByRole('checkbox', { name: /bokningsvillkoren/ }), 'Godkänn bokningsvillkoren.'],
    ]
    for (const [field, message] of fields) {
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription(message)
    }
    expect(fields[0][0]).toHaveFocus()
    // Rutan ovanför knappen är bara för serverfel.
    expect(screen.queryByRole('alert')).toBeNull()

    await user.type(fields[0][0], 'Anna')
    expect(screen.queryByText('Fyll i ditt namn.')).toBeNull()
    expect(screen.getByText('Godkänn bokningsvillkoren.')).toBeInTheDocument()
  })

  it('says the link is copied only when the clipboard took it', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseAndFill(user)
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })

    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'))
    await user.click(screen.getByRole('button', { name: 'Kopiera länken' }))
    expect(await screen.findByText('Markera länken och kopiera den.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /\/bokning\/loc-1\/r1#tok123$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Länken är kopierad' })).toBeNull()

    write.mockResolvedValueOnce(undefined)
    await user.click(screen.getByRole('button', { name: 'Kopiera länken' }))
    expect(await screen.findByRole('button', { name: 'Länken är kopierad' })).toBeInTheDocument()
    expect(screen.queryByText('Markera länken och kopiera den.')).toBeNull()
  })

  it('shows the booking length and extendability before and after confirming', async () => {
    const user = userEvent.setup()
    availabilityBody.slots[0] = { ...availabilityBody.slots[0], endTime: '19:30', durationMinutes: 90, extendable: true, ruleName: null } as typeof availabilityBody.slots[0]
    holdResponse = () =>
      json({
        holdId: 'h'.repeat(32), manageToken: 'tok123', expiresAt: '2026-09-08T12:15:00Z', holdMinutes: 15,
        date: '2026-09-20', startTime: '18:00', endTime: '19:30', tableIds: ['table-b'], partySize: 3,
        cardRequired: false, durationMinutes: 90, extendable: true, ruleName: null,
      }, 201)
    bookingResponse = () =>
      json({
        reservationId: 'r1', status: 'reserved', date: '2026-09-20', startTime: '12:00', endTime: '13:00',
        partySize: 3, tableIds: ['table-b'], customerName: 'Anna', cancellable: true, manageToken: 'tok123',
        durationMinutes: 60, extendable: false, ruleName: 'Lunchbuffé',
      }, 201)
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseTable(user)
    expect(screen.getByText('Bokningstid: 1 tim 30 min, kan förlängas på plats om bordet är ledigt.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    expect(await screen.findByText(/Bokningstid: 1 tim 30 min/)).toBeInTheDocument()
    await user.type(await screen.findByLabelText('Namn'), 'Anna')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Telefon'), '0701234567')
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    expect(await screen.findByText('60 min (Lunchbuffé), kan inte förlängas')).toBeInTheDocument()
  })

  it('hides times that cannot seat the party', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await screen.findByRole('button', { name: '20:00' })
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    expect(screen.queryByRole('button', { name: '20:00' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '18:00' })).toBeInTheDocument()
  })

  it('offers only the tables that fit the party, and asks the server for that party', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    expect(screen.queryByRole('button', { name: /Bord 1 · 2 platser/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Bord 2 · 4 platser/ })).toBeInTheDocument()
    const last = fetchMock.mock.calls.filter(([url]) => String(url).includes('/availability')).at(-1)!
    expect(String(last[0])).toContain('partySize=3')
  })

  it('books a combination the restaurant set up as one choice', async () => {
    const user = userEvent.setup()
    combos = [{ tableIds: ['table-a', 'table-b'], minParty: 5, maxParty: 6 }]
    bookingResponse = () => json({
      reservationId: 'r1', status: 'reserved', date: '2026-09-20', startTime: '18:00', endTime: '20:00',
      partySize: 6, tableIds: ['table-a', 'table-b'], customerName: 'Anna', cancellable: true, manageToken: 't',
    }, 201)
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '6 personer')
    await pickTime(user)
    await pickChip(user, /^Bord 1 \+ 2 · 6 platser/)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    await user.type(await screen.findByLabelText('Namn'), 'Anna')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Telefon'), '0701234567')
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))

    await screen.findByRole('heading', { name: /^Välkommen, / })
    expect(JSON.parse(posts('/holds')[0][1].body).tableIds).toEqual(['table-a', 'table-b'])
  })

  it('asks to pick again when the table was just taken, with fresh availability', async () => {
    const user = userEvent.setup()
    holdResponse = () => json({ error: 'table_taken' }, 409)
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseTable(user)
    const before = fetchMock.mock.calls.filter(([url]) => String(url).includes('/availability')).length

    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))

    expect(await screen.findByRole('alert')).toHaveTextContent('hann bokas av någon annan')
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/availability')).length).toBe(before + 1),
    )
  })

  it('says one thing when the taken table is replaced by the next best', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickTime(user)
    expect(screen.getByRole('button', { name: 'Fortsätt med bord 1' })).toBeInTheDocument()
    holdResponse = () => json({ error: 'table_taken' }, 409)
    availabilityBody = availability([{ tableId: 'table-b', seats: 4 }])
    await user.click(screen.getByRole('button', { name: 'Fortsätt med bord 1' }))

    expect(await screen.findByText('Bordet du valt har hunnit bokas. Vi har valt ett annat åt dig.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fortsätt med bord 2' })).toBeEnabled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('large parties get a formatted number that dials E.164', async () => {
    render(
      <WithSite>
        <BokaBordPage />
      </WithSite>,
    )
    const note = await screen.findByText(/Fler än \d+ personer\? Ring/)
    expect(within(note).getByRole('link', { name: '08-123 456 78' })).toHaveAttribute('href', 'tel:+46812345678')
    // One text node for the sentence before the number, so it is translated
    // as a whole ("Fler än {0} personer? Ring" in the glossary).
    expect([...note.childNodes].map((n) => n.nodeType === Node.TEXT_NODE ? n.textContent : '#')).toEqual([
      'Fler än 8 personer? Ring ', '#', '.',
    ])
  })

  it('shows phone booking only when the plan has no reservations', () => {
    render(
      <WithSite config={siteConfig({ features: { reservations: false } })}>
        <BokaBordPage />
      </WithSite>,
    )
    expect(screen.getByText(/Ring oss på/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '08-123 456 78' })).toHaveAttribute('href', 'tel:+46812345678')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('caps the party size at the location online limit', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await user.click(screen.getByRole('combobox', { name: 'Antal personer' }))
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(8)
  })

  it('drops a chosen time that went past the 30-minute limit on the minute refresh', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickTime(user)
    expect(screen.getByRole('group', { name: 'Lediga bord' })).toBeInTheDocument()

    availabilityBody = { ...availability(), slots: availability().slots.filter((s) => s.startTime !== '18:00') }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOTS_REFRESH_MS)
    })

    expect(await screen.findByText('18:00 går inte att boka längre. Välj en annan tid.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '18:00' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Lediga bord' })).toBeNull()
    expect(screen.getByRole('button', { name: '20:00' })).toBeInTheDocument()
    expect(screen.queryByText('Hämtar lediga tider…')).toBeNull()
  })

  it('drops a chosen table that someone else booked, keeps the time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickTime(user)
    await pickChip(user, /Bord 2 · 4 platser/)

    availabilityBody = availability([{ tableId: 'table-a', seats: 2 }])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOTS_REFRESH_MS)
    })

    expect(await screen.findByText('Bordet du valt har hunnit bokas. Vi har valt ett annat åt dig.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bord 1 · 2 platser/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Fortsätt med bord 1' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bord 2 · 4 platser/ })).toBeNull()
    expect(screen.getByRole('button', { name: '18:00' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByLabelText('Namn')).toBeNull()
  })

  it('asks for a new time when the table is refused for passing the 30-minute limit', async () => {
    const user = userEvent.setup()
    holdResponse = () => json({ error: 'startTime is not a bookable time for this date' }, 400)
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseTable(user)
    const before = availabilityCalls()

    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Tiden går inte att boka längre. Välj en annan tid.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('startTime')
    await waitFor(() => expect(availabilityCalls()).toBe(before + 1))
    expect(screen.getByRole('button', { name: '18:00' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByLabelText('Namn')).toBeNull()
  })

  it('starts a new day without a chosen time', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickTime(user)
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')

    await user.click(days[1])

    expect(await screen.findByRole('button', { name: '18:00' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('group', { name: 'Lediga bord' })).toBeNull()
    expect(screen.queryByRole('status', { name: /går inte att boka/ })).toBeNull()
  })

  it('another party size asks for a new time', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await user.click(await screen.findByRole('button', { name: '20:00' }))
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickOption(user, screen.getByLabelText('Antal personer'), '2 personer')
    expect(await screen.findByRole('button', { name: '20:00' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('checks the phone number like the server does before sending', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    await pickChip(user, /Bord 2 · 4 platser/)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    await user.type(await screen.findByLabelText('Namn'), 'Anna')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Telefon'), '12345678')
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))

    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))

    expect(await screen.findByText('Skriv numret så här: 070-123 45 67.')).toBeInTheDocument()
    expect(posts('/reservations')).toHaveLength(0)
    const phone = screen.getByLabelText('Telefon')
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    expect(phone).toHaveAttribute('aria-describedby', 'booking-phone-error')
    expect(phone).toHaveFocus()
    expect(screen.getByLabelText('Namn')).not.toHaveAttribute('aria-invalid')
    // Felet står kvar tills numret går att använda.
    await user.type(phone, '9')
    expect(phone).toHaveAttribute('aria-invalid', 'true')
    await user.clear(phone)
    await user.type(phone, '0701234567')
    expect(phone).not.toHaveAttribute('aria-invalid')
  })

  it('keeps the times when a refresh fails on the network', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<WithSite><BokaBordPage /></WithSite>)
    await screen.findByRole('button', { name: '18:00' })
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('Failed to fetch')
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOTS_REFRESH_MS)
    })

    expect(screen.getByRole('button', { name: '18:00' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stops refreshing once the table is booked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<WithSite><BokaBordPage /></WithSite>)
    await chooseAndFill(user)
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })
    const before = availabilityCalls()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOTS_REFRESH_MS * 2)
    })

    expect(availabilityCalls()).toBe(before)
  })

  it('shows where the guest is in the flow', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    // Dag och sällskap är aktuellt tills gästen rört det, inte redan klart.
    expect(screen.getByRole('list', { name: 'Bokning: steg 1 av 5' })).toBeInTheDocument()
    await pickOption(user, screen.getByLabelText('Antal personer'), '2 personer')
    await pickOption(user, screen.getByLabelText('Antal personer'), '1 person')
    expect(screen.getByRole('list', { name: 'Bokning: steg 2 av 5' })).toBeInTheDocument()
    await pickTime(user)
    expect(screen.getByRole('list', { name: 'Bokning: steg 3 av 5' })).toBeInTheDocument()
    await pickChip(user, /Bord 1 · 2 platser/)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    expect(await screen.findByRole('list', { name: 'Bokning: steg 4 av 5' })).toBeInTheDocument()
  })

  it('offers the next day when there are no free times', async () => {
    const user = userEvent.setup()
    availabilityBody = { ...availability(), slots: [] }
    render(<WithSite><BokaBordPage /></WithSite>)
    expect(await screen.findByText(/Inga lediga tider för 2 personer/)).toBeInTheDocument()
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    await user.click(screen.getByRole('button', { name: /^Visa /  }))
    expect(days[1]).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['19:00', true],
    ['23:30', false],
  ])('offers the queue for a full day only today while still open (%s)', async (clock, offered) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date(`2026-11-20T${clock}:00+01:00`))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    availabilityBody = { ...availability(), slots: [] }
    const config = siteConfig({ features: { reservations: true, waitlist: true } })
    config.locations[0].waitlist = { publicJoin: true }
    render(<WithSite config={config}><BokaBordPage /></WithSite>)
    await screen.findByText(/Inga lediga tider/)
    if (offered) expect(await screen.findByRole('link', { name: 'Ställ dig i kö' })).toBeInTheDocument()
    else expect(screen.queryByRole('link', { name: 'Ställ dig i kö' })).toBeNull()
    // En annan dag: kön gäller bara i dag.
    await user.click(within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')[2])
    await screen.findByText(/Inga lediga tider/)
    expect(screen.queryByRole('link', { name: 'Ställ dig i kö' })).toBeNull()
  })

  it('lets the guest try again when the times could not be fetched', async () => {
    const user = userEvent.setup()
    let failing = true
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (failing && String(url).includes('/availability')) return json({ error: 'unavailable' }, 503)
      return base(url, init)
    })
    render(<WithSite><BokaBordPage /></WithSite>)
    expect(await screen.findByRole('alert')).toHaveTextContent('Vi kunde inte hämta tiderna just nu.')
    failing = false
    await user.click(screen.getByRole('button', { name: 'Försök igen' }))
    expect(await screen.findByRole('button', { name: '18:00' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the fully booked times, in order and unclickable', async () => {
    const user = userEvent.setup()
    availabilityBody = {
      ...availability(), closedTimes: ['18:30', '19:00'],
      day: { kind: 'hours', closedIntervals: [{ opensAt: '19:00', closesAt: '20:00' }] },
    } as typeof availabilityBody
    render(<WithSite><BokaBordPage /></WithSite>)
    const closed = await screen.findByRole('button', { name: '18:30, fullbokat' })
    expect(closed).toBeDisabled()
    expect(closed).toHaveAttribute('aria-disabled', 'true')
    expect(closed).toHaveClass('filter-pill--closed')
    expect(closed).toHaveAttribute('title', 'Fullbokat')
    expect(screen.getByText('Fullbokat 19:00-20:00 den dagen.')).toBeInTheDocument()
    const times = within(screen.getByRole('group', { name: 'Välj tid' })).getAllByRole('button')
    expect(times.map((b) => b.textContent)).toEqual(['18:00', '18:30', '19:00', '20:00'])
    await user.click(closed)
    expect(closed).not.toHaveAttribute('aria-pressed')
    // Tabb hoppar över de grå tiderna: 18:00 -> 20:00.
    screen.getByRole('button', { name: '18:00' }).focus()
    await user.tab()
    expect(screen.getByRole('button', { name: '20:00' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '20:00' }))
    expect(screen.getByRole('button', { name: '20:00' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('explains a closed day and a day without online booking', async () => {
    const user = userEvent.setup()
    availabilityBody = { ...availability(), slots: [], day: { kind: 'closed', note: 'Privat fest' } }
    render(<WithSite><BokaBordPage /></WithSite>)
    expect(await screen.findByText('Vi har stängt den dagen (Privat fest).')).toBeInTheDocument()
    expect(screen.queryByText(/Inga lediga tider/)).toBeNull()

    availabilityBody = { ...availability(), slots: [], day: { kind: 'no_online' } }
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    await user.click(days[1])
    expect(await screen.findByText(/Den dagen går det inte att boka online\. Ring oss på 08-123 456 78\./))
      .toBeInTheDocument()
  })

  it('offers to call on a day that is only bookable by phone, and the next open day', async () => {
    const user = userEvent.setup()
    availabilityBody = { ...availability(), slots: [], day: { kind: 'no_online' } }
    render(<WithSite><BokaBordPage /></WithSite>)
    expect(await screen.findByRole('link', { name: 'Ring 08-123 456 78' })).toHaveAttribute('href', 'tel:+46812345678')
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    await user.click(screen.getByRole('button', { name: /^Visa / }))
    expect(days[1]).toHaveAttribute('aria-pressed', 'true')
  })

  it('starts on the next open day when the restaurant is closed today, and marks the weekday', async () => {
    const config = siteConfig()
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
    config.locations[0].specialDays = [{ date: today, kind: 'closed' }]
    const tomorrow = new Date(`${today}T12:00:00Z`)
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
    const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
    const dayAfter = new Date(tomorrow)
    dayAfter.setUTCDate(dayAfter.getUTCDate() + 1)
    delete config.locations[0].businessHours[weekdays[dayAfter.getUTCDay()]]
    render(<WithSite config={config}><BokaBordPage /></WithSite>)
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    expect(days[1]).toHaveAttribute('aria-pressed', 'true')
    expect(days[2]).toHaveTextContent('Stängt')
    expect(days[2]).toBeDisabled()
    expect(await screen.findByRole('button', { name: '18:00' })).toBeInTheDocument()
  })

  it('marks closed days in the date list', async () => {
    const config = siteConfig()
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
    const [y, m, d] = today.split('-').map(Number)
    const later = new Date(Date.UTC(y, m - 1, d + 2)).toISOString().slice(0, 10)
    const booked = new Date(Date.UTC(y, m - 1, d + 3)).toISOString().slice(0, 10)
    config.locations[0].specialDays = [
      { date: later, kind: 'closed', note: 'Julafton' },
      { date: booked, kind: 'closed', closedIntervals: [{ opensAt: '11:00', closesAt: '22:00' }] },
    ]
    render(<WithSite config={config}><BokaBordPage /></WithSite>)
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    expect(days[2]).toHaveTextContent('Stängt')
    expect(days[1]).not.toHaveTextContent('Stängt')
    expect(days[3]).toHaveTextContent('Fullbokat')
    expect(days[3]).not.toHaveTextContent('Stängt')
    // Stängda dagar syns men går inte att välja; öppna dagar går.
    for (const shut of [days[2], days[3]]) {
      expect(shut).toBeDisabled()
      expect(shut).toHaveAttribute('aria-disabled', 'true')
      expect(shut).toHaveClass('date-tile--closed')
    }
    expect(days[2]).toHaveAttribute('title', expect.stringContaining('(Julafton)'))
    expect(days[1]).toBeEnabled()
    expect(days[1]).not.toHaveAttribute('aria-disabled')
  })

  it('lists today through today + 21 days and books on the last one', async () => {
    const user = userEvent.setup()
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
    const [y, m, d] = today.split('-').map(Number)
    const last = new Date(Date.UTC(y, m - 1, d + 21)).toISOString().slice(0, 10)
    render(<WithSite><BokaBordPage /></WithSite>)
    const days = within(screen.getByRole('group', { name: 'Välj datum' })).getAllByRole('button')
    expect(days).toHaveLength(22)
    expect(days[0]).toHaveTextContent('Idag')
    expect(days[21]).toHaveTextContent(String(Number(last.slice(8, 10))))
    await user.click(days[21])
    expect(days[21]).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/availability') && String(url).includes(`date=${last}`)))
        .toBe(true))
  })

  it('holds the table without any bot check field (the check runs in the background)', async () => {
    const user = userEvent.setup()
    render(<WithSite config={siteConfig()}><BokaBordPage /></WithSite>)
    await chooseTable(user)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    await waitFor(() => expect(posts('/holds')).toHaveLength(1))
    expect(Object.keys(JSON.parse(posts('/holds')[0][1].body)).sort()).toEqual(['date', 'partySize', 'startTime', 'tableIds'])
  })

  it('says who acts when the server rejects the bot check', async () => {
    const user = userEvent.setup()
    holdResponse = () => json({ error: 'bot_check_failed' }, 400)
    render(<WithSite config={siteConfig()}><BokaBordPage /></WithSite>)
    await chooseTable(user)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Säkerhetskontrollen gick inte igenom. Försök igen om en stund. Fungerar det ändå inte, kontakta restaurangen.')
  })

  describe('the table is held for 15 minutes', () => {
    it('counts down and hides the earlier steps while the guest fills in the form', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)

      expect(screen.getByRole('timer')).toHaveTextContent('Bord 2 hålls åt dig: 15:00')
      expect(screen.queryByRole('button', { name: '18:00' })).toBeNull()
      expect(screen.queryByLabelText('Antal personer')).toBeNull()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(61_000)
      })
      expect(screen.getByRole('timer')).toHaveTextContent('13:59')
    })

    it('when the time runs out the tables are let go and everything starts over', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000)
      })

      expect(await screen.findByRole('alert')).toHaveTextContent('Tiden för att slutföra bokningen (15 minuter) gick ut')
      const [del] = deletes()
      expect(String(del[0])).toContain(`/holds/${'h'.repeat(32)}`)
      expect((del[1].headers as Record<string, string>)['X-Manage-Token']).toBe('tok123')
      expect(screen.queryByLabelText('Namn')).toBeNull()
      expect(screen.queryByRole('timer')).toBeNull()
      expect(screen.getByRole('combobox', { name: 'Antal personer' })).toHaveTextContent('2 personer')
      expect(screen.getByLabelText('Antal personer')).toBeEnabled()
      expect(await screen.findByRole('button', { name: '18:00' })).toHaveAttribute('aria-pressed', 'false')
      expect(posts('/reservations')).toHaveLength(0)
    })

    it('Byt bord lets go of the tables and goes back to choosing', async () => {
      const user = userEvent.setup()
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)

      await user.click(screen.getByRole('button', { name: 'Byt bord' }))

      expect(deletes()).toHaveLength(1)
      expect(screen.queryByLabelText('Namn')).toBeNull()
      expect(screen.getByRole('button', { name: '18:00' })).toHaveAttribute('aria-pressed', 'true')
      expect(await screen.findByRole('button', { name: /Bord 2 · 4 platser/ })).toHaveAttribute('aria-pressed', 'false')
    })

    it('starts over when the server says the hold already ran out', async () => {
      const user = userEvent.setup()
      bookingResponse = () => json({ error: 'hold_expired' }, 409)
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)
      await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
      await user.click(screen.getByRole('button', { name: 'Boka bordet' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('gick ut och bordet släpptes')
      expect(screen.queryByLabelText('Namn')).toBeNull()
    })

    it('asks to confirm the table again, with the details kept, after Back from another site', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)

      // Webbläsaren sparar sidan (bakåt/framåt-cachen) och visar den igen.
      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      })

      expect(deletes()).toHaveLength(1)
      expect(screen.queryByRole('timer')).toBeNull()
      expect(await screen.findByText(HOLD_LET_GO_TEXT)).toBeInTheDocument()
      // Även efter att den gamla nedräkningen skulle ha gått ut.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000)
      })
      await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
      expect(await screen.findByLabelText('Namn')).toHaveValue('Anna')
      expect(screen.getByLabelText('E-post')).toHaveValue('anna@example.se')
      expect(screen.queryByText(HOLD_LET_GO_TEXT)).toBeNull()
    })

    it('offers the same table again after Back, also when the lists fetched while it was held left it out', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<WithSite><BokaBordPage /></WithSite>)
      await pickTime(user)
      await pickChip(user, /Bord 2 · 4 platser/)
      await user.click(screen.getByRole('button', { name: 'Fortsätt med bord 2' }))
      await screen.findByLabelText('Namn')

      // Servern visar inte bordet som gästen själv håller.
      const all = availabilityBody
      availabilityBody = availability([{ tableId: 'table-a', seats: 2 }])
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SLOTS_REFRESH_MS * 2)
      })
      availabilityBody = all
      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      })

      expect(await screen.findByText(HOLD_LET_GO_TEXT)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Fortsätt med bord 2' })).toBeInTheDocument()
    })

    it('keeps the details when the countdown runs out before the page is shown again', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)

      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000)
      })
      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
      })

      expect(await screen.findByText(HOLD_LET_GO_TEXT)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
      expect(await screen.findByLabelText('Namn')).toHaveValue('Anna')
    })

    it('lets go of the tables when the guest leaves the page', async () => {
      const user = userEvent.setup()
      const { unmount } = render(<WithSite><BokaBordPage /></WithSite>)
      await chooseAndFill(user)
      unmount()
      const [del] = deletes()
      expect((del[1] as RequestInit).keepalive).toBe(true)
    })
  })
})


describe('BokaBordPage - why a table cannot be chosen', () => {
  it('explains a table that is too small for the party when it is tapped', async () => {
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)

    // The 2-seat table is shown, marked and tappable - but not selectable.
    const small = screen.getByRole('button', { name: /^Bord 1, (passar ej|\d.* pers), 2 platser, går inte att välja: för litet bord för 3$/ })
    expect(small).not.toHaveAttribute('aria-pressed')
    await user.click(small)
    expect(screen.getByRole('status')).toHaveTextContent(
      'För litet bord för 3. Bord 1 tar 1-2 personer - ni är 3 personer. Välj ett större bord.')
    // Det förvalda bordet som ryms står kvar, det för lilla går inte att ta.
    expect(screen.getByRole('button', { name: /^Fortsätt med / })).toHaveTextContent('Fortsätt med bord 2')

    // The legend and the full list of reasons are there too.
    expect(screen.getByRole('list', { name: 'Förklaring' })).toHaveTextContent('Spärrat')
    expect(screen.getByText(/Varför kan jag inte välja vissa bord\? \(1\)/)).toBeInTheDocument()

    // Choosing a table that fits clears the explanation.
    await user.click(screen.getByRole('button', { name: /Bord 2 · 4 platser/ }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('plays the pick effect on the table and its button, then moves on to Bekräfta bord', async () => {
    const targets: Element[] = []
    const animate = vi.fn(function (this: Element) {
      targets.push(this)
      return { cancel() {}, finished: Promise.resolve() } as unknown as Animation
    })
    Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true, writable: true })
    try {
      const user = userEvent.setup()
      render(<WithSite><BokaBordPage /></WithSite>)
      await pickTime(user)
      const chip = screen.getByRole('button', { name: /Bord 2 · 4 platser/ })
      await user.click(chip)
      // The chip lights up; the table (and its ring) pop where the plan is drawn.
      expect(targets).toContain(chip)
      // Focus waits for the effect (half a second), then lands on the next step.
      const confirm = screen.getByRole('button', { name: /^Fortsätt med / })
      expect(confirm).not.toHaveFocus()
      await waitFor(() => expect(confirm).toHaveFocus(), { timeout: 2000 })
    } finally {
      // @ts-expect-error the stub is removed again
      delete Element.prototype.animate
    }
  })

  it('skips the effect and the wait with reduced motion', async () => {
    const animate = vi.fn()
    Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true, writable: true })
    const matchMedia = window.matchMedia
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    try {
      const user = userEvent.setup()
      render(<WithSite><BokaBordPage /></WithSite>)
      await pickTime(user)
      await pickChip(user, /Bord 2 · 4 platser/)
      await waitFor(() => expect(screen.getByRole('button', { name: /^Fortsätt med / })).toHaveFocus(), { timeout: 300 })
      expect(animate).not.toHaveBeenCalled()
    } finally {
      window.matchMedia = matchMedia
      // @ts-expect-error the stub is removed again
      delete Element.prototype.animate
    }
  })

  it('tells a table blocked by the restaurant from one that is booked', async () => {
    availabilityBody = {
      ...availability([{ tableId: 'table-b', seats: 4 }]),
      slots: [{
        startTime: '18:00', endTime: '20:00', layoutVersion: 1, tables: [{ tableId: 'table-b', seats: 4 }],
        unavailable: [{ tableId: 'table-a', reason: 'blocked' }],
      }],
    } as unknown as typeof availabilityBody
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '2 personer')
    await pickTime(user)

    await pickChip(user, /^Bord 1, spärrat, 2 platser, går inte att välja$/)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Bord 1 är spärrat av restaurangen kl 18:00 och kan inte bokas online.')
  })

  it('says when the chosen tables are put together', async () => {
    combos = [{ tableIds: ['table-a', 'table-b'], minParty: 5, maxParty: 6 }]
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '5 personer')
    await pickTime(user)
    const combo = await pickChip(user, /^Bord 1 \+ 2 · 6 platser/)
    expect(combo).toHaveTextContent('Bord 1 + 2 · 6 platser · ställs ihop')
    expect(screen.getByText('Borden 1 och 2 ställs ihop för ert sällskap.')).toBeInTheDocument()
  })
})

describe('BokaBordPage - a table id is never shown', () => {
  const ID_A = '8ed5290e-8b84-49cc-ac46-dc5438db5181'
  const ID_B = '3f9a1c22-7d41-4c0e-9b6a-0a1b2c3d4e5f'
  const ID_C = 'c0ffee00-1111-4222-8333-444455556666'
  const noIds = () => {
    const text = document.body.textContent ?? ''
    for (const id of [ID_A, ID_B, ID_C]) {
      expect(text).not.toContain(id)
      expect(text).not.toContain(id.slice(0, 6))
    }
    for (const el of document.querySelectorAll('[aria-label], [title]')) {
      for (const id of [ID_A, ID_B, ID_C]) {
        expect(el.getAttribute('aria-label') ?? '').not.toContain(id)
        expect(el.getAttribute('title') ?? '').not.toContain(id)
      }
    }
  }
  const slots = (labelled: boolean) => ({
    ...availability(),
    slots: [{
      startTime: '18:00', endTime: '20:00', layoutVersion: 1,
      tables: [
        { tableId: ID_A, seats: 2, ...(labelled ? { label: '1' } : {}) },
        { tableId: ID_B, seats: 4, ...(labelled ? { label: '2' } : {}) },
      ],
    }],
  }) as unknown as typeof availabilityBody
  const held = (extra: Record<string, unknown> = {}) => () =>
    json({
      holdId: 'h'.repeat(32), manageToken: 'tok123', expiresAt: '2026-09-08T12:15:00Z', holdMinutes: 15,
      date: '2026-09-20', startTime: '18:00', endTime: '20:00', tableIds: [ID_B], partySize: 3,
      cardRequired: false, ...extra,
    }, 201)
  const reservation = (extra: Record<string, unknown> = {}) => () =>
    json({
      reservationId: 'r1', status: 'reserved', date: '2026-09-20', startTime: '18:00', endTime: '20:00',
      partySize: 3, tableIds: [ID_B], customerName: 'Anna', cancellable: true, manageToken: 'tok123', ...extra,
    }, 201)

  async function book(user: ReturnType<typeof userEvent.setup>, chip: RegExp) {
    await pickChip(user, chip)
    await user.click(screen.getByRole('button', { name: /^Fortsätt med / }))
    await user.type(await screen.findByLabelText('Namn'), 'Anna')
    await user.type(screen.getByLabelText('E-post'), 'anna@example.se')
    await user.type(screen.getByLabelText('Telefon'), '0701234567')
    await user.click(screen.getByRole('checkbox', { name: /bokningsvillkoren/ }))
  }

  it.each([500, 404])('uses the availability labels when the layout request fails (%i)', async (status) => {
    layoutResponse = () => json({ error: 'nope' }, status)
    availabilityBody = slots(true)
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    expect(await screen.findByText(/Planritningen kan inte visas just nu/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Bord 2 · 4 platser/ })).toBeInTheDocument()
    expect(screen.getByText(/För litet bord för 3\. Bord 1 tar 1-2 personer/)).toBeInTheDocument()
    noIds()
    holdResponse = held()
    bookingResponse = reservation()
    await book(user, /^Bord 2 · 4 platser/)
    noIds()
    expect(screen.getByRole('timer')).toHaveTextContent('Bord 2 hålls åt dig: 15:00')
    expect(screen.getByText(/personer · bord 2$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })
    expect(screen.getByText('Bord', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^2$/)
    noIds()
  })

  it('names a table without any label "Ett bord" and leaves the receipt row out', async () => {
    layoutResponse = () => json({ error: 'boom' }, 500)
    availabilityBody = slots(false)
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    await screen.findByText(/Planritningen kan inte visas just nu/)
    expect(screen.getByRole('button', { name: /^Ett bord · 4 platser/ })).toBeInTheDocument()
    expect(screen.getByText(/För litet bord för 3\. Bordet tar 1-2 personer/)).toBeInTheDocument()
    noIds()
    holdResponse = held()
    bookingResponse = reservation()
    await book(user, /^Ett bord · 4 platser/)
    expect(screen.getByRole('timer')).toHaveTextContent('Ett bord hålls åt dig: 15:00')
    expect(screen.getByText(/personer · ett bord$/)).toBeInTheDocument()
    noIds()
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })
    expect(screen.queryByText('Bord', { selector: 'dt' })).toBeNull()
    noIds()
  })

  it('uses the hold and booking tableLabels when nothing else names the table', async () => {
    layoutResponse = () => json({ error: 'boom' }, 500)
    availabilityBody = slots(false)
    holdResponse = held({ tableLabels: ['2'] })
    bookingResponse = reservation({ tableLabels: ['2'] })
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    await screen.findByText(/Planritningen kan inte visas just nu/)
    await book(user, /^Ett bord · 4 platser/)
    expect(screen.getByRole('timer')).toHaveTextContent('Bord 2 hålls åt dig: 15:00')
    expect(screen.getByText(/personer · bord 2$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })
    expect(screen.getByText('Bord', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^2$/)
    noIds()
  })

  it('says only "Borden ställs ihop" when a combined table has no name', async () => {
    layoutResponse = () => json({ error: 'boom' }, 500)
    availabilityBody = slots(false)
    combos = [{ tableIds: [ID_A, ID_B], minParty: 5, maxParty: 6 }]
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '5 personer')
    await pickTime(user)
    await screen.findByText(/Planritningen kan inte visas just nu/)
    await pickChip(user, /^2 bord · 6 platser/)
    expect(screen.getByText('Borden ställs ihop för ert sällskap.')).toBeInTheDocument()
    expect(screen.getByText(/personer · 2 bord$/)).toBeInTheDocument()
    noIds()
  })

  it("uses the slot's own layout version before today's layout", async () => {
    // Today's layout numbers A, B, C as 1, 2, 3. The booked date falls after a
    // scheduled cutover that removed A, so in that version C is table 2: the
    // chip, the plan, the hold banner and the receipt must all say 2, like
    // the staff mail and admin do.
    const el = (id: string, x: number) => ({
      elementId: id, type: 'table', x, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 4, zone: 'main',
    })
    layoutResponse = () => json({ floors: [], elements: [el(ID_A, 1), el(ID_B, 3), el(ID_C, 5)] })
    availabilityBody = {
      ...availability(),
      slots: [{
        startTime: '18:00', endTime: '20:00', layoutVersion: 2,
        tables: [{ tableId: ID_B, seats: 4, label: '1' }, { tableId: ID_C, seats: 4, label: '2' }],
      }],
    } as unknown as typeof availabilityBody
    holdResponse = held({ tableIds: [ID_C], tableLabels: ['2'] })
    bookingResponse = reservation({ tableIds: [ID_C], tableLabels: ['2'] })
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    expect(await screen.findByRole('button', { name: /^Bord 2 · 4 platser/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Bord 1 · 4 platser/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Bord 3 · / })).toBeNull()
    const in3d = document.querySelector(`[data-table-id="${ID_C}"]`)!
    expect(in3d).toHaveAttribute('aria-label', 'Bord 2, 4 platser, ledigt')
    expect(in3d.querySelector('.f3d-table-label')).toHaveTextContent(/^2$/)
    await user.click(screen.getByRole('button', { name: '2D' }))
    const in2d = document.querySelector(`[data-table-id="${ID_C}"]`)!
    expect(in2d).toHaveAttribute('aria-label', 'Bord 2, 4 platser, ledigt')
    expect(in2d.querySelector('.floor-svg-table-label')).toHaveTextContent(/^2$/)
    await book(user, /^Bord 2 · 4 platser/)
    expect(screen.getByRole('timer')).toHaveTextContent('Bord 2 hålls åt dig: 15:00')
    expect(screen.getByText(/personer · bord 2$/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Boka bordet' }))
    await screen.findByRole('heading', { name: /^Välkommen, / })
    expect(screen.getByText('Bord', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^2$/)
    noIds()
  })

  it('numbers the tables over all floors, on the plan as in the list', async () => {
    // The upper floor is drawn first; floors still count by level, and an
    // own name takes its place in the count (Entré: 1, Bar; Övervåning: 3).
    layoutResponse = () => json({
      floors: [{ floorId: 'f2', name: 'Övervåning', level: 1 }, { floorId: 'f1', name: 'Entré', level: 0 }],
      elements: [
        { elementId: ID_C, floorId: 'f2', type: 'table', x: 1, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 4, zone: 'main' },
        { elementId: ID_A, floorId: 'f1', type: 'table', x: 1, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 2, zone: 'main' },
        { elementId: ID_B, floorId: 'f1', type: 'table', x: 3, y: 0, z: 1, width: 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats: 4, label: 'Bar', zone: 'main' },
      ],
    })
    availabilityBody = {
      ...availability(),
      slots: [{
        startTime: '18:00', endTime: '20:00', layoutVersion: 1,
        tables: [{ tableId: ID_A, seats: 2 }, { tableId: ID_B, seats: 4 }, { tableId: ID_C, seats: 4 }],
      }],
    } as unknown as typeof availabilityBody
    const user = userEvent.setup()
    render(<WithSite><BokaBordPage /></WithSite>)
    await pickOption(user, screen.getByLabelText('Antal personer'), '3 personer')
    await pickTime(user)
    expect(await screen.findByRole('button', { name: /^Bord 3 · 4 platser/ })).toBeInTheDocument()
    // An own name is shown as it is, never "Bord Bar".
    expect(screen.getByRole('button', { name: /^Bar · 4 platser/ })).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('Bord Bar')
    await user.click(screen.getByRole('button', { name: 'Övervåning' }))
    // 3D (the default) and 2D both draw the upper table as Bord 3, like its chip (not Bord 1).
    const in3d = document.querySelector(`[data-table-id="${ID_C}"]`)!
    expect(in3d).toHaveAttribute('aria-label', 'Bord 3, 4 platser, ledigt')
    expect(in3d.querySelector('.f3d-table-label')).toHaveTextContent(/^3$/)
    await user.click(screen.getByRole('button', { name: '2D' }))
    const in2d = document.querySelector(`[data-table-id="${ID_C}"]`)!
    expect(in2d).toHaveAttribute('aria-label', 'Bord 3, 4 platser, ledigt')
    expect(in2d.querySelector('.floor-svg-table-label')).toHaveTextContent(/^3$/)
    noIds()
  })
})
