import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { API, EVENT, EVENTS, LOCATION_ID, TICKET_TOKEN, fakeApi, siteConfig, ticketPage } from '../../e2e/fakeApi'
import { guestChangeFake } from '../../packages/site-kit/src/test/guestChange'
import type { GuestChangeFakeOptions } from '../../packages/site-kit/src/test/guestChange'

export { TICKET_TOKEN, EVENT }
/** The guest's own booking (manage link): /bokning/loc-1/r1#tok, with Ändra bokning (site-kit guestChangeFake). */
export const MANAGE_PATH = `/bokning/${LOCATION_ID}/r1#tok`
const dish = readFileSync(resolve(import.meta.dirname, '../fixtures/dish.jpg'))

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) })

const menu = {
  categories: [{ categoryId: 'starters', name: 'Förrätter' }, { categoryId: 'mains', name: 'Varmrätter' }, { categoryId: 'desserts', name: 'Efterrätter' }, { categoryId: 'drinks', name: 'Drycker' }],
  items: [
    { menuItemId: 'm1', name: 'Toast Skagen med dill och citron och en alldeles för lång rubrik för att testa radbrytning', description: 'Handskalade räkor, löjrom och rostat surdegsbröd. Serveras med smör och en kvist dill.', price: 165, category: 'starters', imageKey: 'menu-images/a.jpg', allergens: ['gluten', 'crustaceans', 'milk'] },
    { menuItemId: 'm2', name: 'Råbiff', description: 'Med kapris, rödlök, äggula och pommes.', price: 215, category: 'mains', imageKey: null, allergens: ['eggs'] },
    { menuItemId: 'm3', name: 'Pizza Margherita', description: 'San Marzano, mozzarella, basilika.', price: 145, category: 'mains', imageKey: 'menu-images/a.jpg', options: [{ name: 'Storlek', required: true, maxChoices: 1, choices: [{ name: 'Liten', price: 0 }, { name: 'Stor', price: 30 }] }] },
    { menuItemId: 'm4', name: 'Crème brûlée', description: 'Klassisk, med vanilj.', price: 95, category: 'desserts', imageKey: null },
    { menuItemId: 'm5', name: 'Husets rödvin', description: 'Glas, 12 cl.', price: 110, category: 'drinks', imageKey: null, alcohol: true },
    { menuItemId: 'm6', name: 'Hembryggd ingefärsläsk', description: '33 cl.', price: 55, category: 'drinks', imageKey: null },
  ],
}
const hours = { opensAt: '11:00', closesAt: '22:00' }
const info = {
  locationId: LOCATION_ID, name: 'Testkrogen City', address: 'Gatan 1, 111 22 Stockholm', phoneNumber: '08-123 456 78', email: 'city@testkrogen.se', timezone: 'Europe/Stockholm',
  businessHours: { monday: [hours], tuesday: [hours], wednesday: [hours], thursday: [hours], friday: [{ opensAt: '11:00', closesAt: '23:00' }], saturday: [{ opensAt: '12:00', closesAt: '23:00' }], sunday: [] },
}
const slots = ['17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30'].map((t, i) => ({
  startTime: t, endTime: `${20 + (i % 3)}:00`, layoutVersion: 1, tables: [{ tableId: 'T1', seats: 4 }, { tableId: 'T2', seats: 6 }], options: [{ tableIds: ['T1'], seats: 4 }, { tableIds: ['T2'], seats: 6 }],
}))

const cateringSettings = {
  enabled: true, minPortions: 10, maxPortions: 300, advanceDays: 4, pickup: true, delivery: true, deliveryArea: 'Stockholm', maxDistanceKm: 25,
  priceWithinLimit: 395, priceBeyondLimit: 795, allowOutsideArea: false, cleaningFeePerTray: 99, terms: 'Villkor', offerValidDays: 7, paymentTermsDays: 30, minGuests: 10,
}
const cateringMenu = {
  packages: [{ packageId: 'p1', name: 'Buffé Roma', description: 'Lasagne, sallad och bröd.', dishIds: ['d1', 'd2'], minGuests: 10 }],
  dishes: [
    { dishId: 'd1', name: 'Lasagne', description: 'Med bechamel och parmesan.', allergens: ['gluten', 'milk'] },
    { dishId: 'd2', name: 'Grönsallad', description: 'Säsongens grönt.', dietary: ['vegan'] },
  ],
}
const cateringQuote = {
  lines: [{ kind: 'package', packageId: 'p1', name: 'Buffé Roma', quantity: 20 }],
  guests: 20, portions: 20, split: false, tierName: null, discountPercent: 0, deliveryFee: 0, cleaningFee: 0,
  totalExVat: 437500, total: 490000, vat: 52500, vatRate: 12, serviceIncluded: false, distanceKm: null, deliveryFeeManual: false, earliestDate: '2026-11-18',
}
/** The welcome coupon (OfferCard), only with uiApi(page, {}, { offer: true }). */
const welcomeOffer = {
  percent: 15, minOrderOre: 30000, validDays: 14, headline: 'Välkommen hit', text: 'Lämna din e-post så får du 15 % på första beställningen.',
  buttonLabel: 'Skicka koden', imageUrl: null, dishName: null, delaySeconds: 1, scrollPercent: 0, pages: 'all', frequency: 'page', showOnMobile: true,
}
const giftOffer = { amountsSek: [300, 500, 1000], customMinSek: 100, customMaxSek: 5000, validityMonths: 24 }

/** All guest-site features on, with data on every page. Falls back to the e2e fakeApi for events and tickets.
 * `change` sets up the manage page's fake backend (card from 5 people by default). */
export async function uiApi(
  page: Page,
  change: GuestChangeFakeOptions = {},
  extra: { offer?: boolean; name?: string; specialDays?: unknown[]; closedTimes?: Record<string, string[]>; pickup?: boolean } = {},
) {
  await fakeApi(page)
  const manage = guestChangeFake({ locationId: LOCATION_ID, ...change })
  await page.route('https://img.e2e.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/jpeg', body: dish }))
  await page.route(`${API}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fallback()
    const u = new URL(req.url())
    const p = u.pathname
    const answer = manage.handle(req.method(), p + u.search, req.headers(), req.postData() ? req.postDataJSON() : undefined)
    if (answer) return route.fulfill(json(answer.body, answer.status))
    if (p === '/site-config') {
      const c = siteConfig(true)
      return route.fulfill(json({ ...c, tenant: { ...c.tenant, ...(extra.name ? { name: extra.name } : {}), features: { reservations: true, ordering: true, catering: true, giftCards: true, waitlist: true, events: true, terminal: false, ...(extra.offer ? { marketing: true } : {}) }, branding: { tagline: 'God mat i stan sedan 1998' } }, locations: [{ ...c.locations[0], ...info, waitlist: { publicJoin: true }, ...(extra.pickup ? { ordering: { pickup: true, prepMinutes: 20 } } : {}), ...(extra.specialDays ? { specialDays: extra.specialDays } : {}) }] }))
    }
    if (p === '/m/offer') return route.fulfill(json({ offer: extra.offer ? welcomeOffer : null }))
    if (p === `/locations/${LOCATION_ID}/menu`) return route.fulfill(json(menu))
    if (p === `/locations/${LOCATION_ID}/public-info`) return route.fulfill(json(info))
    if (p === `/locations/${LOCATION_ID}/availability`) {
      const date = u.searchParams.get('date') ?? ''
      const closed = extra.closedTimes?.[date]
      return route.fulfill(json({
        locationId: LOCATION_ID, date, timezone: 'Europe/Stockholm',
        slots: closed ? slots.filter((s) => !closed.includes(s.startTime)) : slots,
        ...(closed ? { closedTimes: closed } : {}),
      }))
    }
    if (p === `/locations/${LOCATION_ID}/ordering`) return route.fulfill(json({ open: true, pickup: true, table: true, prepMinutes: 20, closesAt: '22:00' }))
    if (p === `/locations/${LOCATION_ID}/layout/active`) return route.fulfill(json({ layout: null }, 404))
    if (p === `/locations/${LOCATION_ID}/catering/settings`) return route.fulfill(json(cateringSettings))
    if (p === `/locations/${LOCATION_ID}/catering/discount-tiers`) return route.fulfill(json({ tiers: [] }))
    if (p === `/locations/${LOCATION_ID}/catering/menu`) return route.fulfill(json(cateringMenu))
    if (p === `/locations/${LOCATION_ID}/catering/quote`) return route.fulfill(json(cateringQuote))
    if (p === `/public/locations/${LOCATION_ID}/gift-cards/offer`) return route.fulfill(json(giftOffer))
    if (p === `/public/locations/${LOCATION_ID}/events`) return route.fulfill(json(EVENTS))
    if (p === `/public/tickets/${TICKET_TOKEN}`) return route.fulfill(json(ticketPage(false, false)))
    return route.fallback()
  })
}
