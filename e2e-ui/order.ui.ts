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
