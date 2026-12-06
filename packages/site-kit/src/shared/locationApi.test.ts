import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BusinessHours } from './locationApi'

/** Miljöberoende värden läses vid modul-laddning - importera om per test. */
async function loadLocationApi(env: Record<string, string> = {}) {
  vi.resetModules()
  const { configureSiteKit } = await import('../config')
  configureSiteKit({ apiBaseUrl: env.VITE_API_BASE_URL ?? '' })
  return import('./locationApi')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('getPublicLocationInfo', () => {
  it('hämtar publik platsinfo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          locationId: 'loc-1',
          name: 'Central Bistro',
          address: 'Main Street 1',
          timezone: 'Europe/Stockholm',
          businessHours: {},
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { getPublicLocationInfo } = await loadLocationApi({
      VITE_API_BASE_URL: 'https://api.example.com',
    })

    const info = await getPublicLocationInfo('loc-1')

    expect(info.name).toBe('Central Bistro')
    const [url] = fetchMock.mock.calls[0] as [string]
    expect(url).toBe('https://api.example.com/locations/loc-1/public-info')
  })

  it('översätter serverfel till ett kundvänligt meddelande', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'boom' }), { status: 404 })),
    )
    const { getPublicLocationInfo } = await loadLocationApi({
      VITE_API_BASE_URL: 'https://api.example.com',
    })

    await expect(getPublicLocationInfo('loc-1')).rejects.toThrow(
      'Restaurangen kunde inte hittas',
    )
  })
})

describe('availabilityLabels', () => {
  const lunch = [{ opensAt: '11:00', closesAt: '14:30' }]

  it('prints serving days and times, days without service left out', async () => {
    const { availabilityLabels } = await loadLocationApi()
    expect(availabilityLabels({
      monday: lunch, tuesday: lunch, wednesday: lunch, thursday: lunch, friday: lunch,
      saturday: [], sunday: [],
    })).toEqual(['Mån-Fre 11:00-14:30'])
    expect(availabilityLabels({
      monday: [], tuesday: [], wednesday: [], thursday: [],
      friday: [...lunch, { opensAt: '17:00', closesAt: '02:00' }], saturday: [], sunday: lunch,
    })).toEqual(['Fre 11:00-14:30, 17:00-02:00', 'Sön 11:00-14:30'])
  })

  it('is empty when always available', async () => {
    const { availabilityLabels } = await loadLocationApi()
    expect(availabilityLabels(null)).toEqual([])
    expect(availabilityLabels(undefined)).toEqual([])
  })
})

describe('businessHoursToRows', () => {
  it('slår ihop intilliggande dagar med identiska tider', async () => {
    const { businessHoursToRows } = await loadLocationApi()
    const hours: BusinessHours = {
      monday: [{ opensAt: '11:00', closesAt: '22:00' }],
      tuesday: [{ opensAt: '11:00', closesAt: '22:00' }],
      wednesday: [{ opensAt: '11:00', closesAt: '22:00' }],
      thursday: [{ opensAt: '11:00', closesAt: '22:00' }],
      friday: [{ opensAt: '11:00', closesAt: '23:00' }],
      saturday: [{ opensAt: '12:00', closesAt: '23:00' }],
      sunday: [],
    }

    expect(businessHoursToRows(hours)).toEqual([
      { days: 'Mån-Tor', hours: '11:00-22:00' },
      { days: 'Fre', hours: '11:00-23:00' },
      { days: 'Lör', hours: '12:00-23:00' },
      { days: 'Sön', hours: 'Stängt' },
    ])
  })

  it('visar "Stängt" för dagar utan intervall och stödjer flera pass', async () => {
    const { businessHoursToRows } = await loadLocationApi()
    const hours: BusinessHours = {
      monday: [
        { opensAt: '11:00', closesAt: '14:00' },
        { opensAt: '17:00', closesAt: '22:00' },
      ],
    }

    const rows = businessHoursToRows(hours)
    expect(rows[0]).toEqual({ days: 'Mån', hours: '11:00-14:00, 17:00-22:00' })
    expect(rows[1]).toEqual({ days: 'Tis-Sön', hours: 'Stängt' })
  })
})

describe('specialDayRows', () => {
  it('describes each special day for the opening hours', async () => {
    const { specialDayRows } = await loadLocationApi()
    const rows = specialDayRows([
      { date: '2026-12-24', kind: 'closed', note: 'Julafton' },
      { date: '2026-12-31', kind: 'hours', intervals: [{ opensAt: '17:00', closesAt: '23:59' }] },
      { date: '2026-10-16', kind: 'no_online' },
    ])
    expect(rows.map((r) => r.text)).toEqual([
      'Stängt (Julafton)', '17:00-23:59', 'Vanliga tider, ingen onlinebokning',
    ])
    // The exact abbreviation depends on the ICU version ("dec" / "dec.").
    expect(rows[0].label).toMatch(/^tors 24 dec/)
    expect(rows[2].label).toMatch(/^fre 16 okt/)
  })

  it('shows the fully booked periods of a day', async () => {
    const { specialDayRows } = await loadLocationApi()
    const closedIntervals = [{ opensAt: '17:00', closesAt: '22:00' }]
    const rows = specialDayRows([
      { date: '2026-12-06', kind: 'hours', intervals: [{ opensAt: '11:00', closesAt: '17:00' }], closedIntervals, note: 'Privatfest' },
      { date: '2026-12-07', kind: 'hours', intervals: [], closedIntervals: [{ opensAt: '12:00', closesAt: '13:00' }, ...closedIntervals] },
      { date: '2026-12-08', kind: 'closed', closedIntervals },
    ])
    expect(rows.map((r) => r.text)).toEqual([
      'Fullbokat 17:00-22:00 (Privatfest)', 'Fullbokat 12:00-13:00, 17:00-22:00', 'Fullbokat',
    ])
  })
})

