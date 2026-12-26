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
  // The permission ran out: Ctrl+S renews it without a question, and the notes arrive
  await expect(toast).toContainText('Saved in this browser and in Google Drive')
  expect(g.text()).toContain('Next hour')
  expect(await page.evaluate(() => (window as any).lastSignIn.prompt)).toBe('none')
})

test('Google Drive: Keep both puts two laptops together, here and in Drive', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await page.keyboard.press('Escape')
  // The other laptop changed one lecture, added one, and used a picture
  const theirs = JSON.parse(g.text())
  theirs.stamp = 'other-laptop'
  const shot = 'abcdabcd-0000-4000-8000-000000000000'
  theirs.contents.find((c: any) => c.id === 's1').text = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Written on the other laptop' }] }, { type: 'image', attrs: { img: shot, ratio: 1, w: 200 } }] }
  theirs.sections.push({ id: 'theirs', notebook: 'n1', title: 'Diodes', order: 2, created: 9 })
  theirs.contents.push({ ...theirs.contents[0], id: 'theirs', notes: [], text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One way only' }] }] } })
  const main = g.role('main')[0]
  main.data = Buffer.from(JSON.stringify(theirs))
  main.appProperties.stamp = 'other-laptop'
  g.files.push({ id: 'pic', name: 'Picture', trashed: false, appProperties: { role: 'picture', picture: shot }, data: await page.screenshot(), type: 'image/png' })

  await editor(page).locator('p').last().click()
  await page.keyboard.type('Written here ')
  await expect(page.getByRole('heading', { name: 'Your Google Drive already has notes' })).toBeVisible({ timeout: 15_000 })
  await page.screenshot({ path: `${SHOTS}/keep-both.png` })
  await button(page, 'Keep both').click()
  await expect(page.locator('.toast')).toContainText('Added 2 lectures. "Capacitors (from Google Drive)" is beside your own')
  await button(page, 'Open Circuits').click()
  await expect(page.locator('.contents .title')).toHaveText(['Capacitors', 'Inductors', 'Capacitors (from Google Drive)', 'Diodes'])
  await button(page, 'Capacitors (from Google Drive)').click()
  await expect(editor(page)).toContainText('Written on the other laptop')
  await expect.poll(() => page.locator('.photo img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await button(page, 'Capacitors').click()
  await expect(editor(page)).toContainText('Written here')
  // Both are in Drive now, and their version is also set aside as it was
  await expect.poll(g.text).toContain('Written here')
  expect(g.text()).toContain('Written on the other laptop')
  expect(g.role('aside')[0].data.toString()).toBe(JSON.stringify(theirs))
  expect(g.bad).toEqual([])
})

test('Google Drive: the hourly permission renews itself with ordinary clicks, and never nags', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await page.keyboard.press('Escape')
  const signIns = () => page.evaluate(() => (window as any).signIns ?? 0)
  const lasts = (minutes: number) => page.evaluate((m) => localStorage.setItem('paper-notes:google', JSON.stringify({ value: 'token-1', until: Date.now() + m * 60_000 })), minutes)
  expect(await signIns()).toBe(1)
  await button(page, 'Inductors').click() // plenty of time left
  await expect(editor(page)).toContainText('inductor')
  expect(await signIns()).toBe(1)
  // Nearly over: writing is left alone, changing lectures renews it
  await lasts(10)
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Hello ')
  await page.waitForTimeout(300)
  expect(await signIns()).toBe(1)
  await button(page, 'Capacitors').click()
  await expect.poll(signIns).toBe(2)
  expect(await page.evaluate(() => (window as any).lastSignIn)).toMatchObject({ prompt: 'none', login_hint: 'student@example.com' })
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('paper-notes:google')!).until - Date.now())).toBeGreaterThan(50 * 60_000)
  // The next day: over since long, and opening a notebook is enough
  await lasts(-600)
  await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).waitFor()
  await page.goto('/#/')
  await page.reload()
  await expect(page.getByText("waiting for Google's permission")).toBeVisible()
  await button(page, 'Open Circuits').click()
  await expect(page.locator('.status')).toContainText('Saved to Google Drive', { timeout: 10_000 })
  expect(await signIns()).toBe(1) // counted from the reload
  // When Google wants to ask something, it is tried once and then left to the user
  g.answer = 'no'
  await lasts(-1)
  await button(page, 'Inductors').click()
  await expect.poll(signIns).toBe(2)
  await button(page, 'Capacitors').click()
  await page.waitForTimeout(300)
  expect(await signIns()).toBe(2)
  await editor(page).locator('p').first().click()
  await page.keyboard.type('More ')
  await expect(page.getByText('Google Drive copy is paused')).toBeVisible({ timeout: 12_000 })
  g.answer = 'ok'
  await button(page, 'Google Drive copy is paused. Continue').click()
  await expect.poll(g.text).toContain('More')
})
