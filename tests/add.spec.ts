import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { editor, open, ready, restore, saved, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const words = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }) as any
const formula = (id: string, latex: string) => ({ type: 'formula', attrs: { id, latex, lines: 2 } })
/** Everything stored, read directly from the database. */
const dump = (p: Page) =>
  p.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('paper-notes'); q.onsuccess = () => r(q.result) })
    const all = (s: string) => new Promise<any[]>((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result) })
    const out = { notebooks: await all('notebooks'), sections: await all('sections'), contents: await all('contents') }
    d.close()
    return out
  })
/** Starts on the shelf with these notes. */
async function start(p: Page, data: unknown) {
  await p.goto('/')
  await restore(p, data)
  await expect(p.locator('dialog')).toHaveCount(0)
}
async function add(p: Page, data: unknown) {
  await restore(p, data)
  await button(p, 'Add to my notes').click()
  await expect(p.locator('dialog')).toHaveCount(0)
}
const toast = (p: Page) => p.locator('.toast')
/** Every record from before is still there, unchanged. */
const kept = (before: any, after: any) => {
  for (const store of ['notebooks', 'sections', 'contents']) for (const r of before[store]) expect(after[store].find((x: any) => x.id === r.id)).toEqual(r)
}

test('adding a file: new things come in, yours stay, and a second time adds nothing', async ({ page }) => {
  await start(page, library(false))
  const before = await dump(page)
  const file = library(false)
  file.contents[0].text = words('Changed on the other laptop')
  file.sections.push({ id: 's4', notebook: 'n1', title: 'Diodes', order: 2, created: 2 }, { id: 's5', notebook: 'n3', title: 'Limits', order: 0, created: 2 })
  file.contents.push({ ...file.contents[1], id: 's4', text: words('A diode lets current through one way.') }, { ...file.contents[1], id: 's5', text: words('Closer and closer.') })
  file.notebooks.push({ id: 'n3', name: 'Calculus', cover: 2, order: 0, created: 2 })
  await restore(page, file)
  await page.screenshot({ path: `${SHOTS}/add-choice.png` })
  await button(page, 'Add to my notes').click()
  await expect(toast(page)).toContainText('Added 1 notebook and 3 lectures. "Capacitors (from file)" is beside your own')
  await page.screenshot({ path: `${SHOTS}/added.png` })
  const after = await dump(page)
  kept(before, after)
  expect(await page.locator('.cell[data-book]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.book))).toEqual(['Circuits', 'Signals and Systems', 'Calculus'])
  await button(page, 'Open Circuits').click()
  await expect(page.locator('.contents .title')).toHaveText(['Capacitors', 'Inductors', 'Capacitors (from file)', 'Diodes'])
  await button(page, 'Capacitors (from file)').click()
  await expect(editor(page)).toHaveText('Changed on the other laptop')
  await button(page, 'Capacitors').click()
  await expect(editor(page)).toContainText('Try the paper')
  // Again
  await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).click()
  const once = await dump(page)
  await add(page, file)
  await expect(toast(page)).toContainText('You already have everything')
  expect(await dump(page)).toEqual(once)
  // Undo
  await button(page, 'Settings and backup').click()
  await button(page, 'Undo last restore or add').click()
  await button(page, 'Replace my notes').click()
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  const back = await dump(page)
  expect(back.sections).toHaveLength(3)
  kept(before, back)
})

test('adding while writing keeps the last words, and an untouched older copy is not a difference', async ({ page }) => {
  await open(page)
  const file = library(false) // an older kind of file, without the newer details in its text
  await editor(page).locator('p').last().click()
  await page.keyboard.type('x')
  await page.keyboard.press('Backspace') // saved again, now in the newest form, but the same words
  await saved(page)
  await button(page, 'Settings').click()
  await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
  await button(page, 'Add to my notes').click()
  await expect(toast(page)).toContainText('You already have everything')
  await button(page, 'Open Circuits').click()
  await button(page, 'Capacitors').click()
  await ready(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.type('Last words ')
  await button(page, 'Settings').click()
  await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
  await button(page, 'Add to my notes').click()
  await expect(toast(page)).toContainText('Added 1 lecture.')
  const { contents } = await dump(page)
  expect(JSON.stringify(contents.find((c) => c.id === 's1'))).toContain('Last words')
})

test('adding a notebook that is in the bin here brings a fresh one, with formulas of its own', async ({ page }) => {
  const data = library(false)
  data.contents[0].text = { type: 'doc', content: [formula('f1', 'V=IR'), { type: 'paragraph', content: [{ type: 'text', text: 'See ' }, { type: 'formulaRef', attrs: { to: 'f1' } }] }] } as any
  data.contents[1].text = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'As in ' }, { type: 'formulaRef', attrs: { to: 'f1' } }] }] } as any
  await start(page, data)
  await page.getByLabel('Options for Circuits').click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await button(page, 'Delete notebook').click()
  await expect(page.locator('.cell[data-book]')).toHaveCount(1)
  const before = await dump(page)
  await add(page, data)
  await expect(toast(page)).toContainText('Added 1 notebook and 2 lectures.')
  const after = await dump(page)
  kept(before, after)
  await button(page, 'Open Circuits').click()
  await expect(page.locator('.contents .title')).toHaveText(['Capacitors', 'Inductors'])
  await button(page, 'Inductors').click()
  await ready(page)
  await expect(editor(page)).toHaveText('As in form1.1')
  const ids = after.contents.flatMap((c) => c.text.content.filter((n: any) => n.type === 'formula').map((n: any) => n.attrs.id))
  expect(new Set(ids).size).toBe(2)
  await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).click()
  await add(page, data)
  await expect(toast(page)).toContainText('You already have everything')
})

test('pictures come along, and a file without them says so first', async ({ page, browser }) => {
  await open(page)
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(page.locator('.photo img')).toBeVisible()
  await saved(page)
  await button(page, 'Settings').click()
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Back up everything').click()])
  const { readFileSync } = await import('node:fs')
  const full = JSON.parse(readFileSync((await file.path())!, 'utf8'))
  const other = await (await browser.newContext({ baseURL: 'http://localhost:4173' })).newPage()
  const mine = library(false)
  mine.notebooks = [{ id: 'own', name: 'Mine', cover: 0, order: 0, created: 5 }]
  mine.sections = []
  mine.contents = []
  await start(other, mine)
  await restore(other, { ...full, images: undefined })
  await expect(other.getByText("1 picture can't be found in this file.")).toBeVisible()
  await other.screenshot({ path: `${SHOTS}/add-no-pictures.png` })
  await button(other, 'Cancel').click()
  await other.getByLabel('Close', { exact: true }).click()
  await add(other, full)
  await button(other, 'Open Circuits').click()
  await button(other, 'Capacitors').click()
  await ready(other)
  await expect.poll(() => other.locator('.photo img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await other.context().close()
})
