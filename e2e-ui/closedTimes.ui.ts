import { test, expect } from '@playwright/test'
import { VIEWPORTS, setTheme } from './lib/ui-audit'
import { uiApi } from './lib/ui-api'

/**
 * Closed periods on the booking page (owner 2026-12-13): the times a closed
 * period takes (the period and the booking length before it) stay in the
 * list, grey, disabled and skipped by Tab; every other time is clickable.
 * Closed days in a date range are grey and cannot be chosen.
 * Phone, tablet and desktop, light and dark.
 */
const SIZES = VIEWPORTS.filter((v) => ['390', '820p', '1440'].includes(v.name))
const TODAY = '2026-11-16' // a Monday (Europe/Stockholm)
const CLOSED = ['17:30', '18:00', '18:30', '19:00', '19:30'] // closed 19:30-21:30 with 2 h bookings, as the API lists it
const SHUT = ['2026-11-18', '2026-11-19', '2026-11-20']

for (const vp of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`booking: closed times grey and skipped, closed days not choosable ${vp.name} ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await setTheme(page, theme)
      await page.clock.setFixedTime(new Date(`${TODAY}T10:00:00+01:00`))
      await uiApi(page, {}, {
        specialDays: [
          { date: TODAY, kind: 'hours', intervals: [{ opensAt: '11:00', closesAt: '19:30' }, { opensAt: '21:30', closesAt: '22:00' }], closedIntervals: [{ opensAt: '19:30', closesAt: '21:30' }] },
          ...SHUT.map((date) => ({ date, kind: 'closed', note: 'Semester' })),
        ],
        closedTimes: { [TODAY]: CLOSED },
      })
      await page.goto('/boka-bord')
      const times = page.getByRole('group', { name: 'Välj tid' }).first()
      await expect(times.getByRole('button', { name: '17:00' })).toBeVisible()

      for (const t of CLOSED) {
        const pill = times.getByRole('button', { name: `${t}, fullbokat` })
        await expect(pill).toBeVisible()
        await expect(pill).toBeDisabled()
        await expect(pill).toHaveAttribute('aria-disabled', 'true')
      }
      // grey, not red: no red in the background or the outline
      const look = await times.getByRole('button', { name: '18:00, fullbokat' }).evaluate((el) => {
        const cs = getComputedStyle(el)
        return { bg: cs.backgroundImage + cs.backgroundColor, shadow: cs.boxShadow, opacity: Number(cs.opacity) }
      })
      expect(look.bg + look.shadow).not.toMatch(/229, 72, 77/)
      expect(look.opacity).toBeLessThan(1)

      // Tab goes from 17:00 straight to 20:00
      await times.getByRole('button', { name: '17:00' }).focus()
      await page.keyboard.press('Tab')
      await expect(times.getByRole('button', { name: '20:00' })).toBeFocused()
      await times.getByRole('button', { name: '20:30' }).click()
      await expect(times.getByRole('button', { name: '20:30' })).toHaveAttribute('aria-pressed', 'true')

      const days = page.getByRole('group', { name: 'Välj datum' }).getByRole('button')
      for (const i of [2, 3, 4]) {
        await expect(days.nth(i)).toBeDisabled()
        await expect(days.nth(i)).toHaveAttribute('aria-disabled', 'true')
        await expect(days.nth(i)).toContainText('Stängt')
      }
      await expect(days.nth(1)).toBeEnabled()
      await expect(days.nth(5)).toBeEnabled()

      await times.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`closed-times-${vp.name}-${theme}.png`), fullPage: false })
      if (process.env.CLOSED_SHOTS) {
        await page.screenshot({ path: `${process.env.CLOSED_SHOTS}/closed-times-${vp.name}-${theme}.png` })
      }
    })
  }
}
