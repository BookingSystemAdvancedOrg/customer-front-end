import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteContext } from '../../shared/SiteContext'
import { Menu } from './Menu'
import { formatPrice } from './menuApi'
import { useMenuList } from './useMenuList'

const getMenu = vi.fn()
vi.mock('../../shared/api', async (orig) => ({
  ...(await orig<typeof import('../../shared/api')>()),
  isApiConfigured: () => true,
}))
vi.mock('./menuApi', async (orig) => ({
  ...(await orig<typeof import('./menuApi')>()),
  getPublicMenuWithCategories: (...a: unknown[]) => getMenu(...a),
}))

const dish = { menuItemId: 'd1', name: 'Pasta', description: '', price: 120, category: 'mains', active: true, allergens: [] }
const site = (ui: React.ReactNode) => (
  <SiteContext.Provider value={{ config: { tenant: { features: {} } }, location: { locationId: 'l1' }, setLocationId: () => {} } as never}>{ui}</SiteContext.Provider>
)

describe('Menu', () => {
  beforeEach(() => getMenu.mockReset())

  it('shows the error with a retry that fetches again in place', async () => {
    getMenu
      .mockRejectedValueOnce(new Error('Menyn kunde inte hämtas. Kontrollera anslutningen och försök igen.'))
      .mockResolvedValueOnce({ items: [dish], categories: [{ categoryId: 'mains', name: 'Varmrätter' }] })
    render(site(<Menu />))
    expect(await screen.findByRole('alert')).toHaveTextContent('Kontrollera anslutningen')
    screen.getByRole('button', { name: 'Försök igen' }).click()
    expect(await screen.findByText('Pasta')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(getMenu).toHaveBeenCalledTimes(2)
  })

  it('has its own Meny heading unless the page above already has one', async () => {
    getMenu.mockResolvedValue({ items: [dish], categories: [{ categoryId: 'mains', name: 'Varmrätter' }] })
    const { unmount } = render(site(<Menu />))
    expect(await screen.findByRole('heading', { level: 2, name: 'Meny' })).toBeInTheDocument()
    unmount()
    render(site(<Menu hideHeading />))
    await screen.findByText('Pasta')
    expect(screen.queryByRole('heading', { level: 2, name: 'Meny' })).toBeNull()
  })
})

describe('Menu category text and hours', () => {
  beforeEach(() => getMenu.mockReset())

  it('shows them under the category heading when set', async () => {
    const lunch = [{ opensAt: '11:00', closesAt: '14:30' }]
    getMenu.mockResolvedValue({
      items: [dish, { ...dish, menuItemId: 'd2', name: 'Glass', category: 'desserts' }],
      categories: [
        { categoryId: 'mains', name: 'Lunch', description: 'Dryck ingår',
          availability: { monday: lunch, tuesday: lunch, wednesday: lunch, thursday: lunch, friday: lunch, saturday: [], sunday: [] } },
        { categoryId: 'desserts', name: 'Efterrätter', description: null, availability: null },
      ],
    })
    const { container } = render(site(<Menu />))
    const section = (await screen.findByRole('heading', { level: 3, name: 'Lunch' })).closest('section')!
    expect(within(section).getByText('Dryck ingår')).toBeInTheDocument()
    expect(within(section).getByText('Mån-Fre 11:00-14:30')).toBeInTheDocument()
    expect(container.querySelectorAll('.menu-section-note, .menu-section-hours')).toHaveLength(2)
  })
})

describe('Menu price', () => {
  beforeEach(() => getMenu.mockReset())

  it('says "från" in the row and the sheet when a choice can change the price', async () => {
    const user = userEvent.setup()
    getMenu.mockResolvedValue({
      items: [{ ...dish, options: [{ name: 'Storlek', required: true, maxChoices: 1, choices: [{ name: 'Stor', price: 30 }] }] }],
      categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
    })
    render(site(<Menu />))
    expect(await screen.findByText('från 120 kr')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pasta' }))
    expect(within(screen.getByRole('dialog', { name: 'Pasta' })).getByText('från 120 kr')).toBeInTheDocument()
  })
})

describe('Menu outside serving hours', () => {
  beforeEach(() => getMenu.mockReset())

  const days = (open: boolean[], opensAt: string, closesAt: string) => Object.fromEntries(
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
      .map((day, i) => [day, open[i] ? [{ opensAt, closesAt }] : []]),
  )
  const weekdays = [true, true, true, true, true, false, false]

  it('keeps a category with its text and hours when none of its dishes is served now', async () => {
    const lunch = days(weekdays, '11:00', '14:30')
    getMenu.mockResolvedValue({
      items: [
        { ...dish, availability: lunch, availableNow: false },
        { ...dish, menuItemId: 'd2', name: 'Soppa', availability: days(weekdays, '11:00', '13:00'), availableNow: false },
      ],
      categories: [{ categoryId: 'mains', name: 'Lunch', description: 'Dryck ingår', availability: lunch }],
    })
    render(site(<Menu />))
    const section = (await screen.findByRole('heading', { level: 3, name: 'Lunch' })).closest('section')!
    expect(getMenu).toHaveBeenCalledWith('l1', { includeUnavailable: true })
    expect(within(section).getByText('Dryck ingår')).toBeInTheDocument()
    // Samma tider som kategorin upprepas inte på rätten; avvikande tider visas.
    expect(within(section).getAllByText('Mån-Fre 11:00-14:30')).toHaveLength(1)
    const soup = within(section).getByRole('button', { name: 'Soppa' }).closest('li')!
    expect(within(soup).getByText('Mån-Fre 11:00-13:00')).toBeInTheDocument()
    const pasta = within(section).getByRole('button', { name: 'Pasta' }).closest('li')!
    expect(pasta.querySelector('.menu-section-hours')).toBeNull()
  })

  it("shows a dish's own hours when its category has none", async () => {
    getMenu.mockResolvedValue({
      items: [{ ...dish, availability: days([false, false, false, false, false, true, true], '12:00', '16:00'), availableNow: false }],
      categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
    })
    render(site(<Menu />))
    const row = (await screen.findByRole('button', { name: 'Pasta' })).closest('li')!
    expect(within(row).getByText('Lör-Sön 12:00-16:00')).toBeInTheDocument()
  })
})

describe('Menu offers no ordering', () => {
  beforeEach(() => getMenu.mockReset())

  it('shows a dish outside its times with its hours, with nothing to order it with', async () => {
    const user = userEvent.setup()
    const weekend = [{ opensAt: '12:00', closesAt: '16:00' }]
    getMenu.mockResolvedValue({
      items: [{ ...dish, availability: { monday: [], tuesday: [], wednesday: [], thursday: [], friday: [], saturday: weekend, sunday: weekend },
        availableNow: false, options: [{ name: 'Storlek', required: true, maxChoices: 1, choices: [{ name: 'Stor', price: 20 }] }] }],
      categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
    })
    const { container } = render(site(<Menu />))
    await user.click(await screen.findByRole('button', { name: 'Pasta' }))
    const sheet = screen.getByRole('dialog', { name: 'Pasta' })
    expect(within(sheet).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Stäng'])
    expect(within(sheet).queryByRole('spinbutton')).toBeNull()
    expect(screen.queryByRole('button', { name: /Lägg till|Beställ/ })).toBeNull()
    expect(container.querySelector('a[href*="bestall"]')).toBeNull()
  })
})

describe('useMenuList', () => {
  beforeEach(() => getMenu.mockReset())

  it('asks for dishes outside their times only when opted in', async () => {
    getMenu.mockResolvedValue({ items: [{ ...dish, availableNow: false }], categories: [{ categoryId: 'mains', name: 'Varmrätter' }] })
    const wrapper = ({ children }: { children: React.ReactNode }) => site(children)
    const plain = renderHook(() => useMenuList(), { wrapper })
    await waitFor(() => expect(plain.result.current.loading).toBe(false))
    expect(getMenu).toHaveBeenLastCalledWith('l1', { includeUnavailable: false })
    const all = renderHook(() => useMenuList({ includeUnavailable: true }), { wrapper })
    await waitFor(() => expect(all.result.current.items).toHaveLength(1))
    expect(getMenu).toHaveBeenLastCalledWith('l1', { includeUnavailable: true })
  })
})

describe('Menu dish sheet', () => {
  beforeEach(() => getMenu.mockReset())

  it('a row opens the dish in a sheet and Escape closes it', async () => {
    const user = userEvent.setup()
    getMenu.mockResolvedValue({
      items: [{ ...dish, description: 'Färsk pasta med tomat', allergens: ['gluten'] }],
      categories: [{ categoryId: 'mains', name: 'Varmrätter' }],
    })
    render(site(<Menu />))
    const open = await screen.findByRole('button', { name: 'Pasta' })
    await user.click(open)
    const sheet = screen.getByRole('dialog', { name: 'Pasta' })
    expect(within(sheet).getByText('Färsk pasta med tomat')).toBeInTheDocument()
    expect(within(sheet).getByText('Innehåller: Gluten')).toBeInTheDocument()
    expect(within(sheet).getByText(formatPrice(120))).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(open).toHaveFocus()
    // Rutan spelar sin utgång (inert) och tas sedan bort.
    expect(document.querySelector('.dish-sheet-root')).toHaveAttribute('inert')
    fireEvent.animationEnd(screen.getByRole('dialog', { hidden: true }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
  })

  it('opening the same dish again after its exit has finished is a normal open', async () => {
    const user = userEvent.setup()
    getMenu.mockResolvedValue({ items: [dish], categories: [{ categoryId: 'mains', name: 'Varmrätter' }] })
    render(site(<Menu />))
    const open = await screen.findByRole('button', { name: 'Pasta' })
    await user.click(open)
    await user.keyboard('{Escape}')
    fireEvent.animationEnd(screen.getByRole('dialog', { hidden: true }))
    expect(document.querySelector('.dish-sheet-root')).toBeNull()
    await user.click(open)
    const root = document.querySelector('.dish-sheet-root')!
    expect(root).not.toHaveClass('opening-hours-modal-root--resumed')
    expect(root).not.toHaveAttribute('inert')
    expect(screen.getByRole('button', { name: 'Stäng' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(open).toHaveFocus()
    expect(document.querySelector('.dish-sheet-root')).toHaveClass('opening-hours-modal-root--closing')
  })
})

describe('Menu: ordering from the start page', () => {
  const ordering = (ui: React.ReactNode) => (
    <MemoryRouter>
      <SiteContext.Provider value={{ config: { tenant: { features: { ordering: true } } }, location: { locationId: 'l1', ordering: { pickup: true } }, setLocationId: () => {} } as never}>{ui}</SiteContext.Provider>
    </MemoryRouter>
  )

  it.each([
    ['links to the dish on Beställ', {}, true],
    ['has no link for alcohol', { alcohol: true }, false],
    ['has no link outside serving hours', { availableNow: false }, false],
  ])('%s', async (_case, extra, linked) => {
    getMenu.mockResolvedValue({ items: [{ ...dish, ...extra }], categories: [{ categoryId: 'mains', name: 'Varmrätter' }] })
    render(ordering(<Menu />))
    await userEvent.click(await screen.findByRole('button', { name: 'Pasta' }))
    const link = within(screen.getByRole('dialog')).queryByRole('link', { name: 'Beställ' })
    if (linked) expect(link).toHaveAttribute('href', '/bestall?ratt=d1')
    else expect(link).toBeNull()
  })
})
