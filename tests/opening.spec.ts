import { expect, test } from '@playwright/test'
import { SHOTS } from './helpers'

test.use({ storageState: { cookies: [], origins: [] } })
const intro = '#intro.play'

test('the opening plays once, goes by itself, and shows no more on a reload', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.setTimeout.bind(window)
    // The timer that ends it waits until we say so.
    ;(window as any).setTimeout = (f: () => void, ms: number) => (ms === 3900 ? ((window as any).endOpening = f) : real(f, ms))
  })
  await page.goto('/')
  await expect(page.locator(intro)).toHaveCount(1)
  for (const [name, at] of [['1-lamp', 800], ['2-opens', 1500], ['3-writes', 2500], ['4-note', 3100], ['5-dive', 3700]] as const) {
    await page.evaluate((t) => document.getElementById('intro')!.getAnimations({ subtree: true }).forEach((a) => { a.pause(); a.currentTime = t }), at)
    await page.screenshot({ path: `${SHOTS}/opening-${name}.png` })
  }
  await page.evaluate(() => (window as any).endOpening())
  await expect(page.locator('#intro')).toHaveCount(0, { timeout: 8000 })
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await expect(page.locator('#intro')).toHaveCount(0)
})

test('it never holds anyone up: a click works at once and ends it, and Settings switches it off', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator(intro)).toHaveCount(1)
  await page.getByRole('button', { name: 'Settings and backup' }).click() // straight through it
  await expect(page.getByRole('heading', { name: 'Settings and backup' })).toBeVisible()
  await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 })
  await page.getByLabel('Play the opening').uncheck()
  await page.screenshot({ path: `${SHOTS}/settings-opening.png` })
  const next = await context.newPage()
  await page.close()
  await next.goto('/')
  await expect(next.getByText('Your shelf is empty')).toBeVisible()
  await expect(next.locator('#intro')).toHaveCount(0)
})

test('someone who asked for less movement never sees it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await expect(page.locator('#intro')).toHaveCount(0)
})
