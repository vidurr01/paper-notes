import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { fakeGoogle } from './google'
import { editor, open, ready, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })

test('Google Drive: saves by itself, keeps pictures and brings everything to another browser', async ({ page, browser }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(page.locator('.photo img')).toBeVisible()
  await button(page, 'Settings').click()
  await page.screenshot({ path: `${SHOTS}/settings-drive.png` })
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('student@example.com')).toBeVisible()
  await expect(page.getByText('Last copy:')).toBeVisible()
  expect(g.role('main')).toHaveLength(1)
  expect(g.role('picture')).toHaveLength(1)
  await button(page, 'Close').click()
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Precious words ')
  await expect.poll(g.text, { timeout: 15_000 }).toContain('Precious words')
  expect(g.role('main')).toHaveLength(1) // updated, not added again
  expect(g.role('picture')).toHaveLength(1)
  expect(g.role('older')).toHaveLength(1)

  const other = await (await browser.newContext()).newPage()
  await g.attach(other)
  await other.goto('/')
  await button(other, 'Save to Google Drive').click()
  await expect(other.getByRole('heading', { name: 'Your Google Drive already has notes' })).toBeVisible()
  expect(g.text()).toContain('Precious words') // an empty browser never overwrites it
  await button(other, 'Use the notes from Google Drive').click()
  await button(other, 'Open Circuits').click()
  await button(other, 'Capacitors').click()
  await ready(other)
  await expect(editor(other)).toContainText('Precious words')
  await expect.poll(() => other.locator('.photo img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  expect(g.bad).toEqual([])
  await other.context().close()
})

test('Google Drive: pauses when permission runs out, survives no internet, never overwrites another device', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  g.answer = 'popup_closed'
  await page.goto('/')
  await button(page, 'Save to Google Drive').click()
  await expect(page.locator('.setup')).toBeVisible() // closing Google's window changes nothing
  g.answer = 'popup_failed_to_open'
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Allow pop-ups')).toBeVisible()
  Object.assign(g, { answer: 'ok', scope: '' })
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('tick the box')).toBeVisible()

  g.scope = 'https://www.googleapis.com/auth/drive.file'
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()

  g.valid = 'token-2' // an hour later
  await editor(page).locator('p').first().click()
  await page.keyboard.type('After an hour ')
  await expect(page.getByText('Google Drive copy is paused')).toBeVisible({ timeout: 12_000 })
  await button(page, 'Google Drive copy is paused. Continue').click()
  await expect.poll(g.text).toContain('After an hour')
  expect(await page.evaluate(() => (window as any).lastSignIn.login_hint)).toBe('student@example.com')

  g.offline = true
  await page.keyboard.type('On the train ')
  await expect(page.getByText("Google Drive copy isn't working")).toBeVisible({ timeout: 12_000 })
  await expect(page.locator('.status')).toContainText('Saved') // the browser's own copy still works
  g.offline = false

  const theirs = { ...library(false), stamp: 'other-device' }
  theirs.notebooks[0].name = 'From the other device'
  const main = g.role('main')[0]
  main.data = Buffer.from(JSON.stringify(theirs))
  main.appProperties.stamp = 'other-device'
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your Google Drive already has notes' })).toBeVisible({ timeout: 9000 })
  expect(g.text()).toContain('From the other device')
  await button(page, "Keep this browser's notes").click()
  await expect.poll(g.text).toContain('On the train')
  expect(g.role('aside')[0].data.toString()).toContain('From the other device')
  expect(g.bad).toEqual([])
})

test('Google Drive: Ctrl+S copies at once and says honestly what happened', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()
  const write = async (words: string) => {
    await editor(page).locator('p').first().click()
    await page.keyboard.type(words)
    await page.keyboard.press('Control+s')
  }
  const toast = page.locator('.toast')
  await write('Right now ')
  await expect(toast).toContainText('Saved in this browser and in Google Drive')
  expect(g.text()).toContain('Right now') // well before the usual wait
  g.offline = true
  await write('While away ')
  await expect(toast).toContainText("Google Drive can't be reached")
  expect(g.text()).not.toContain('While away')
  g.offline = false
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(g.text).toContain('While away') // sent as soon as the internet is back
  g.valid = 'token-2'
  await write('Next hour ')
  await expect(toast).toContainText('The copy in Google Drive is paused')
  await button(page, 'Continue').last().click()
  await expect.poll(g.text).toContain('Next hour')
})
