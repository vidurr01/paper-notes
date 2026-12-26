import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { checkLines, editor, open, ready, restore, saved, settle, SHOTS } from './helpers'

/** Everything stored in the browser, read directly from the database. */
const dump = (p: Page) =>
  p.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('paper-notes'); q.onsuccess = () => r(q.result) })
    const all = (s: string) => new Promise<any[]>((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result) })
    const out = { notebooks: await all('notebooks'), sections: await all('sections'), contents: await all('contents') }
    d.close()
    return out
  })
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const books = (p: Page) => p.locator('.cell[data-book]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.book))
const lectures = (p: Page) => p.locator('.contents .title').allTextContents()
const bookMenu = async (p: Page, name: string, item: string) => {
  await p.getByLabel(`Options for ${name}`).click()
  await p.getByRole('menuitem', { name: item }).click()
}
const noteMenu = async (p: Page, i: number, item: string) => {
  await p.locator('.note').nth(i).hover()
  await p.locator('.note').nth(i).getByLabel('More note options').click()
  await p.locator('.menu').getByText(item, { exact: true }).click()
}
/** Stands in for the Windows folder picker, which can't be automated: a private folder inside the browser. */
const fakeFolder = (p: Page) =>
  p.addInitScript(() => {
    ;(window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My Drive', { create: true })
  })
const folderFile = (p: Page, change?: string) =>
  p.evaluate(async (text) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('My Drive', { create: true })
    if (text !== undefined) {
      const w = await (await dir.getFileHandle('paper-notes.json', { create: true })).createWritable()
      await w.write(text)
      await w.close()
    }
    const older: string[] = []
    const o = await dir.getDirectoryHandle('Older copies').catch(() => null)
    if (o) for await (const n of (o as any).keys()) older.push(n)
    const f = await dir.getFileHandle('paper-notes.json').catch(() => null)
    // The app may be putting a new file in its place at this very moment.
    const now = f ? await f.getFile().then((x) => x.text()).catch((e) => { if (e.name === 'NotFoundError') return ''; throw e }) : ''
    return { text: now, older }
  }, change)

test('notebooks: make, rename, reorder, delete, restore', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'lamplight')
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/shelf-empty.png` })
  for (const name of ['Physics', 'Maths', 'Chemistry']) {
    await button(page, 'New notebook').click()
    await page.getByLabel('Name').fill(name)
    await button(page, 'Make notebook').click()
    await ready(page)
    await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).click()
  }
  expect(await books(page)).toEqual(['Physics', 'Maths', 'Chemistry'])
  await page.locator('[data-book="Chemistry"]').dragTo(page.locator('[data-book="Physics"]'))
  expect(await books(page)).toEqual(['Chemistry', 'Physics', 'Maths'])
  await bookMenu(page, 'Chemistry', 'Move right')
  await bookMenu(page, 'Maths', 'Rename or change cover')
  await page.getByLabel('Name').fill('Calculus')
  await button(page, 'Save').click()
  expect(await books(page)).toEqual(['Physics', 'Chemistry', 'Calculus'])
  // Cancel keeps it
  await bookMenu(page, 'Physics', 'Delete')
  await button(page, 'Cancel').click()
  expect(await books(page)).toHaveLength(3)
  await bookMenu(page, 'Physics', 'Delete')
  await button(page, 'Delete notebook').click()
  await page.reload()
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  await button(page, 'Bin').click()
  await button(page, 'Restore Physics').click()
  await page.locator('.modal').getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await expect(page.locator('.cell[data-book]')).toHaveCount(3)
  await bookMenu(page, 'Physics', 'Delete')
  await button(page, 'Delete notebook').click()
  await button(page, 'Bin').click()
  await button(page, 'Delete Physics forever').click()
  await button(page, 'Delete forever').last().click()
  await expect(page.getByText('The bin is empty')).toBeVisible()
  const d = await dump(page)
  expect([d.notebooks.length, d.sections.length, d.contents.length]).toEqual([2, 2, 2])
})

test('windows open with the cursor where you type', async ({ page }) => {
  await page.goto('/')
  await button(page, 'New notebook').click()
  await expect(page.getByLabel('Name')).toBeFocused()
  await page.keyboard.type('Maths')
  await page.keyboard.press('Enter')
  await ready(page)
  await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).click()
  expect(await books(page)).toEqual(['Maths'])
  await bookMenu(page, 'Maths', 'Rename or change cover')
  await expect(page.getByLabel('Name')).toBeFocused()
  await page.keyboard.type(' 2')
  await expect(page.getByLabel('Name')).toHaveValue('Maths 2')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+f')
  await expect(page.getByLabel('Search for')).toBeFocused()
  await page.keyboard.press('Escape')
  await bookMenu(page, 'Maths', 'Delete')
  await expect(button(page, 'Cancel')).toBeFocused()
})

test('long course names never break inside a word', async ({ page }) => {
  await page.goto('/')
  const names = ['Thermodynamics', 'Electromagnetism', 'Microelectronics', 'MATHEMATICS', 'Electro-mechanical Systems', 'Telecommunications', 'Maths']
  const d = library(false, true)
  d.notebooks = names.map((name, i) => ({ id: `x${i}`, name, cover: i, order: i, created: 1 }))
  d.sections = []
  d.contents = []
  await restore(page, d)
  await expect(page.locator('.cell[data-book]')).toHaveCount(names.length)
  const broken = () => page.locator('.cell .book-label b').evaluateAll((all) => all.flatMap((b) => {
    const text = b.firstChild!
    return [...text.textContent!.matchAll(/[^\s-]+/g)].filter((m) => {
      const r = document.createRange()
      r.setStart(text, m.index)
      r.setEnd(text, m.index + m[0].length)
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size !== 1
    }).map((m) => m[0])
  }))
  await expect.poll(broken).toEqual([])
  await page.reload()
  await expect(page.locator('.cell[data-book]')).toHaveCount(names.length)
  await expect.poll(broken).toEqual([])
  await expect(page.locator('[data-book="Maths"] .book-label b')).toHaveCSS('font-size', '18px')
  await page.screenshot({ path: `${SHOTS}/shelf-long-names.png` })
})

test('lectures: add, rename, reorder, delete, undo, restore', async ({ page }) => {
  await open(page)
  await button(page, 'New lecture').click()
  await page.getByLabel('Lecture name').fill('Resistors')
  await page.getByLabel('Lecture name').press('Enter')
  expect(await lectures(page)).toEqual(['Capacitors', 'Inductors', 'Resistors'])
  await page.locator('.contents li').nth(2).dragTo(page.locator('.contents li').nth(0))
  expect(await lectures(page)).toEqual(['Resistors', 'Capacitors', 'Inductors'])
  await ready(page)
  await editor(page).click()
  await page.keyboard.type('Ohm')
  // Switching away and back keeps what was typed a moment ago
  await button(page, 'Inductors').click()
  await expect(editor(page)).toContainText('resists changes')
  await button(page, 'Resistors').click()
  await expect(editor(page)).toHaveText('Ohm')
  await page.locator('.contents li').first().hover()
  await page.getByLabel('Options for Resistors').click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await button(page, 'Delete lecture').click()
  expect(await lectures(page)).toEqual(['Capacitors', 'Inductors'])
  await expect(editor(page)).toContainText('Try the paper')
  await button(page, 'Undo').click()
  await expect(editor(page)).toHaveText('Ohm')
  expect(await lectures(page)).toHaveLength(3)
  await page.goBack()
  await page.reload()
  await expect(page.locator('.contents .title')).toHaveCount(3)
})

test('typing then reloading at once loses nothing', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Last words')
  await page.reload()
  await ready(page)
  await expect(editor(page)).toContainText('Last words')
})

test('a backup restores everything into an empty browser', async ({ page, browser }) => {
  await open(page, 'long')
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Typed by hand. ')
  await noteMenu(page, 0, 'Add tape')
  await saved(page)
  await button(page, 'Settings').click()
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Back up everything').click()])
  expect(file.suggestedFilename()).toMatch(/^Paper Notes backup \d{4}-\d\d-\d\d\.json$/)
  const text = readFileSync((await file.path())!, 'utf8')
  const other = await (await browser.newContext({ baseURL: 'http://localhost:4173' })).newPage()
  await other.goto('/')
  await restore(other, text)
  await expect(other.locator('.cell[data-book]')).toHaveCount(2)
  expect(await dump(other)).toEqual(await dump(page))
  await button(other, 'Open Circuits').click()
  await button(other, 'Capacitors').click()
  await ready(other)
  await expect(editor(other)).toContainText('Typed by hand.')
  await expect(other.locator('.note .tape')).toHaveCount(1)
  expect((await checkLines(other)).bad).toEqual([])
  await other.context().close()
})

test('damaged or foreign files are refused and change nothing', async ({ page }) => {
  await open(page)
  await page.locator('.toolbar').getByRole('button', { name: 'Shelf' }).click()
  const before = await dump(page)
  const good = JSON.stringify(library(false))
  for (const [data, message] of [
    [good.slice(0, 900), 'damaged'],
    ['{"hello": 1}', "isn't a Paper Notes backup"],
    [good.replace('"schema":1', '"schema":99'), 'newer version'],
  ]) {
    await restore(page, data)
    await expect(page.locator('.problem')).toContainText(message)
    await button(page, 'Close').click()
  }
  expect(await dump(page)).toEqual(before)
})

test('restoring while a lecture is open is not overwritten by it, and can be undone', async ({ page }) => {
  await open(page)
  const other = library(false)
  other.contents[0].text = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From the backup' }] }] }
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Unsaved edit ')
  await button(page, 'Settings').click()
  await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(other)) })
  await button(page, 'Replace my notes').click()
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  await page.waitForTimeout(600)
  await button(page, 'Open Circuits').click()
  await button(page, 'Capacitors').click()
  await expect(editor(page)).toHaveText('From the backup')
  await button(page, 'Settings').click()
  await button(page, 'Undo last restore or add').click()
  await button(page, 'Replace my notes').click()
  await button(page, 'Open Circuits').click()
  await button(page, 'Capacitors').click()
  await expect(editor(page)).toContainText('Unsaved edit')
})

test('folder copy: saves by itself and rescues a wiped browser', async ({ page }) => {
  await fakeFolder(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to a folder').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Precious words ')
  await expect.poll(async () => (await folderFile(page)).text, { timeout: 12_000 }).toContain('Precious words')
  expect((await folderFile(page)).older).toHaveLength(1)
  const full = await dump(page)

  // Brave-style accident: every bit of browser data for the site disappears, the folder doesn't.
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: 'blank' }))
  await page.goto('/blank')
  await page.evaluate(async () => { localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('paper-notes'); q.onsuccess = q.onerror = q.onblocked = r }) })
  await page.goto('/')
  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await button(page, 'Settings and backup').click()
  await page.locator('dialog').getByRole('button', { name: 'Save to a folder' }).click()
  await expect(page.getByRole('heading', { name: 'This folder already has notes' })).toBeVisible()
  expect((await folderFile(page)).text).toContain('Precious words') // an empty browser never overwrites it
  await button(page, "Use the folder's notes").click()
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  expect(await dump(page)).toEqual(full)
})

test('the shelf itself offers to set up the folder', async ({ page }) => {
  await fakeFolder(page)
  await page.goto('/')
  await expect(page.locator('.setup')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/setup.png` })
  await button(page, 'Save to a folder').click()
  await expect(page.locator('.setup')).toHaveCount(0)
  await expect.poll(async () => (await folderFile(page)).text).toContain('"app":"paper-notes"')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
  await expect(page.locator('.setup')).toHaveCount(0)
})

test('folder copy: a file changed elsewhere is never overwritten silently', async ({ page }) => {
  await fakeFolder(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to a folder').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()
  const theirs = { ...library(false), stamp: 'other-laptop' }
  theirs.notebooks[0].name = 'From the other laptop'
  await folderFile(page, JSON.stringify(theirs))
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Mine ')
  await expect(page.getByRole('heading', { name: 'This folder already has notes' })).toBeVisible({ timeout: 9000 })
  expect((await folderFile(page)).text).toContain('From the other laptop')
  await button(page, "Keep this browser's notes").click()
  await expect.poll(async () => (await folderFile(page)).text).toContain('Mine ')
  expect((await folderFile(page)).older.some((n) => n.startsWith('set aside'))).toBe(true)
})

test('search finds text and sticky notes everywhere and jumps to them', async ({ page }) => {
  await open(page, 'long')
  await page.keyboard.press('Control+Shift+f')
  const box = page.getByLabel('Search for')
  await box.fill('gibbs')
  await expect(page.locator('.hits li')).toHaveCount(1)
  await expect(page.locator('.hits')).toContainText('Sticky note')
  await box.fill('PERIODIC sum') // capitals, accents and word order don't matter
  await expect(page.locator('.hits li')).toHaveCount(1)
  await box.fill('topic 21')
  await page.screenshot({ path: `${SHOTS}/search.png` })
  await box.press('Enter')
  await expect.poll(async () => (await page.evaluate(() => getSelection()!.toString())).toLowerCase()).toBe('topic 21')
  await settle(page)
  const y = await page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().top)
  expect(y).toBeGreaterThan(80)
  expect(y).toBeLessThan(700)
  await page.keyboard.press('Control+Shift+f')
  await box.fill('gibbs')
  await page.locator('.hits button').click()
  await expect(page.locator('.note.flash')).toBeInViewport()
  await expect(page).toHaveTitle('Fourier series, Signals and Systems')
  await page.keyboard.press('Control+Shift+f')
  await box.fill('zebra')
  await expect(page.getByText('Nothing found')).toBeVisible()
})

test('search: Enter pressed before the notes have been read still opens the result', async ({ page }) => {
  await open(page, 'long')
  // All in one go, so the browser has no chance to answer with the notes in between.
  const early = await page.evaluate(async () => {
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', ctrlKey: true, shiftKey: true }))
    let box: HTMLInputElement | null = null
    for (let i = 0; i < 1000 && !box; i++) { await Promise.resolve(); box = document.querySelector('.search-box') }
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, 'topic 21')
    box!.dispatchEvent(new Event('input', { bubbles: true }))
    await Promise.resolve()
    const none = !document.querySelector('.hits button')
    box!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    return none
  })
  expect(early, 'no results yet when Enter was pressed').toBe(true)
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect.poll(async () => (await page.evaluate(() => getSelection()!.toString())).toLowerCase()).toBe('topic 21')
})

test('sticky notes: rotate, duplicate, layers, attach to text', async ({ page }) => {
  await open(page, 'long')
  const note = (i: number) => page.locator('.note').nth(i)
  const get = (i: number) => note(i).evaluate((e: HTMLElement) => ({ top: e.offsetTop, z: Number(e.style.zIndex), tilt: parseFloat(e.style.rotate) }))
  await note(0).hover()
  const b = (await note(0).locator('.note-rotate').boundingBox())!
  await page.mouse.move(b.x + 10, b.y + 10)
  await page.mouse.down()
  await page.mouse.move(b.x + 90, b.y - 30, { steps: 6 })
  await page.mouse.up()
  expect((await get(0)).tilt).toBeGreaterThan(15)
  const angle = (await get(0)).tilt
  await noteMenu(page, 0, 'Straighten')
  expect((await get(0)).tilt).toBe(0)
  await saved(page)
  await page.reload()
  await ready(page)
  await noteMenu(page, 0, 'Tilt again') // still remembered after a reload
  expect((await get(0)).tilt).toBe(angle)
  await noteMenu(page, 0, 'Straighten')
  await page.waitForTimeout(600)
  // Alone on the page, it has no front or back
  await note(0).hover()
  await note(0).getByLabel('More note options').click()
  await page.waitForTimeout(100)
  await page.screenshot({ path: `${SHOTS}/note-menu.png`, clip: { x: 700, y: 330, width: 560, height: 420 } })
  await expect(page.locator('.menu')).toContainText('Duplicate')
  await expect(page.locator('.menu')).not.toContainText('other note')
  await page.keyboard.press('Escape')
  await noteMenu(page, 0, 'Duplicate')
  await expect(page.locator('.note')).toHaveCount(2)
  await expect(note(1).locator('textarea')).toHaveValue('Drag me anywhere, even over the text.')
  await noteMenu(page, 1, 'Slide under the other note')
  expect((await get(1)).z).toBeLessThan((await get(0)).z)

  // One attached, one not: only the attached one follows the text
  await noteMenu(page, 0, 'Attach to text')
  const attached = await get(0)
  const loose = await get(1)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Home')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter')
  await settle(page)
  expect((await get(0)).top).toBe(attached.top + 90)
  expect((await get(1)).top).toBe(loose.top)
  await page.screenshot({ path: `${SHOTS}/attached.png` })
  for (let i = 0; i < 30; i++) await page.keyboard.press('Enter')
  await settle(page)
  const far = await get(0)
  expect(far.top).toBeGreaterThan(1170) // followed its line to page 2
  await saved(page)
  await page.reload()
  await ready(page)
  await settle(page)
  expect(await get(0)).toEqual(far)
  await editor(page).locator('p').nth(1).click()
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace')
  await settle(page)
  expect((await get(0)).top).toBeLessThan(far.top)
  // Removing all the text it held on to must not break anything
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await settle(page)
  await expect(page.locator('.note')).toHaveCount(2)
})

test('sticky note shortcuts act on the note under the mouse or being written on', async ({ page }) => {
  await open(page, 'long')
  const text = await editor(page).innerHTML()
  const note = page.locator('.note').first()
  const tilt = () => note.evaluate((e: HTMLElement) => parseFloat(e.style.rotate))
  await page.mouse.move(20, 600)
  await page.keyboard.press('Alt+t')
  await expect(page.getByText('Point at a sticky note')).toBeVisible()
  await expect(page.locator('.note-fix')).toHaveCount(0)

  await note.hover()
  await page.keyboard.press('Alt+t')
  await expect(note.locator('.tape')).toHaveCount(1)
  await page.keyboard.press('Alt+t')
  await expect(note.locator('.pin')).toHaveCount(1)
  await page.keyboard.press('Alt+a')
  await expect(note.locator('.note-clip')).toHaveCount(1)
  await page.keyboard.press('Alt+a')
  await expect(note.locator('.note-clip')).toHaveCount(0)
  await page.keyboard.press('Alt+c')
  await expect(note).toHaveClass(/color-1/)
  const before = await tilt()
  await page.keyboard.press('Alt+s')
  await expect.poll(tilt).toBe(0)
  await page.keyboard.press('Alt+s')
  await expect.poll(tilt).toBe(before)
  await page.keyboard.press('Alt+l')
  await expect(note).toHaveClass(/peeled/)
  await page.waitForTimeout(1200) // fully lifted, so the mouse now points at the text under it
  await page.keyboard.press('Alt+l')
  await expect(note).not.toHaveClass(/peeled/)

  // While writing, with the mouse somewhere else: nothing gets typed into the note
  await note.click({ position: { x: 90, y: 90 } })
  await page.mouse.move(20, 600)
  await page.keyboard.press('Alt+u')
  await expect(page.locator('.note')).toHaveCount(2)
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(() => page.locator('.note').evaluateAll(([a, b]) => Number((a as HTMLElement).style.zIndex) < Number((b as HTMLElement).style.zIndex))).toBe(true)
  await expect(note.locator('textarea')).toHaveValue('Drag me anywhere, even over the text.')
  await page.keyboard.press('Alt+Delete')
  await expect(page.locator('.note')).toHaveCount(1)
  await button(page, 'Undo').last().click()
  await expect(page.locator('.note')).toHaveCount(2)
  expect(await editor(page).innerHTML()).toBe(text)
})

test('pasting from Word, Google Docs and websites comes in clean', async ({ page }) => {
  await open(page)
  const paste = async (html: string) => {
    await editor(page).locator(':scope > *').first().click({ position: { x: 12, y: 12 } })
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await editor(page).evaluate((e, h) => {
      const data = new DataTransfer()
      data.setData('text/html', h)
      data.setData('text/plain', 'plain')
      e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, html)
    await settle(page)
    expect((await checkLines(page)).bad).toEqual([])
    return editor(page).evaluate((e) => {
      const c = e.cloneNode(true) as HTMLElement
      c.querySelectorAll('br.ProseMirror-trailingBreak').forEach((b) => b.remove())
      return c.innerHTML.replace(/(<p><\/p>)+$/, '')
    })
  }
  const item = (t: string, l: string, n = 1) => `<p class=MsoListParagraphCxSpMiddle style='text-indent:-.25in;mso-list:l0 level1 lfo${n}'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>${l}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>${t}<o:p></o:p></p>`
  expect(await paste(`<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0;font-size:11pt}</style></head><body lang=EN-US><!--StartFragment--><h1 style='color:#2F5496'>Title<o:p></o:p></h1><p class=MsoNormal style='line-height:200%'><span style='font-size:30pt;color:red'>Big <b>bold</b></span></p>${item('one', '·')}${item('two', '·')}${item('first', '1.', 2)}<!--EndFragment--></body></html>`))
    .toBe('<h1>Title</h1><p>Big <strong>bold</strong></p><ul><li><p>one</p></li><li><p>two</p></li></ul><ol><li><p>first</p></li></ol>')
  expect(await paste(`<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38"><span style="font-size:11pt;font-weight:400;font-style:normal">Plain </span><span style="font-weight:700">heavy</span><span style="font-style:italic;font-weight:400"> slanted</span></p><ul><li dir="ltr" style="list-style-type:disc"><p role="presentation"><span style="font-weight:400">point</span></p></li></ul></b>`))
    .toBe('<p>Plain <strong>heavy</strong><em> slanted</em></p><ul><li><p>point</p></li></ul>')
  expect(await paste(`<div style="float:left;font-size:40px"><script>alert(1)</script><h4>Small title</h4><p onclick="x()">Text</p><table><tr><td>a</td><td>b</td></tr></table><pre>x = 1\n  y = 2</pre><button>Buy</button></div>`))
    .toBe('<h3>Small title</h3><p>Text</p><div class="tableWrapper"><table style="min-width: 50px;"><colgroup><col style="min-width: 25px;"><col style="min-width: 25px;"></colgroup><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table></div><pre spellcheck="false" style="--from: -90px;"><code>x = 1\n  y = 2</code></pre>')
})

test('a second window waits, and can take over without losing words', async ({ page, context }) => {
  await open(page)
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.getByText('already open in another')).toBeVisible()
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Just typed ')
  await button(second, 'Use this window instead').click()
  await expect(page.getByText('already open in another')).toBeVisible()
  await button(second, 'Open Circuits').click()
  await button(second, 'Capacitors').click()
  await expect(editor(second)).toContainText('Just typed')
})

test('the page written in steps 1 and 2 is brought over', async ({ page }) => {
  await page.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: 'blank' }))
  await page.goto('/blank')
  await page.evaluate(() => new Promise<void>((r) => {
    const q = indexedDB.open('paper-notes-proof', 1)
    q.onupgradeneeded = () => q.result.createObjectStore('sections')
    q.onsuccess = () => {
      const t = q.result.transaction('sections', 'readwrite')
      t.objectStore('sections').put({ schema: 1, text: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'My old scribble' }] }] }, notes: [{ id: 'a', page: 0, x: 300, y: 300, w: 190, h: 170, tilt: 1, color: 1, z: 1, text: 'old note' }], font: 'kalam', size: 'large', look: 'oak' }, 'proof')
      t.oncomplete = () => { q.result.close(); r() }
    }
  }))
  await page.goto('/')
  await button(page, 'Open My first notebook').click()
  await expect(editor(page)).toHaveText('My old scribble')
  await expect(page.locator('.note textarea')).toHaveValue('old note')
  await page.goto('/')
  await expect(page.locator('.cell[data-book]')).toHaveCount(1) // only once
})

test('a reminder appears after a week without any copy', async ({ page }) => {
  await open(page)
  await page.goto('/')
  await expect(page.locator('.cell[data-book]')).toHaveCount(2)
  await expect(page.locator('.reminder:not(.setup)')).toHaveCount(0)
  await page.clock.setFixedTime(Date.now() + 9 * 86_400_000)
  await page.reload()
  await expect(page.locator('.reminder')).toContainText('never been backed up')
  await Promise.all([page.waitForEvent('download'), button(page, 'Back up now').click()])
  await expect(page.locator('.reminder:not(.setup)')).toHaveCount(0)
})

for (const look of ['Lamplight', 'Oak desk', 'Linen'])
  test(`pictures of the shelf and notebook: ${look}`, async ({ page }) => {
    await page.goto('/')
    const d = library(false, true)
    for (const [i, name] of ['Thermodynamics', 'Linear Algebra', 'Digital Design', 'Data Structures and Algorithms'].entries()) d.notebooks.push({ id: `x${i}`, name, cover: i + 2, order: i + 2, created: 1 })
    await restore(page, d)
    await expect(page.locator('.cell[data-book]')).toHaveCount(6)
    await button(page, 'Settings and backup').click()
    await page.getByRole('button', { name: look }).click()
    const name = look.split(' ')[0].toLowerCase()
    if (look === 'Lamplight') await page.screenshot({ path: `${SHOTS}/settings.png` })
    await page.locator('.modal').getByRole('button', { name: 'Close' }).click()
    await page.mouse.move(5, 400)
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${SHOTS}/shelf-${name}.png` })
    await button(page, 'Open Circuits').click()
    await button(page, 'Capacitors').click()
    await ready(page)
    await page.locator('.note').nth(1).hover()
    await page.locator('.note').nth(1).getByLabel('More note options').click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${SHOTS}/book-${name}.png` })
  })
