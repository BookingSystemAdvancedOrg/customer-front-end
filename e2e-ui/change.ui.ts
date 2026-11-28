import { test, expect, type Page } from '@playwright/test'
import { VIEWPORTS, axeIssues, assertNoIssues, fullAudit, record, setTheme, STABLE_CSS, type Issue } from './lib/ui-audit'
import { MANAGE_PATH, uiApi } from './lib/ui-api'

/**
 * Ändra bokning on the guest's own booking page (site-kit ManageBooking):
 * the picker, the held pick with before and after and the new fees, the card
 * step for a party that needs a card, and the changed booking. Short phone,
 * phone, tablet and desktop, light and dark; the layout audit and axe run on
 * every step. Backend: site-kit's guestChangeFake (card from 5 people).
 */
const SIZES = VIEWPORTS.filter((v) => ['320', '390', '820p', '1440'].includes(v.name))
const CROSS = ['390', '820p', '1440']
/** The browser's fixed clock, also the fake backend's (hold expiry). */
const NOW = Date.parse('2026-11-14T10:00:00+01:00')

async function audit(page: Page, phone: boolean): Promise<Issue[]> {
  await page.waitForTimeout(400)
  await page.addStyleTag({ content: STABLE_CSS })
  return [...(await fullAudit(page, { phone, helpSelector: '.help-launcher' })), ...(await axeIssues(page))]
}

for (const vp of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    const tag = CROSS.includes(vp.name) ? ' @x' : ''
    const phone = vp.kind === 'phone'

    test(`bokning: Ändra bokning with the card step ${vp.name} ${theme}${tag}`, async ({ page }, info) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setTheme(page, theme)
      await page.clock.setFixedTime(new Date(NOW))
      await uiApi(page, { now: () => NOW })
      await page.goto(MANAGE_PATH)
      await expect(page.getByRole('heading', { name: 'Din bokning' })).toBeVisible()
      await page.waitForLoadState('networkidle').catch(() => {})
      const issues: Issue[] = []
      const step = async (name: string) => {
        const found = await audit(page, phone)
        issues.push(...found.map((i) => ({ ...i, message: `[${name}] ${i.message}` })))
        await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true })
      }
      await step('1-booking')

      await page.getByRole('button', { name: 'Ändra bokning' }).click()
      await expect(page.getByRole('heading', { name: 'Ändra bokning' })).toBeVisible()
      await expect(page.getByText('Det här är din bokning nu.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Välj den nya tiden' })).toBeDisabled()
      await step('2-picker')

      // 2 -> 5 people (needs a card), 20:00, table 3
      for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'En person till' }).click()
      await page.getByRole('group', { name: 'Välj tid' }).getByRole('button', { name: '20:00' }).click()
      await page.getByRole('button', { name: 'Bord 3 · 6 platser' }).click()
      await page.getByRole('button', { name: 'Välj den nya tiden' }).click()
      await expect(page.getByRole('timer')).toBeVisible()
      await expect(page.getByText('Kortgaranti krävs')).toBeVisible()
      await expect(page.getByText(/20:00-22:00 · 5 personer · bord 3/)).toBeVisible()
      await step('3-review')

      await page.getByRole('button', { name: 'Fortsätt till kortgaranti' }).click()
      await expect(page.getByRole('heading', { name: 'Kortgaranti' })).toBeVisible()
      await expect(page.getByTestId('fake-stripe')).toBeVisible()
      await step('4-card')

      await page.getByRole('button', { name: 'Spara kortet och ändra' }).click()
      await expect(page.getByText('Bokningen är ändrad. En bekräftelse är på väg till dig.')).toBeVisible()
      await expect(page.getByText('5 personer', { exact: true })).toBeVisible()
      await step('5-changed')

      record(info, 'customer', 'flow:bokning-andra', vp.name, theme, issues)
      assertNoIssues(issues)
    })

    test(`bokning: Behåll bokningen lets the pick go ${vp.name} ${theme}${tag}`, async ({ page }, info) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setTheme(page, theme)
      await page.clock.setFixedTime(new Date(NOW))
      await uiApi(page, { now: () => NOW })
      await page.goto(MANAGE_PATH)
      await page.getByRole('button', { name: 'Ändra bokning' }).click()
      await page.getByRole('button', { name: 'En person till' }).click()
      await page.getByRole('group', { name: 'Välj tid' }).getByRole('button', { name: '19:30' }).click()
      await page.getByRole('button', { name: 'Bord 2 · 4 platser' }).click()
      const released = page.waitForRequest((r) => r.method() === 'DELETE' && /\/change\/\d+$/.test(r.url()))
      await page.getByRole('button', { name: 'Välj den nya tiden' }).click()
      await expect(page.getByRole('button', { name: 'Bekräfta ändringen' })).toBeVisible()
      await page.getByRole('button', { name: 'Behåll bokningen som den är' }).click()
      await released
      await expect(page.getByRole('heading', { name: 'Din bokning' })).toBeVisible()
      await expect(page.getByText('18:00-20:00')).toBeVisible()
      const issues = await audit(page, phone)
      record(info, 'customer', 'flow:bokning-behall', vp.name, theme, issues)
      assertNoIssues(issues)
    })

    test(`bokning: 3-D Secure failed on return lets the pick go ${vp.name} ${theme}${tag}`, async ({ page }, info) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setTheme(page, theme)
      await page.clock.setFixedTime(new Date(NOW))
      await uiApi(page, { now: () => NOW, openHold: { startTime: '20:00', tableIds: ['T3'], partySize: 5, cardStepOpened: true } })
      const released = page.waitForRequest((r) => r.method() === 'DELETE' && /\/change\/\d+$/.test(r.url()))
      await page.goto(MANAGE_PATH.replace('#', '?setup_intent=seti_1&redirect_status=failed#'))
      await released
      await expect(page.getByText('Kortet kunde inte verifieras av banken. Försök igen eller använd ett annat kort. Din bokning är kvar som förut.')).toBeVisible()
      await expect(page.getByText('2 personer', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Ändra bokning' })).toBeVisible()
      expect(new URL(page.url()).search).toBe('')
      const issues = await audit(page, phone)
      await page.screenshot({ path: info.outputPath('3ds-failed.png'), fullPage: true })
      record(info, 'customer', 'flow:bokning-3ds-nekad', vp.name, theme, issues)
      assertNoIssues(issues)
    })
  }
}
