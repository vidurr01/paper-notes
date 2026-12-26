import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { checkLines, editor, open, ready, restore, saved, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
/** Opens a lecture holding just these paragraphs. */
async function write(p: Page, content: unknown[]) {
  const data = library(false)
  data.contents[0] = { ...data.contents[0], text: { type: 'doc', content } as any, notes: [] }
  await p.goto('/')
  await restore(p, data)
  await button(p, 'Open Circuits').click()
  await button(p, 'Capacitors').click()
  await ready(p)
}
const line = (text: string, ...marks: string[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks.length && { marks: marks.map((type) => ({ type })) }) }] })
/** Selects these words with the mouse's own selection. */
const pick = (p: Page, words: string) =>
  p.evaluate((w) => {
    const walk = document.createTreeWalker(document.querySelector('.ProseMirror')!, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.textContent!.indexOf(w)
      if (i < 0) continue
      ;(document.querySelector('.ProseMirror') as HTMLElement).focus()
      getSelection()!.setBaseAndExtent(n, i, n, i + w.length)
      return
    }
    throw new Error(`no ${w}`)
  }, words)
/** Counts windows the page opens, without opening them. */
const catchOpened = (p: Page) => p.addInitScript(() => { (window as any).opened = []; window.open = ((u: string) => { (window as any).opened.push(u); return null }) as any })
const opened = (p: Page) => p.evaluate(() => (window as any).opened)

test('strike, raised and lowered letters, and clear formatting', async ({ page }) => {
  await write(page, [line('E = mc2 and H2O'), line('plain words here', 'bold', 'highlight', 'answer'), { type: 'heading', attrs: { level: 2, align: 'center' }, content: [{ type: 'text', text: 'Title', marks: [{ type: 'italic' }] }] }])
  const p = editor(page).locator('p').first()
  await pick(page, '2 and')
  await page.keyboard.press('Shift+ArrowLeft'); for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Control+.')
  await expect(p.locator('sup')).toHaveText('2')
  await page.keyboard.press('Control+,') // one replaces the other
  await expect(p.locator('sup')).toHaveCount(0)
  await expect(p.locator('sub')).toHaveText('2')
  await page.keyboard.press('Control+.')
  await pick(page, '2O')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Control+,')
  await expect(p.locator('sub')).toHaveText('2')
  await pick(page, 'and')
  await page.keyboard.press('Alt+Shift+Digit5')
  await expect(p.locator('s')).toHaveText('and')
  // Raised letters don't push the lines off the rules
  const heights = await editor(page).locator('p').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))
  expect(new Set(heights)).toEqual(new Set([30]))
  await page.screenshot({ path: `${SHOTS}/raised.png` })
  await saved(page)
  await page.reload()
  await ready(page)
  await expect(p.locator('sup')).toHaveText('2')

  await pick(page, 'words')
  await page.keyboard.press('Control+\\')
  const second = editor(page).locator('p').nth(1)
  await expect(second.locator('strong').first()).toHaveText('plain ')
  await expect(second.locator('mark').getByText('words')).toHaveCount(0)
  await expect(second.locator('.answer').getByText('words')).toHaveCount(1) // still an answer
  await pick(page, 'Title')
  await page.keyboard.press('Control+\\')
  await expect(editor(page).locator('h2')).toHaveCount(1)
  await expect(editor(page).locator('h2 em')).toHaveCount(0)
  expect(await editor(page).locator('h2').evaluate((e) => (e as HTMLElement).style.textAlign)).toBe('')
  expect((await checkLines(page)).lines).toBeGreaterThan(2)
})

test('links: add, open, edit, remove', async ({ page }) => {
  await catchOpened(page)
  await write(page, [line('Read the datasheet first'), line('End')])
  const links = editor(page).locator('a')
  await pick(page, 'datasheet')
  await page.keyboard.press('Control+k')
  await expect(page.getByLabel('Web address')).toBeFocused()
  await page.keyboard.type('not an address')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText("doesn't look like")
  await page.screenshot({ path: `${SHOTS}/link.png` })
  await page.getByLabel('Web address').fill('javascript:alert(1)')
  await page.keyboard.press('Enter')
  await expect(page.locator('dialog')).toBeVisible()
  await page.getByLabel('Web address').fill('example.com/a?b=1')
  await page.keyboard.press('Enter')
  await expect(links).toHaveText('datasheet')
  await expect(links).toHaveAttribute('href', 'https://example.com/a?b=1')
  // A click writes, Ctrl+click opens, once
  await links.click()
  expect(await opened(page)).toEqual([])
  await links.click({ modifiers: ['Control'] })
  expect(await opened(page)).toEqual(['https://example.com/a?b=1'])
  expect(page.context().pages()).toHaveLength(1)
  // Ctrl+K inside a link edits it
  await links.click()
  await page.keyboard.press('Control+k')
  await expect(page.getByLabel('Web address')).toHaveValue('https://example.com/a?b=1')
  await page.getByLabel('Web address').fill('me@example.com')
  await button(page, 'Save').click()
  await expect(links).toHaveAttribute('href', 'mailto:me@example.com')
  // Right click
  await links.click({ button: 'right' })
  await page.screenshot({ path: `${SHOTS}/link-menu.png` })
  await page.getByRole('menuitem', { name: 'Remove link' }).click()
  await expect(links).toHaveCount(0)
  await expect(editor(page)).toContainText('Read the datasheet first')
  // With nothing selected, the words are asked for. Typing goes on outside the link.
  await editor(page).locator('p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Control+k')
  await page.getByLabel('Words to show').fill('site')
  await page.getByLabel('Web address').fill('example.org')
  await page.keyboard.press('Enter')
  await expect(links).toHaveText('site')
  await page.keyboard.type(' after')
  await expect(editor(page).locator('p').last()).toHaveText('Endsite after')
  await expect(links).toHaveText('site')
  await saved(page)
  await page.reload()
  await ready(page)
  await expect(links).toHaveAttribute('href', 'https://example.org')
})

test('find and replace', async ({ page }) => {
  await write(page, [
    line('Charge, charge and Chárge.'), line('charge', 'bold', 'answer'),
    { type: 'codeBlock', content: [{ type: 'text', text: 'charge = 1' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'big ' }, { type: 'text', text: 'char', marks: [{ type: 'italic' }] }, { type: 'text', text: 'ge' }] },
  ])
  await editor(page).locator('p').first().click()
  await page.waitForTimeout(200) // a key within a few ms of a click is undone by the click, faster than anyone types
  await page.keyboard.press('Control+Home')
  await page.waitForTimeout(100)
  await page.keyboard.press('Control+h')
  const box = page.getByLabel('Find', { exact: true })
  const status = page.locator('.find-bar [role=status]')
  await expect(box).toBeFocused()
  await page.keyboard.type('charge')
  await expect(status).toHaveText('1 of 6')
  await page.keyboard.press('Enter')
  await expect(status).toHaveText('2 of 6')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Shift+Enter')
  await expect(status).toHaveText('6 of 6')
  await expect(editor(page).locator('.hit.now')).toHaveText(['char', 'ge']) // found across a change of look
  await page.screenshot({ path: `${SHOTS}/find.png` })
  await page.getByLabel('Match capital letters').check()
  await expect(status).toHaveText('4 of 4')
  await page.keyboard.press('Shift+Tab')
  // One at a time
  await box.press('Enter')
  await expect(status).toHaveText('1 of 4')
  await page.getByLabel('Replace with').fill('charge now') // holds the searched word itself
  await page.getByLabel('Replace with').press('Enter')
  await expect(editor(page).locator('p').first()).toHaveText('Charge, charge now and Chárge.')
  await expect(status).toHaveText('2 of 4')
  await page.getByLabel('Replace with').press('Enter')
  await expect(editor(page).locator('p').nth(1).locator('strong')).toHaveText('charge now')
  await expect(editor(page).locator('p').nth(1).locator('.answer')).toHaveText('charge now')
  await box.press('Escape')
  await expect(page.locator('.find-bar')).toHaveCount(0)
  await expect(editor(page).locator('.hit')).toHaveCount(0)
  // All at once, and one undo brings all back
  const before = await editor(page).innerText()
  await page.keyboard.press('Control+h')
  await box.fill('charge')
  await page.getByLabel('Replace with').fill('')
  await button(page, 'Replace all').click()
  await expect(status).toHaveText('None')
  await expect(page.locator('.toast')).toContainText('Replaced 6 matches')
  await box.press('Escape')
  await page.keyboard.press('Control+z')
  expect(await editor(page).innerText()).toBe(before)
})

test('find in a long lecture brings each match into view and stays quick', async ({ page }) => {
  await open(page, 'long')
  await page.keyboard.press('Control+h')
  await page.keyboard.type('topic 24')
  await expect(page.locator('.hit.now')).toBeInViewport()
  const box = page.getByLabel('Find', { exact: true })
  await box.fill('capacitor')
  const ms = await page.evaluate(() => {
    const t = performance.now()
    document.querySelector<HTMLButtonElement>('[aria-label="Next match"]')!.click()
    return performance.now() - t
  })
  expect(ms).toBeLessThan(400)
  await expect(page.locator('.hit.now')).toBeInViewport()
  await box.press('Escape')
  await expect(editor(page)).toBeFocused()
})

test('Ctrl+S saves at once and says so, and the browser keeps its own windows closed', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.type('Quick words ')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.toast')).toContainText('Saved in this browser')
  await page.reload()
  await ready(page)
  await expect(editor(page)).toContainText('Quick words')
  // In a sticky note, Ctrl+K leaves the text alone
  await page.locator('.note').first().click()
  await page.locator('.note textarea').first().focus()
  await page.keyboard.press('Control+k')
  await expect(page.locator('dialog')).toHaveCount(0)
})

test('losing the internet offers a backup file, unless a folder has a copy', async ({ page, context }) => {
  await page.addInitScript(() => {
    ;(window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My Folder', { create: true })
  })
  await open(page)
  await page.evaluate(() => { (window as any).offlineTest = true })
  await context.setOffline(true)
  await expect(page.locator('.toast')).toContainText('No internet. Your notes are safe in this browser')
  await page.screenshot({ path: `${SHOTS}/no-internet.png` })
  const file = page.waitForEvent('download')
  await button(page, 'Save backup file').click()
  expect((await file).suggestedFilename()).toMatch(/^Paper Notes backup .*\.json$/)
  await context.setOffline(false)
  await button(page, 'Settings').click()
  await button(page, 'Save to a folder').click()
  await expect(page.locator('.modal')).toContainText('Last copy')
  await page.keyboard.press('Escape')
  await context.setOffline(true)
  await page.waitForTimeout(3600)
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('links and raised letters in a PDF', async ({ page }) => {
  await write(page, [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }, { type: 'text', text: '2', marks: [{ type: 'superscript' }] }, { type: 'text', text: ' H' }, { type: 'text', text: '2', marks: [{ type: 'subscript' }] }, { type: 'text', text: 'O ' }, { type: 'text', text: 'the site', marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }] }] }])
  await page.evaluate(() => { window.print = () => {} })
  await page.keyboard.press('Control+p')
  await button(page, 'Continue').click()
  await expect(page.locator('.print a')).toHaveCount(1)
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
  writeFileSync(`${SHOTS}/links.pdf`, pdf)
  expect(pdf.toString('latin1')).toContain('https://example.com/')
})
