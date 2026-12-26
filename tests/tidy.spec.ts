import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { editor, open, ready, restore, saved, SHOTS } from './helpers'
import { fakeGoogle } from './google'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const DAY = 86_400_000
const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`
const picture = (img: string) => ({ type: 'image', attrs: { img, ratio: 1, w: 200 } })
/** Another file of notes that shows this picture. */
const copyWith = (img: string) => JSON.stringify({ ...library(false), contents: [{ ...library(false).contents[0], text: { type: 'doc', content: [picture(img)] } }] })
const stored = (p: Page) =>
  p.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('paper-notes'); q.onsuccess = () => r(q.result) })
    const keys = (s: string) => new Promise<any[]>((r) => { const q = d.transaction(s).objectStore(s).getAllKeys(); q.onsuccess = () => r(q.result) })
    const out = { notebooks: await keys('notebooks'), sections: await keys('sections'), contents: await keys('contents') }
    d.close()
    return out
  })

test('the bin lets go of things after 30 days, and only of those', async ({ page }) => {
  const now = Date.now()
  const data = library(false) as any
  data.notebooks.push({ id: 'n3', name: 'Old course', cover: 2, order: 2, created: 1, deleted: now - 31 * DAY }, { id: 'n4', name: 'Recent course', cover: 3, order: 3, created: 1, deleted: now - 20 * DAY })
  data.sections.push(
    { id: 'old', notebook: 'n1', title: 'Old lecture', order: 2, created: 1, deleted: now - 30 * DAY - 1000 },
    { id: 'edge', notebook: 'n1', title: 'Edge lecture', order: 3, created: 1, deleted: now - 29.5 * DAY },
    { id: 'with3', notebook: 'n3', title: 'Goes along', order: 0, created: 1 }, { id: 'with4', notebook: 'n4', title: 'Stays along', order: 0, created: 1 },
  )
  for (const s of ['old', 'edge', 'with3', 'with4']) data.contents.push({ ...data.contents[1], id: s })
  await page.goto('/')
  await restore(page, data)
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  await page.reload()
  await expect.poll(() => stored(page)).toEqual({ notebooks: ['n1', 'n2', 'n4'], sections: ['edge', 's1', 's2', 's3', 'with4'], contents: ['edge', 's1', 's2', 's3', 'with4'] })
  await button(page, 'Bin').click()
  const rows = page.locator('ul.bin li')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Recent course' })).toContainText('10 days left')
  await expect(rows.filter({ hasText: 'Edge lecture' })).toContainText('Last day')
  await expect(page.getByText('deleted forever after 30 days')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/bin.png` })
  await button(page, 'Restore Edge lecture').click()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  expect((await stored(page)).sections).toContain('edge') // brought back in time, so it stays
})

test('Google Drive: only pictures that nothing mentions any more are removed', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  const old = new Date(Date.now() - 20 * DAY).toISOString()
  const put = (role: string, name: string, data: string, more: object = {}, createdTime = old) =>
    g.files.push({ id: `x${g.files.length}`, name, trashed: false, createdTime, appProperties: { role, ...more }, data: Buffer.from(data), type: 'image/png' })
  put('picture', 'nowhere', 'png', { picture: id(1) })
  put('picture', 'in an older copy', 'png', { picture: id(2) })
  put('picture', 'set aside', 'png', { picture: id(3) })
  put('picture', 'just sent by another device', 'png', { picture: id(4) }, new Date().toISOString())
  put('picture', 'in the bin', 'png', { picture: id(5) })
  put('older', 'Older copy.json', copyWith(id(2)), { day: '2020-01-01' })
  put('aside', 'Set aside.json', copyWith(id(3)))
  const broken = { id: 'broken', name: 'Older copy.json', trashed: false, createdTime: old, appProperties: { role: 'older', day: '2020-01-02' }, data: Buffer.from('{"app":"pap'), type: 'application/json' }
  g.files.push(broken)
  const left = () => g.role('picture').map((f) => f.name).sort()

  const data = library(false) as any
  data.sections.push({ id: 'binned', notebook: 'n1', title: 'Binned', order: 2, created: 1, deleted: Date.now() - DAY })
  data.contents.push({ ...data.contents[1], id: 'binned', text: { type: 'doc', content: [picture(id(5))] } })
  await page.goto('/')
  await restore(page, data)
  await button(page, 'Bring these notes in').click() // it says that a picture is missing
  await button(page, 'Save to Google Drive').first().click()
  await expect.poll(g.text).toContain('Circuits')
  await page.waitForTimeout(1500)
  expect(left()).toHaveLength(5) // one copy can't be read, so nothing is touched

  broken.trashed = true
  await page.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('paper-notes'); q.onsuccess = () => r(q.result) })
    d.transaction('kv', 'readwrite').objectStore('kv').delete('driveTidied') // the next day
    d.close()
  })
  await page.reload()
  await expect.poll(left, { timeout: 12_000 }).toEqual(['in an older copy', 'in the bin', 'just sent by another device', 'set aside'])
  expect(g.files.find((f) => f.name === 'nowhere')!.trashed).toBe(true) // in Drive's own bin, not gone
  expect(g.bad).toEqual([])
})

test('folder: spare pictures go, used ones and files of your own stay, and undo sends one again', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My Folder', { create: true })
  })
  await open(page)
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(page.locator('.photo img')).toBeVisible()
  await saved(page)
  const files = (add: Record<string, string> = {}) => page.evaluate(async (add) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('My Folder', { create: true })
    for (const [path, text] of Object.entries(add)) {
      const [folder, name] = path.split('/')
      const w = await (await (await dir.getDirectoryHandle(folder, { create: true })).getFileHandle(name, { create: true })).createWritable()
      await w.write(text)
      await w.close()
    }
    const names: string[] = []
    for await (const n of (await dir.getDirectoryHandle('Pictures', { create: true }) as any).keys()) names.push(n)
    return names.sort()
  }, add)
  await files({ [`Pictures/${id(1)}`]: 'x', [`Pictures/${id(2)}`]: 'x', 'Pictures/holiday.png': 'mine', 'Older copies/paper-notes 2020-01-01.json': copyWith(id(2)) })
  await page.clock.setFixedTime(Date.now() + 8 * DAY)
  await button(page, 'Settings').click()
  await button(page, 'Save to a folder').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect.poll(files).not.toContain(id(1))
  const names = await files()
  expect(names).toHaveLength(3)
  expect(names).toEqual(expect.arrayContaining([id(2), 'holiday.png']))
  await expect(page.locator('.photo img')).toBeVisible()

  // A picture taken out of the notes is removed later on. Undo brings it back in both places.
  const mine = names.find((n) => n !== id(2) && n !== 'holiday.png')!
  await page.locator('.picture').hover()
  await page.getByLabel('Delete this picture').click()
  await page.clock.setFixedTime(Date.now() + 40 * DAY)
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Later ')
  await expect(page.locator('.status')).toContainText('Saved to your folder', { timeout: 10_000 })
  await page.waitForTimeout(800)
  expect(await files()).toContain(mine) // the older copy made just now still shows it
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('My Folder')
    await dir.removeEntry('Older copies', { recursive: true }) // as if 30 more days of copies had passed
  })
  await page.clock.setFixedTime(Date.now() + 50 * DAY)
  await page.keyboard.type('and later ')
  // The copy of that day is made from notes without the picture.
  await expect.poll(files, { timeout: 12_000 }).not.toContain(mine)
  await expect(async () => {
    await page.keyboard.press('Control+z')
    await expect(page.locator('.photo img')).toBeVisible({ timeout: 300 })
  }).toPass()
  await expect.poll(files, { timeout: 12_000 }).toContain(mine)
  await page.reload()
  await ready(page)
  await expect(page.locator('.photo img')).toBeVisible()
})
