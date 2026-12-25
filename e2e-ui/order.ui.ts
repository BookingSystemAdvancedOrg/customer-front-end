import { test, expect, type Page } from '@playwright/test'
import { setTheme } from './lib/ui-audit'
import { uiApi } from './lib/ui-api'
import { API, LOCATION_ID } from '../e2e/fakeApi'

/**
 * Ordering by hand: from a dish on the menu to the cart in three presses, the
 * sheet's foot in reach however long the text is, and 44 px targets at 320.
 * ORDER_SHOTS=<folder> also saves a picture of every step.
 */
const SHOTS = process.env.ORDER_SHOTS
const LONG = 'Långsamt bakad deg med San Marzano, mozzarella, basilika och olivolja. '.repeat(25)

async function start(page: Page, width: number, height: number, theme: 'light' | 'dark', ordering?: object) {
  await page.setViewportSize({ width, height })
  await setTheme(page, theme)
  await page.clock.setFixedTime(new Date('2026-11-14T10:00:00+01:00'))
  await uiApi(page, {}, { pickup: true })
  await page.route(`${API}/locations/${LOCATION_ID}/menu**`, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const headers = { 'Access-Control-Allow-Origin': '*' }
    await route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({
      categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
      items: [
        { menuItemId: 'long', name: 'Pizza Margherita', description: LONG, price: 145, category: 'mains', imageKey: 'menu-images/a.jpg', options: [{ name: 'Storlek', required: true, maxChoices: 1, choices: [{ name: 'Liten', price: 0 }, { name: 'Stor', price: 30 }] }] },
        { menuItemId: 'soup', name: 'Soppa', description: 'Dagens.', price: 95, category: 'mains', imageKey: null, allergensNone: true },
      ],
    }) })
  })
  if (ordering) {
    await page.route(`${API}/locations/${LOCATION_ID}/ordering`, (route) => route.request().method() === 'OPTIONS' ? route.fallback()
      : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(ordering) }))
  }
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

const small = (page: Page, selector: string) => page.locator(selector).evaluateAll((els) => els.flatMap((el) => {
  const r = el.getBoundingClientRect()
  return r.width && (r.height < 43.5 || r.width < 43.5) ? [`${el.className || el.tagName} ${r.width}x${r.height}`] : []
}))

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[320, 640], [390, 844], [834, 1194], [1440, 900]] as const) {
    test(`three presses from the menu to the cart, foot in reach ${width} ${theme}`, async ({ page }) => {
      await start(page, width, height, theme)
      await page.goto('/')
      await page.getByRole('button', { name: 'Pizza Margherita' }).click()
      await expect(page.getByRole('dialog').getByRole('link', { name: 'Beställ' })).toBeInViewport({ ratio: 1 })
      await shot(page, `r1-menu-sheet-${width}-${theme}`)
      await page.getByRole('dialog').getByRole('link', { name: 'Beställ' }).click()
      const add = page.getByRole('dialog').getByRole('button', { name: 'Lägg till · 145 kr' })
      await expect(add).toBeInViewport({ ratio: 1 })
      expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(51.5)
      await expect(page).toHaveURL(/\/bestall$/)
      expect(await small(page, '[role=dialog] button, [role=dialog] .option-choice')).toEqual([])
      await shot(page, `r2-order-sheet-${width}-${theme}`)
      await add.click()
      const cart = page.locator('.order-cart')
      await expect(cart.getByRole('button', { name: 'Till kassan · 145 kr' })).toBeVisible()
      await cart.scrollIntoViewIfNeeded()
      expect(await small(page, '.order-cart button, .order-cart summary')).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await cart.getByRole('button', { name: /Till kassan/ }).scrollIntoViewIfNeeded()
      await shot(page, `r3-cart-${width}-${theme}`)
    })

    test(`closed: the reason in the sheet ${width} ${theme}`, async ({ page }) => {
      await start(page, width, height, theme, { open: false, reason: 'closed', pickup: true, prepMinutes: 20 })
      await page.goto('/bestall?ratt=soup')
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByText('Beställningen öppnar 12:00')).toBeInViewport({ ratio: 1 })
      await expect(sheet.getByRole('button', { name: /Lägg till/ })).toBeDisabled()
      await shot(page, `r4-closed-${width}-${theme}`)
    })
  }
}

/** Pickup later the same day: the "Hämtas" list fits, the lunch dish moves the time, and the time follows to the checkout. */
const TIMES = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 10, 14, 11, 30 + i * 15)).toISOString().replace('.000Z', 'Z'))

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[320, 640], [390, 844], [834, 1194], [1440, 900]] as const) {
    test(`pickup later the same day ${width} ${theme}`, async ({ page }) => {
      await start(page, width, height, theme, { open: true, pickup: true, prepMinutes: 20, lastOrderAt: '21:45', pickupTimes: TIMES })
      const lunchHours = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, [{ opensAt: '12:00', closesAt: '14:00' }]]))
      await page.route(`${API}/locations/${LOCATION_ID}/menu**`, (route) => route.request().method() === 'OPTIONS' ? route.fallback()
        : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({
          categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
          items: [
            { menuItemId: 'soup', name: 'Soppa', description: 'Dagens.', price: 95, category: 'mains', imageKey: null, allergensNone: true },
            { menuItemId: 'lunch', name: 'Dagens lunch', description: 'Köttbullar, gräddsås och lingon.', price: 125, category: 'mains', imageKey: null, availability: lunchHours, availableNow: false },
          ],
        }) }))
      await page.goto('/bestall')
      const cart = page.locator('.order-cart')
      const box = cart.getByRole('combobox', { name: 'Hämtas' })
      await expect(box).toHaveText(/Så snart som möjligt · ca 20 min/)
      expect(await box.locator('.combo-value').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      await shot(page, `p1-menu-${width}-${theme}`)
      await page.getByRole('button', { name: 'Lägg till Soppa' }).click()
      await box.scrollIntoViewIfNeeded()
      await box.click()
      const list = page.getByRole('listbox')
      await expect(list.getByRole('option', { name: '12:30' })).toBeVisible()
      const pop = (await page.locator('.combo-pop').boundingBox())!
      expect(pop.x).toBeGreaterThanOrEqual(0)
      expect(pop.x + pop.width).toBeLessThanOrEqual(width)
      expect(pop.y).toBeGreaterThanOrEqual(0)
      expect(pop.y + pop.height).toBeLessThanOrEqual(height + 0.5)
      await shot(page, `p2-list-${width}-${theme}`)
      await list.getByRole('option', { name: '18:00' }).click()
      await expect(box).toHaveText('18:00')
      await page.getByRole('button', { name: 'Hämta 12:30 och lägg till Dagens lunch' }).click()
      await expect(box).toHaveText('12:30')
      await box.click()
      await page.getByRole('listbox').getByRole('option', { name: '18:00' }).click()
      await expect(cart.getByText('Dagens lunch serveras inte kl. 18:00.')).toBeVisible()
      await expect(cart.getByRole('button', { name: /Till kassan/ })).toBeDisabled()
      await cart.getByRole('button', { name: /Till kassan/ }).scrollIntoViewIfNeeded()
      await shot(page, `p3-not-served-${width}-${theme}`)
      expect(await small(page, '.order-cart button, .order-cart summary, .dish-time')).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await box.click()
      await page.getByRole('listbox').getByRole('option', { name: '13:00' }).click()
      await cart.getByRole('button', { name: /Till kassan/ }).click()
      if (width < 900) await page.getByText('Visa beställning').click()
      // In the summary and in the list under the fields.
      await expect(page.getByText('13:00').locator('visible=true')).toHaveCount(2)
      await shot(page, `p4-checkout-${width}-${theme}`)

      const line = { menuItemId: 'lunch', name: 'Dagens lunch', unitPrice: 12500, quantity: 1, total: 12500, vatRate: 6 }
      const orderId = 'a'.repeat(32)
      const answer = (body: object) => ({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) })
      let sent: { pickupAt?: string } = {}
      await page.route(`${API}/order`, (route) => {
        if (route.request().method() === 'OPTIONS') return route.fallback()
        sent = route.request().postDataJSON()
        return route.fulfill(answer({ orderId, locationId: LOCATION_ID, clientSecret: 'cs_test_x', stripeAccount: 'acct_e2e', statusToken: 'tok', totalAmount: 22000, methods: ['card'] }))
      })
      await page.route(`${API}/locations/${LOCATION_ID}/order-status/**`, (route) => route.request().method() === 'OPTIONS' ? route.fallback()
        : route.fulfill(answer({ orderId, locationId: LOCATION_ID, number: 12, status: 'confirmed', paymentStatus: 'paid', mode: 'pickup', lines: [line], totalAmount: 12500, pickupAt: '2026-11-14T12:00:00Z', readyEstimate: '2026-11-14T12:00:00Z', location: { name: 'City', address: 'Gatan 1' } })))
      const next = page.locator('.checkout-next')
      await page.getByLabel('Namn').fill('Anna Ek')
      await page.getByLabel(/Mobilnummer/).fill('070-123 45 67')
      await page.getByLabel(/E-post/).fill('anna@example.se')
      await expect(page.getByRole('combobox', { name: 'Hämtas' })).toHaveText('13:00')
      await page.getByRole('checkbox', { name: /inte kan ändras/ }).check()
      await next.click()
      await expect(page.getByText(/^Hämtas 13:00 hos /)).toBeVisible()
      expect(sent.pickupAt).toBe('2026-11-14T12:00:00Z')
      await shot(page, `p6-pay-${width}-${theme}`)
      await page.goto(`/bestallning/${LOCATION_ID}/${orderId}#tok`)
      await expect(page.locator('.order-eta')).toHaveText('Hämtas 13:00')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await shot(page, `p7-status-${width}-${theme}`)
    })
  }

  for (const [width, height] of [[390, 844], [834, 1194], [1440, 900]] as const) {
    test(`the chosen time is gone after a reload ${width} ${theme}`, async ({ page }) => {
      const state = { open: true, pickup: true, prepMinutes: 20, lastOrderAt: '21:45', pickupTimes: TIMES }
      await start(page, width, height, theme, state)
      await page.goto('/bestall')
      const cart = page.locator('.order-cart')
      const box = cart.getByRole('combobox', { name: 'Hämtas' })
      await page.getByRole('button', { name: 'Lägg till Soppa' }).click()
      await box.click()
      await page.getByRole('listbox').getByRole('option', { name: '12:30' }).click()
      state.pickupTimes = TIMES.slice(4)
      await start(page, width, height, theme, state)
      await page.reload()
      await expect(cart.getByText('Kl. 12:30 går inte att välja längre. Nu hämtas maten så snart som möjligt.')).toBeVisible()
      await cart.getByRole('button', { name: /Till kassan/ }).scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await shot(page, `p8-time-gone-${width}-${theme}`)
    })
  }

  test(`before opening: order now, collect later ${theme}`, async ({ page }) => {
    await start(page, 390, 844, theme, { open: false, reason: 'closed', pickup: true, prepMinutes: 20, pickupTimes: TIMES })
    await page.goto('/bestall')
    await expect(page.getByText('Beställ nu och hämta från 12:30.')).toBeVisible()
    await shot(page, `p5-before-opening-390-${theme}`)
  })
}

/** Refunded after pickup: what went back to the gift card and the card, on the guest's own page. */
const REFUNDED = {
  orderId: 'o7', locationId: LOCATION_ID, number: 7, status: 'completed', paymentStatus: 'partly_refunded', mode: 'pickup',
  lines: [{ menuItemId: 'long', name: 'Pizza Margherita', unitPrice: 14500, quantity: 2, total: 29000, vatRate: 12 }],
  totalAmount: 29000, paidWith: { method: 'card', brand: 'visa', last4: '4242' }, refundedOre: 19000,
  giftCard: { last4: 'K7QM', debitedOre: 10000, refundedOre: 4000 },
}

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[390, 844], [834, 1194], [1280, 800], [1440, 900]] as const) {
    test(`a full kitchen offers the first free time, a refund says where the money went ${width} ${theme}`, async ({ page }) => {
      await start(page, width, height, theme, { open: false, reason: 'full', pickup: true, prepMinutes: 20, pickupTimes: TIMES })
      await page.goto('/bestall')
      await expect(page.getByText('Beställ nu och hämta från 12:30.')).toBeVisible()
      await shot(page, `f1-full-${width}-${theme}`)
      await page.route(`${API}/locations/${LOCATION_ID}/order-status/o7`, (route) => route.request().method() === 'OPTIONS' ? route.fallback()
        : route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(REFUNDED) }))
      await page.goto(`/bestallning/${LOCATION_ID}/o7#tok`)
      await expect(page.getByText('Restaurangen har betalat tillbaka 230 kr: 40 kr till ditt presentkort ****K7QM och 190 kr till ditt kort inom några bankdagar.')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      await shot(page, `f2-refund-${width}-${theme}`)
    })
  }
}

/** The checkout is one calm step: every field, the folded extras, the time and the terms, and it notices when ordering closes. */
for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[320, 640], [390, 844], [834, 1194], [1280, 800], [1440, 900]] as const) {
    test(`checkout in one step ${width} ${theme}`, async ({ page }) => {
      const state: Record<string, unknown> = { open: true, pickup: true, prepMinutes: 20, lastOrderAt: '21:45', pickupTimes: TIMES }
      await start(page, width, height, theme, state)
      await page.goto('/bestall')
      await page.getByRole('button', { name: 'Lägg till Soppa' }).click()
      const next = page.locator('.checkout-next')
      await next.click()
      await expect(page.getByRole('heading', { level: 1, name: 'Dina uppgifter' })).toBeFocused()
      const full = async (name: string) => {
        if (!SHOTS) return
        await page.waitForTimeout(500)
        await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png`, fullPage: true })
      }
      await shot(page, `c1-details-${width}-${theme}`)
      await full('c1-full')
      await next.click()
      await expect(page.locator('.checkout-details [aria-invalid=true]')).toHaveCount(4)
      await expect(page.getByLabel('Namn')).toBeFocused()
      await full('c2-errors')
      await page.getByLabel('Namn').fill('Anna Ek')
      await page.getByRole('button', { name: 'Allergier eller önskemål?' }).click()
      await page.getByRole('button', { name: 'Har du ett presentkort?' }).click()
      await expect(page.getByLabel(/Presentkortskod/)).toBeVisible()
      await full('c3-open')
      expect(await small(page, '.checkout-details button, .checkout-details input:not([type=checkbox])')).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      Object.assign(state, { open: false, reason: 'closed', pickupTimes: [] })
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await expect(page.locator('.checkout-closed')).toBeInViewport({ ratio: 1 })
      await expect(next).toBeDisabled()
      await expect(page.getByLabel('Namn')).toHaveValue('Anna Ek')
      await shot(page, `c4-closed-${width}-${theme}`)
    })
  }
}

/** What the server refuses is said where the guest looks: under the gift card, or above the fixed button. */
for (const [width, height] of [[320, 640], [390, 844], [834, 1194], [1280, 800]] as const) {
  test(`a refused order is said in view ${width}`, async ({ page }) => {
    await start(page, width, height, width === 390 ? 'dark' : 'light', { open: true, pickup: true, prepMinutes: 20, pickupTimes: TIMES })
    let error = 'payment_unavailable'
    await page.route(`${API}/order`, (route) => route.request().method() === 'OPTIONS' ? route.fallback()
      : route.fulfill({ status: 409, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error }) }))
    await page.goto('/bestall')
    await page.getByRole('button', { name: 'Lägg till Soppa' }).click()
    const next = page.locator('.checkout-next')
    await next.click()
    await page.getByLabel('Namn').fill('Anna Ek')
    await page.getByLabel(/Mobilnummer/).fill('070-123 45 67')
    await page.getByLabel(/E-post/).fill('anna@example.se')
    await page.getByRole('button', { name: 'Har du ett presentkort?' }).click()
    await page.getByLabel(/Presentkortskod/).fill('ABCD-ABCD-ABCD-ABCD')
    await page.getByRole('checkbox', { name: /inte kan ändras/ }).check()
    const clear = async () => {
      const note = page.locator('#order-error')
      await expect(note).toBeInViewport({ ratio: 1 })
      const [a, b] = [(await note.boundingBox())!, (await next.boundingBox())!]
      expect(a.y + a.height <= b.y || a.x + a.width <= b.x).toBe(true)
    }
    await next.click()
    await expect(page.getByText('Betalningen är inte tillgänglig just nu. Försök igen om en stund.')).toBeVisible()
    await clear()
    await shot(page, `e1-refused-${width}`)
    error = 'gift_card_not_found'
    await next.click()
    await expect(page.locator('.checkout-details #order-error')).toHaveText('Presentkortskoden känns inte igen. Kontrollera koden.')
    await expect(page.getByLabel(/Presentkortskod/)).toBeFocused()
    await clear()
    // The marked field shows too, below the site header.
    const header = (await page.locator('header').first().boundingBox())!
    expect((await page.getByLabel(/Presentkortskod/).boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height)
    await shot(page, `e2-giftcard-${width}`)
  })
}
