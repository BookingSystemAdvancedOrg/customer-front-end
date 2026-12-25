import { test, expect, type Page } from '@playwright/test'
import { setTheme } from './lib/ui-audit'
import { MANAGE_PATH, uiApi } from './lib/ui-api'

/**
 * The look rules that only a browser can check: paper that hides the page
 * under it, solid reading surfaces, no colour fringe on glass edges.
 */
type Extra = Parameters<typeof uiApi>[2]

async function open(page: Page, path: string, { width, height, theme, extra }: { width: number; height: number; theme: 'light' | 'dark'; extra?: Extra }) {
  await page.setViewportSize({ width, height })
  await setTheme(page, theme)
  await page.clock.setFixedTime(new Date('2026-11-14T10:00:00+01:00'))
  await uiApi(page, {}, extra)
  await page.goto(path)
  await page.waitForSelector('h1, h2')
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(500)
}

/** Pixels in a hue the wallpaper and the brand never use: yellow, green, cyan, blue, magenta. */
async function fringePixels(page: Page, png: Buffer): Promise<string[]> {
  return page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const { data } = ctx.getImageData(0, 0, img.width, img.height)
    const odd: string[] = []
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      if (b > r + 24 || g > r + 24 || (r > 200 && g > 200 && b < 130)) odd.push(`${(i / 4) % img.width},${Math.floor(i / 4 / img.width)} rgb(${r},${g},${b})`)
    }
    return odd.slice(0, 20)
  }, `data:image/png;base64,${png.toString('base64')}`)
}

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    test(`no colour fringe on panel edges ${width} ${theme} @x`, async ({ page }) => {
      for (const path of ['/integritetspolicy', '/kontakt', '/evenemang']) {
        await open(page, path, { width, height, theme })
        // The flag has colours of its own.
        expect(await fringePixels(page, await page.screenshot({ mask: [page.locator('.lang-picker')], maskColor: '#000000' })), path).toEqual([])
      }
    })
  }

  test(`the coupon hides the menu under it ${theme} @x`, async ({ page }) => {
    await open(page, '/meny', { width: 390, height: 844, theme, extra: { offer: true } })
    await page.locator('.offer-peek-open').click()
    const ticket = page.locator('.offer-ticket')
    const paper = () => ticket.evaluate((el) => ({ glass: el.hasAttribute('data-glass'), color: getComputedStyle(el).backgroundColor, ink: getComputedStyle(el.querySelector('h2')!).color }))
    const white = { glass: false, color: 'rgb(253, 250, 246)', ink: 'rgb(26, 18, 14)' }
    expect(await paper()).toEqual(white)
    await page.locator('.offer-submit').click()
    await expect(ticket.locator('.offer-error')).toHaveCount(2)
    expect(await paper()).toEqual(white)
  })

  test(`reading surfaces are nearly solid ${theme} @x`, async ({ page }) => {
    const want = theme === 'light' ? 0.95 : 0.94
    for (const [path, selectors] of [
      ['/meny', ['.menu', '.site-footer']],
      ['/boka-bord', ['.booking-step']],
      ['/bestall', ['.order-menu']],
      ['/integritetspolicy', ['.page-prose']],
    ] as const) {
      await open(page, path, { width: 390, height: 844, theme })
      for (const selector of selectors) {
        const veil = await page.locator(selector).first().evaluate((el) => Number(getComputedStyle(el).getPropertyValue('--lg-veil-center')))
        expect(veil, `${path} ${selector}`).toBe(want)
      }
    }
  })

  test(`the booking receipt is white torn paper ${theme} @x`, async ({ page }) => {
    await open(page, MANAGE_PATH, { width: 390, height: 844, theme })
    const receipt = await page.locator('.booking-confirmation').evaluate((el) => {
      const edge = getComputedStyle(el, '::after')
      return { glass: el.hasAttribute('data-glass'), color: getComputedStyle(el).backgroundColor, mask: getComputedStyle(el).maskImage, edge: edge.height, below: edge.top === getComputedStyle(el).height, edgeMask: edge.maskImage.includes('conic') }
    })
    expect(receipt).toEqual({ glass: false, color: 'rgb(253, 250, 246)', mask: 'none', edge: '6px', below: true, edgeMask: true })
  })

  test(`every ring from the logo to the first category is at least 3:1 ${theme} @x`, async ({ page, browserName }) => {
    await open(page, '/meny', { width: 1440, height: 900, theme })
    // Safari's Tab skips links; there Alt+Tab reaches them.
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
    const weak: string[] = []
    const seen: string[] = []
    let reached = false
    for (let i = 0; i < 30 && !reached; i++) {
      await page.keyboard.press(tab)
      await page.waitForTimeout(250)
      const step = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement
        const css = getComputedStyle(el)
        const lum = (c: string) => {
          const [r, g, b] = (c.match(/[\d.]+/g) ?? []).map((v) => Number(v) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const shadow = css.boxShadow.match(/rgb\([^)]*\) 0px 0px 0px 4px/)?.[0]
        const ring = css.outlineStyle !== 'none' ? css.outlineColor : (shadow ?? '')
        const pill = el.matches('.chip-rail > .active, .chip-rail > [aria-pressed="true"], .chip-rail > [aria-current]')
        const dark = document.documentElement.dataset.theme === 'dark'
        // What the ring lies on: the espresso (snow in dark mode) pill of the chosen chip, else the page.
        const under = dark !== pill ? 'rgb(58, 36, 24)' : 'rgb(227, 214, 196)'
        const [a, b] = [lum(ring), lum(under)].sort((x, y) => y - x)
        return { name: `${el.tagName}.${el.className}`, ratio: ring ? (a + 0.05) / (b + 0.05) : 0, chip: el.matches('.chip-rail > *') }
      })
      seen.push(step.name)
      if (step.ratio < 3) weak.push(`${step.name} ${step.ratio.toFixed(1)}`)
      reached = step.chip
    }
    expect(reached, seen.join('\n')).toBe(true)
    expect(weak).toEqual([])
  })

  test(`a focused faulty field is red ${theme} @x`, async ({ page }) => {
    await open(page, '/meny', { width: 1440, height: 900, theme, extra: { offer: true } })
    await page.locator('.offer-submit').click()
    const input = page.locator('.offer-field input')
    await expect(input).toBeFocused()
    await expect.poll(() => input.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgb(158, 29, 38)')
  })
}

test.describe('the order summary keeps every price in one column', () => {
  const PHOTO = 'Toast Skagen'
  for (const width of [320, 390, 1440]) {
    for (const [name, dishes] of [['all', [PHOTO]], ['some', [PHOTO, 'Råbiff', 'Crème brûlée']], ['no', ['Råbiff', 'Crème brûlée', 'Hembryggd']]] as const) {
      test(`${name} photos ${width}`, async ({ page }) => {
        await open(page, '/bestall', { width, height: 844, theme: 'light' })
        for (const dish of dishes) await page.locator('.dish', { hasText: dish }).getByRole('button', { name: /Lägg till/ }).click()
        await page.locator('.order-cart').getByRole('button', { name: /Till kassan/ }).click()
        const peek = page.locator('.checkout-peek summary')
        if (await peek.isVisible().catch(() => false)) await peek.click()
        const lines = page.locator('.sum-lines:visible').first()
        await expect(lines.locator('li')).toHaveCount(dishes.length)
        const box = await lines.evaluate((ul) => [...ul.children].map((li) => {
          const edge = (sel: string) => li.querySelector(sel)!.getBoundingClientRect()
          return { right: Math.round(edge('.sum-line-price').right), row: Math.round(li.getBoundingClientRect().right), text: Math.round(edge('.sum-line-text').left) }
        }))
        for (const line of box) expect(line.right).toBe(line.row)
        expect(new Set(box.map((l) => l.text)).size, 'names in one column').toBe(1)
      })
    }
  }
})

test('phone, address and the hours of today are on the first screen of Kontakt', async ({ page }) => {
  await open(page, '/kontakt', { width: 390, height: 844, theme: 'light' })
  for (const what of [page.getByRole('link', { name: /^Ring/ }), page.getByRole('link', { name: /^Hitta hit/ }), page.locator('.contact-hours tr[aria-current]').first()]) {
    const box = await what.boundingBox()
    expect(box!.y + box!.height).toBeLessThanOrEqual(844)
  }
  await expect(page.locator('.contact-hours tr[aria-current]')).toHaveText('Lör12:00-23:00')
})

const LONG_NAME = 'Restaurang Gyllene Hjorten Lund'

for (const width of [320, 375, 390, 834, 1440]) {
  test(`the header holds a long name and the booking button, still while scrolling ${width} @x`, async ({ page }) => {
    await open(page, '/meny', { width, height: 844, theme: 'light', extra: { name: LONG_NAME } })
    const parts = () => page.evaluate(() => {
      const row = document.querySelector('.site-header-inner')!
      const seen = [...row.children].filter((el) => !el.classList.contains('site-header-off') && el.getBoundingClientRect().width > 0)
      return seen.map((el) => {
        const r = el.getBoundingClientRect()
        return { part: el.className.split(' ').find((c) => c.startsWith('site-header') || c === 'open-chip')!, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), height: Math.round(r.height) }
      })
    })
    const cta = page.locator('.site-header-cta')
    await expect(cta).toBeHidden()
    const before = await parts()
    for (let i = 1; i < before.length; i++) expect(before[i].left, `${before[i - 1].part} and ${before[i].part}`).toBeGreaterThanOrEqual(before[i - 1].right)
    const row = (await page.locator('.site-header-inner').boundingBox())!
    expect(before.at(-1)!.right).toBeLessThanOrEqual(Math.round(row.x + row.width))
    await page.evaluate(() => document.querySelector('.menu-section:last-of-type')!.scrollIntoView())
    await expect(cta).toBeVisible()
    expect(await parts()).toEqual(before)
    expect((await cta.boundingBox())!.height).toBe(width <= 480 ? 44 : 40)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    await cta.click()
    await expect(page).toHaveURL(/\/boka-bord$/)
    await expect(cta).toHaveCount(0)
  })
}

test('the flag sits in the middle of its pill on a phone', async ({ page }) => {
  await open(page, '/kontakt', { width: 390, height: 844, theme: 'light' })
  const off = await page.locator('.site-header-lang .lang-picker-button').evaluate((el) => {
    const pill = el.getBoundingClientRect()
    const flag = el.querySelector('svg, img')!.getBoundingClientRect()
    return Math.abs(pill.left + pill.width / 2 - (flag.left + flag.width / 2))
  })
  expect(off).toBeLessThanOrEqual(1)
})
