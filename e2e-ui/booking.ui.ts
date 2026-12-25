import { test, expect, type Locator, type Page } from '@playwright/test'
import { setTheme } from './lib/ui-audit'
import { MANAGE_PATH, uiApi } from './lib/ui-api'

/**
 * What the booking flow must fit on the screen: the button to go on right after a
 * time is picked, faults together with their fields, the whole confirmation,
 * the cancel question from the text message link, time and table side by side
 * on a wide screen, and no sideways scroll at 320 px in any booking or checkout step.
 * SHOTS_DIR=<folder> also saves every step as a picture.
 */
const LOCATION = '**/locations/loc-1'
const NOW = new Date('2026-11-14T10:00:00+01:00')
const DAY = '2026-11-14'

const json = (body: unknown, status = 200) => ({
  status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: JSON.stringify(body),
})
const table = (elementId: string, x: number, z: number, seats: number, label: string) => ({
  elementId, type: 'table', x, y: 0, z, width: seats > 4 ? 2 : 1, height: 0.75, depth: 1, rotationY: 0, shape: 'rect', seats, zone: 'main', label,
})
const guarantee = { minPartySize: 2, noShowFeePerPerson: 200, lateCancelFeePerPerson: 100, cancelCutoffHours: 24 }

async function open(page: Page, path: string, width: number, height: number, theme: 'light' | 'dark', card = false) {
  await page.setViewportSize({ width, height })
  await setTheme(page, theme)
  await page.clock.setFixedTime(NOW)
  await uiApi(page, { now: () => NOW.getTime() })
  await page.route(`${LOCATION}/layout/active`, (route) => route.fulfill(json({
    floors: [], elements: [table('T1', 1, 1, 4, '1'), table('T2', 4, 1, 6, '2'), table('T3', 1, 4, 2, '3'), table('T4', 4, 4, 2, '4')],
  })))
  const held = { date: DAY, startTime: '18:30', endTime: '20:30', partySize: 2, tableIds: ['T1'], tableLabels: ['1'], durationMinutes: 120 }
  await page.route(`${LOCATION}/holds`, (route) => route.request().method() === 'POST'
    ? route.fulfill(json({ ...held, holdId: 'h1', manageToken: 'tok', expiresAt: '2026-11-14T09:15:00Z', holdMinutes: 15, cardRequired: card }, 201))
    : route.fallback())
  await page.route(`${LOCATION}/reservations`, (route) => route.request().method() === 'POST'
    ? route.fulfill(json({
        ...held, reservationId: 'r9', status: 'reserved', customerName: 'Anna Andersson', cancellable: true, manageToken: 'tok',
        location: { locationId: 'loc-1', name: 'Testkrogen City', address: 'Gatan 1, 111 22 Stockholm' },
      }, 201))
    : route.fallback())
  if (card) {
    await page.addInitScript((terms) => {
      const { fetch } = window
      window.fetch = async (input, init) => {
        const answer = await fetch(input, init)
        if (!String(input instanceof Request ? input.url : input).includes('/site-config')) return answer
        const config = await answer.json()
        config.locations[0].guarantee = terms
        return new Response(JSON.stringify(config), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
    }, guarantee)
  }
  await page.goto(path)
  await page.waitForSelector('h1, h2')
  await page.waitForLoadState('networkidle').catch(() => {})
}

/** Wholly inside the window and not covered (the header, the held table's banner). */
async function onScreen(locator: Locator) {
  await expect(locator).toBeInViewport({ ratio: 1 })
  expect(await locator.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return [box.top + 3, box.bottom - 3].every((y) => {
      const top = document.elementFromPoint(box.left + box.width / 2, y)
      return !!top && (el.contains(top) || top.contains(el))
    })
  }), `${locator} is covered`).toBe(true)
}

async function noSidewaysScroll(page: Page, step: string) {
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
  expect(scroll, step).toBe(client)
  // The step rail: every number wholly on the page, no name over the next number.
  const rail = await page.locator('.flow .flow-step').evaluateAll((els) => els.map((el) => {
    const ends = [...el.querySelectorAll('.flow-no, .flow-label')].map((x) => x.getBoundingClientRect()).filter((r) => r.width > 1)
    return [Math.min(...ends.map((r) => r.left)), Math.max(...ends.map((r) => r.right))]
  }))
  rail.forEach(([left, right], i) => {
    expect(right, `${step}: step ${i + 1}`).toBeLessThanOrEqual(client - 8)
    if (i > 0) expect(left, `${step}: step ${i + 1}`).toBeGreaterThanOrEqual(rail[i - 1][1])
  })
}

const pickTime = async (page: Page) => {
  await page.getByRole('button', { name: '18:30' }).click()
  await page.waitForTimeout(700)
}
const next = (page: Page) => page.getByRole('button', { name: 'Fortsätt med bord 1' })

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [834, 1194], [1440, 900]] as const) {
    const shot = async (page: Page, name: string, fullPage = false) => {
      const file = `${name}-${width}-${theme}.png`
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${file}`, fullPage })
      await noSidewaysScroll(page, file)
    }

    test(`booking fits ${width} ${theme}`, async ({ page }) => {
      await open(page, '/boka-bord', width, height, theme)
      await expect(page.getByRole('button', { name: '18:30' })).toBeVisible()
      await shot(page, '1-start')
      if (width === 390) await onScreen(page.getByRole('button', { name: '17:00' }))

      await pickTime(page)
      await shot(page, '2-time')
      if (width !== 320) await onScreen(next(page))
      if (width < 1024) {
        await expect(page.locator('.f3d-scene')).toHaveCount(0)
        await page.getByRole('button', { name: 'Välj bord själv' }).click()
      } else {
        await onScreen(page.getByRole('button', { name: '18:30' }))
        await expect(page.locator('.booking-plan .f3d-scene')).toBeInViewport({ ratio: 1 })
      }
      await expect(page.locator('.f3d-scene')).toBeVisible()
      await shot(page, '3-plan', true)

      await next(page).click()
      const submit = page.getByRole('button', { name: 'Boka bordet' })
      await submit.waitFor()
      await page.waitForTimeout(500)
      await submit.click()
      await page.waitForTimeout(300)
      await expect(page.getByLabel('Namn')).toBeFocused()
      await onScreen(page.getByLabel('Namn'))
      await onScreen(page.getByText('Fyll i ditt namn.'))
      await shot(page, '4-errors')
      await shot(page, '4-errors-full', true)

      await page.getByLabel('Namn').fill('Anna Andersson')
      await page.getByLabel('E-post').fill('anna.andersson@exempel.se')
      await page.getByLabel('Telefon').fill('0701234567')
      await page.getByRole('checkbox', { name: /bokningsvillkoren/ }).check()
      await submit.click()
      await page.getByRole('link', { name: 'Ändra eller avboka' }).waitFor()
      await page.waitForTimeout(1200)
      await shot(page, '5-confirm')
      if (width === 390) {
        await onScreen(page.getByRole('heading', { name: /Välkommen/ }))
        await onScreen(page.getByRole('link', { name: 'Lägg till i kalendern' }))
        await onScreen(page.getByRole('button', { name: 'Kopiera länken' }))
      }
    })

    test(`card terms ${width} ${theme}`, async ({ page }) => {
      await open(page, '/boka-bord', width, height, theme, true)
      await expect(page.getByText('Kort krävs · 0 kr dras nu')).toBeVisible()
      if (width === 390) await onScreen(page.getByRole('button', { name: '17:00' }))
      await shot(page, '8-card')
      await pickTime(page)
      await next(page).click()
      await expect(page.getByText('Uteblivet besök 400 kr · fri avbokning till 24 timmar före')).toBeVisible()
      await page.waitForTimeout(500)
      await shot(page, '8-card-details', true)
    })

    test(`own booking and the cancel link ${width} ${theme}`, async ({ page }) => {
      await open(page, MANAGE_PATH.replace('#', '?steg=avboka#'), width, height, theme)
      const ask = page.getByRole('group', { name: 'Avboka bordet?' })
      await expect(ask).toBeFocused()
      await page.waitForTimeout(400)
      await shot(page, '6-cancel')
      if (width !== 320) {
        await onScreen(page.getByRole('heading', { name: 'Avboka bordet?' }))
        await onScreen(page.getByRole('button', { name: 'Behåll bokningen' }))
        await onScreen(page.getByRole('button', { name: 'Avboka bordet' }))
      }
      await page.getByRole('button', { name: 'Behåll bokningen' }).click()
      await expect(page.getByRole('button', { name: 'Ändra bokning' })).toBeVisible()
      await shot(page, '7-manage', true)
      await page.getByRole('button', { name: 'Ändra bokning' }).click()
      await page.getByRole('button', { name: 'Välj den nya tiden' }).waitFor()
      await page.waitForTimeout(400)
      await shot(page, '7-change', true)
    })

    if (width === 320 || width === 390) {
      test(`checkout steps ${width} ${theme}`, async ({ page }) => {
        await open(page, '/bestall', width, height, theme)
        await page.getByRole('button', { name: /Råbiff/ }).first().click()
        await page.waitForTimeout(500)
        await shot(page, '9-cart', true)
        await page.getByRole('button', { name: 'Fortsätt' }).click()
        await page.getByLabel('Namn').fill('Anna Andersson')
        await page.getByLabel('Mobilnummer').fill('0701234567')
        await shot(page, '9-who')
        await page.getByRole('button', { name: 'Fortsätt' }).click()
        await page.getByLabel(/^E-post/).fill('anna.andersson@exempel.se')
        await shot(page, '9-receipt')
        await page.getByRole('button', { name: 'Fortsätt' }).click()
        await page.getByRole('button', { name: /^Till betalning/ }).waitFor()
        await shot(page, '9-confirm', true)

        await page.route('**/order', (route) => route.request().method() === 'POST'
          ? route.fulfill(json({
              orderId: 'o1', locationId: 'loc-1', orderNumber: 12, orderType: 'pickup', status: 'awaiting_payment', items: [],
              totalAmount: 21500, clientSecret: 'pi_e2e_secret_e2e', stripeAccount: 'acct_e2e', methods: ['card', 'swish'],
            }, 201))
          : route.fallback())
        await page.getByRole('checkbox', { name: /Jag förstår/ }).check()
        await page.getByRole('button', { name: /^Till betalning/ }).click()
        await page.getByRole('button', { name: /^Betala 215/ }).waitFor()
        await page.waitForTimeout(500)
        await shot(page, '9-pay', true)
      })
    }
  }
}
