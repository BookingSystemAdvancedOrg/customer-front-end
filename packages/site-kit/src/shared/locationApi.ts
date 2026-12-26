import { apiGet, ApiError } from './api'

/**
 * Klient mot backendens PUBLIKA platsinfo-endpoint (openapi.yaml,
 * Locations-taggen):
 *
 *   GET /locations/{id}/public-info - namn, adress, kontakt och
 *   öppettider, ingen inloggning krävs (`security: []`). Kontaktfälten
 *   kan saknas helt på äldre platsposter som föregår dem.
 */

export interface DayHoursRange {
  opensAt: string
  closesAt: string
}

export type Weekday =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday'

export type BusinessHours = Partial<Record<Weekday, DayHoursRange[]>>

export interface PublicLocationInfo {
  locationId: string
  name: string
  address?: string
  email?: string
  phoneNumber?: string
  timezone: string
  businessHours: BusinessHours
}

function toFriendlyLocationError(err: unknown): Error {
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new Error('Platsinformationen tog för lång tid att hämta.')
  }
  if (!(err instanceof ApiError)) {
    return err instanceof Error ? err : new Error('Ett okänt fel inträffade.')
  }

  console.error(`[LocationInfo] ${err.status}: ${err.message}`)

  switch (err.status) {
    case 404:
      return new ApiError(404, 'Restaurangen kunde inte hittas.')
    case 503:
      return new ApiError(
        503,
        'Platsinformationen är tillfälligt otillgänglig. Försök igen.',
      )
    default:
      return new ApiError(
        err.status,
        'Platsinformationen kunde inte hämtas just nu.',
      )
  }
}

/** Publik platsinfo för en restaurang: namn, adress, kontakt, öppettider. */
export async function getPublicLocationInfo(
  locationId: string,
): Promise<PublicLocationInfo> {
  try {
    return await apiGet<PublicLocationInfo>(
      `/locations/${encodeURIComponent(locationId)}/public-info`,
    )
  } catch (err) {
    throw toFriendlyLocationError(err)
  }
}

const WEEKDAY_ORDER: Weekday[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]

const WEEKDAY_SHORT: Record<Weekday, string> = {
  monday: 'Mån',
  tuesday: 'Tis',
  wednesday: 'Ons',
  thursday: 'Tor',
  friday: 'Fre',
  saturday: 'Lör',
  sunday: 'Sön',
}

const CLOSED = 'Stängt'

function formatRanges(ranges: DayHoursRange[] | undefined): string {
  if (!ranges || ranges.length === 0) return CLOSED
  return ranges.map((r) => `${r.opensAt}-${r.closesAt}`).join(', ')
}

export interface OpeningHoursRow {
  days: string
  hours: string
}

/**
 * Öppettider per veckodag till visningsrader, med intilliggande dagar som
 * har identiska tider slagna ihop (t.ex. "Mån-Tor" · "11:00-22:00") -
 * samma visningsform som den tidigare hårdkodade listan i restaurant.ts.
 */
export function businessHoursToRows(hours: BusinessHours): OpeningHoursRow[] {
  const days = WEEKDAY_ORDER.map((day) => ({
    day,
    label: formatRanges(hours[day]),
  }))
  const rows: OpeningHoursRow[] = []
  let i = 0
  while (i < days.length) {
    let j = i
    while (j + 1 < days.length && days[j + 1].label === days[i].label) j++
    const daysLabel =
      i === j
        ? WEEKDAY_SHORT[days[i].day]
        : `${WEEKDAY_SHORT[days[i].day]}-${WEEKDAY_SHORT[days[j].day]}`
    rows.push({ days: daysLabel, hours: days[i].label })
    i = j + 1
  }
  return rows
}

/**
 * När en rätt eller kategori serveras (menyns `availability`, samma form som
 * öppettiderna) som textrader, till exempel "Mån-Fre 11:00-14:30". Dagar utan
 * servering utelämnas; null eller saknas (alltid) ger [].
 */
export function availabilityLabels(availability: BusinessHours | null | undefined): string[] {
  if (!availability) return []
  return businessHoursToRows(availability)
    .filter((row) => row.hours !== CLOSED)
    .map((row) => `${row.days} ${row.hours}`)
}

/** En avvikande dag så som gästsidan får den. */
interface PublicSpecialDay {
  date: string
  kind: 'closed' | 'hours' | 'no_online'
  intervals?: DayHoursRange[]
  /** Fullbokat för onlinegäster vissa tider (intervals är det som går att boka; restaurangen är öppen). */
  closedIntervals?: DayHoursRange[]
  note?: string
}

/** En avvikande dag som rad i öppettiderna: "tors 24 dec" + "Stängt (Julafton)" eller "Fullbokat 17:00-20:00". */
export interface SpecialDayRow {
  date: string
  label: string
  text: string
}

export function specialDayRows(days: PublicSpecialDay[]): SpecialDayRow[] {
  return days.map((d) => {
    const [y, m, day] = d.date.split('-').map(Number)
    const label = new Intl.DateTimeFormat('sv-SE', {
      weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
    }).format(new Date(Date.UTC(y, m - 1, day)))
    const booked = d.closedIntervals?.length ? formatRanges(d.closedIntervals) : null
    const base =
      d.kind === 'closed'
        ? booked ? 'Fullbokat' : CLOSED
        : d.kind === 'hours'
          ? booked
            ? `Fullbokat ${booked}`
            : (d.intervals ?? []).map((i) => `${i.opensAt}-${i.closesAt}`).join(', ')
          : 'Vanliga tider, ingen onlinebokning'
    return { date: d.date, label, text: d.note ? `${base} (${d.note})` : base }
  })
}


/* --- Öppet just nu ---------------------------------------------------------- */

export interface OpenStatus {
  open: boolean
  /** "Öppet till 22:00" / "Öppnar 11:00" / "Öppnar tis 11:00" / "Stängt idag". */
  text: string
}

const JS_DAY: Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Datum, veckodag och klockslag (HH:MM) i restaurangens tidszon. */
function zonedNow(now: Date, timeZone: string): { date: string; day: Weekday; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { date: `${get('year')}-${get('month')}-${get('day')}`, day: JS_DAY[Math.max(0, wd)], time: `${get('hour')}:${get('minute')}` }
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * Är platsen öppen nu, och i så fall till när - annars när den öppnar.
 * Avvikande dagar (stängt / andra tider) går före veckoschemat. En dag med
 * fullbokade pass (closedIntervals) följer veckoschemat: restaurangen är öppen,
 * det är bara onlinebokningen som är full. Ett pass som går över midnatt
 * (t.ex. 18:00-02:00) räknas som öppet efter midnatt.
 */
/** Tidszonens nu, med Stockholm när tidszonen är okänd. */
function zonedOrDefault(now: Date, timeZone: string) {
  try {
    return zonedNow(now, timeZone)
  } catch {
    return zonedNow(now, 'Europe/Stockholm')
  }
}

/**
 * Passen ett visst datum: avvikande dag (stängt / andra tider) före
 * veckoschemat; en dag med fullbokade pass (closedIntervals) följer schemat.
 */
export function rangesOn(
  hours: BusinessHours,
  special: Map<string, PublicSpecialDay>,
  date: string,
  day: Weekday,
): DayHoursRange[] {
  const s = special.get(date)
  if (s?.closedIntervals?.length) return hours[day] ?? []
  if (s?.kind === 'closed') return []
  if (s?.kind === 'hours') return s.intervals ?? []
  return hours[day] ?? []
}

/** Gårdagens pass som går över midnatt, som pass från 00:00 i dag. */
function spillFrom(yesterday: DayHoursRange[]): DayHoursRange[] {
  return yesterday
    // Stängning 00:00 slutar vid midnatt: inget spiller över till i dag.
    .filter((r) => r.closesAt < r.opensAt && r.closesAt !== '00:00')
    .map((r) => ({ opensAt: '00:00', closesAt: r.closesAt }))
}

/**
 * Dagens öppettider i platsens tidszon, med samma regler som openStatus:
 * avvikande dagar, fullbokade pass och gårdagens pass över midnatt (först,
 * som 00:00-02:00). Tom lista = stängt i dag.
 */
export function todayHours(
  hours: BusinessHours,
  specialDays: PublicSpecialDay[] = [],
  timeZone = 'Europe/Stockholm',
  now: Date = new Date(),
): DayHoursRange[] {
  const zoned = zonedOrDefault(now, timeZone)
  const special = new Map(specialDays.map((d) => [d.date, d]))
  const dayIndex = JS_DAY.indexOf(zoned.day)
  const today = rangesOn(hours, special, zoned.date, zoned.day)
  const spill = spillFrom(rangesOn(hours, special, addDays(zoned.date, -1), JS_DAY[(dayIndex + 6) % 7]))
  return [...spill, ...[...today].sort((a, b) => a.opensAt.localeCompare(b.opensAt))]
}

export function openStatus(
  hours: BusinessHours,
  specialDays: PublicSpecialDay[] = [],
  timeZone = 'Europe/Stockholm',
  now: Date = new Date(),
): OpenStatus {
  const zoned = zonedOrDefault(now, timeZone)
  const special = new Map(specialDays.map((d) => [d.date, d]))
  const rangesFor = (date: string, day: Weekday): DayHoursRange[] => rangesOn(hours, special, date, day)
  const dayIndex = JS_DAY.indexOf(zoned.day)
  const today = rangesFor(zoned.date, zoned.day)
  const yesterday = rangesFor(addDays(zoned.date, -1), JS_DAY[(dayIndex + 6) % 7])

  // Gårdagens pass som går över midnatt.
  const spill = spillFrom(yesterday)
  for (const r of spill) {
    if (zoned.time >= r.opensAt && zoned.time < r.closesAt) return { open: true, text: `Öppet till ${r.closesAt}` }
  }
  for (const r of today) {
    const overnight = r.closesAt < r.opensAt
    if (zoned.time >= r.opensAt && (overnight || zoned.time < r.closesAt)) {
      return { open: true, text: `Öppet till ${r.closesAt}` }
    }
  }
  const later = [...today, ...spill]
    .filter((r) => r.opensAt > zoned.time)
    .sort((a, b) => a.opensAt.localeCompare(b.opensAt))
  if (later.length) return { open: false, text: `Öppnar ${later[0].opensAt}` }
  for (let n = 1; n <= 7; n++) {
    const day = JS_DAY[(dayIndex + n) % 7]
    const ranges = rangesFor(addDays(zoned.date, n), day)
    if (ranges.length) {
      const first = [...ranges].sort((a, b) => a.opensAt.localeCompare(b.opensAt))[0]
      const when = n === 1 ? 'i morgon' : WEEKDAY_SHORT[day].toLowerCase()
      return { open: false, text: `Öppnar ${when} ${first.opensAt}` }
    }
  }
  return { open: false, text: 'Stängt' }
}
