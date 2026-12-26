import { expect, test } from '@playwright/test'
import { editor, open, ready, saved } from './helpers'

test.use({ serviceWorkers: 'allow' })

test('after one visit, the site opens, writes and saves without internet', async ({ page, context }) => {
  await open(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.reload()
  await ready(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.type('Written offline ')
  await saved(page)
  // The formula editor is a separate file that is only fetched when needed
  await page.keyboard.press('Alt+m')
  await expect(page.locator('math-field')).toBeVisible()
  await page.reload()
  await ready(page)
  await expect(editor(page)).toContainText('Written offline')
  expect(await page.evaluate(() => document.fonts.check('20px "Patrick Hand"'))).toBe(true)
  expect(errors).toEqual([])
})

test('online, a newer version is used at once', async ({ page, context }) => {
  await open(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.route((u) => u.pathname === '/', async (r) => {
    const now = await r.fetch()
    await r.fulfill({ response: now, body: (await now.text()).replace('<html lang="en">', '<html lang="en" data-newer>') })
  })
  await page.reload()
  await ready(page)
  await expect(page.locator('html')).toHaveAttribute('data-newer', '')
})
