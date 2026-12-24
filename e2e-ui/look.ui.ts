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
}
