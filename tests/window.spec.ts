import { expect, test, type Page } from '@playwright/test'
import { editor, open, pageCount, SHOTS } from './helpers'

const card = (p: Page) => p.locator('.contents')
const inside = (p: Page, selector: string) =>
  p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length).every((e) => {
    const b = e.getBoundingClientRect()
    return b.left >= 0 && b.right <= document.documentElement.clientWidth
  }), selector)

test('half a screen: the list steps aside, the bar fits and the writing shows in full', async ({ page }) => {
  await open(page, 'sample')
  await expect(card(page)).toBeVisible()
  for (const width of [960, 768, 683]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(card(page)).toHaveCount(0)
    await expect.poll(() => inside(page, '.toolbar button, .toolbar select, .flow, .status')).toBe(true)
    // The bar stays two rows high
    expect(await page.locator('.toolbar').evaluate((e) => e.clientHeight)).toBeLessThan(92)
    await page.screenshot({ path: `${SHOTS}/half-${width}.png` })
  }
  // Moving the paper sideways leaves the bar where it is
  await page.evaluate(() => scrollTo(0, 0))
  expect(await inside(page, '.toolbar button')).toBe(true)
  await page.evaluate(() => scrollTo(999, 0))
  expect(await inside(page, '.toolbar button')).toBe(true)

  // The list still opens by hand, and what left the second row is in the menus
  await page.getByRole('button', { name: 'Contents', exact: true }).click()
  await expect(card(page)).toBeVisible()
  await page.getByRole('button', { name: 'Contents', exact: true }).click()
  await page.getByRole('button', { name: 'Format', exact: true }).click()
  await expect(page.locator('.menu').getByText('Font and size')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(card(page)).toBeVisible() // back, because it was open before
  await page.getByRole('button', { name: 'Contents', exact: true }).click()
  await page.setViewportSize({ width: 800, height: 700 })
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.locator('.tray .pick').first()).toBeVisible()
  await expect(card(page)).toHaveCount(0) // closed by hand stays closed
})

test('half a screen: a note can be dragged and lands under the mouse', async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 683, height: 700 })
  await expect(card(page)).toHaveCount(0)
  const note = page.locator('.note').first()
  const before = (await note.boundingBox())!
  await page.mouse.move(before.x + 90, before.y + 12)
  await page.mouse.down()
  await page.mouse.move(before.x + 30, before.y + 82, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await note.boundingBox())!.x - before.x)).toBeLessThan(-50)
  await expect(editor(page)).toBeVisible()
  expect(await pageCount(page)).toBe(1)
})

test('the safe copy message is a sticky note with its buttons in one row', async ({ page }) => {
  await page.goto('/')
  const message = page.locator('.setup')
  await expect(message.locator('.note-paper')).toBeVisible()
  const tops = await message.getByRole('button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top))
  expect(tops).toHaveLength(3)
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(10)
  await page.screenshot({ path: `${SHOTS}/safe-copy.png` })
  await message.getByRole('button', { name: 'Not now' }).click()
  await expect(message).toHaveCount(0)
})

test('with animations turned off in Windows, notes and notebooks stay still', async ({ page }) => {
  await open(page)
  const motion = () => page.locator('.note').first().evaluate((e) => getComputedStyle(e).transitionDuration)
  expect(await motion()).toBe('0.32s, 0.5s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await motion()).toBe('0s')
  await page.getByRole('button', { name: 'Shelf' }).click()
  await page.locator('.book').first().hover()
  expect(await page.locator('.book').first().evaluate((e) => getComputedStyle(e).translate)).toBe('none')
})
