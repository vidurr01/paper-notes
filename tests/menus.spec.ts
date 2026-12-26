import { expect, test, type Page } from '@playwright/test'
import { editor, open, ready, saved, settle, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const item = (p: Page, name: string) => p.locator('.menu').getByText(name, { exact: true })
const choose = async (p: Page, ...path: string[]) => {
  await button(p, path[0]).click()
  for (const name of path.slice(1)) await item(p, name).click()
}
const shown = (p: Page) => p.locator('.menu').first().locator(':scope > div > button > span').allTextContents()
const selected = (p: Page) => p.evaluate(() => getSelection()!.toString())
const pickWord = async (p: Page) => {
  await editor(p).locator('p').first().dblclick({ position: { x: 20, y: 12 } })
  await expect.poll(() => selected(p)).toMatch(/^Type ?$/)
}

test('menus: open, move between them with mouse and keys, and give the cursor back', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.press('End')
  const menus = page.getByRole('menubar').getByRole('button')
  await expect(menus).toHaveText(['File', 'Edit', 'View', 'Insert', 'Format', 'Tools', 'Help'])
  await button(page, 'File').click()
  expect(await shown(page)).toEqual(['New lecture', 'Rename lecture', 'Print or save as PDF', 'Back up everything', 'Restore or add from a file', 'Bin'])
  await button(page, 'Insert').hover() // no second click needed
  await expect(item(page, 'Sticky note')).toBeVisible()
  await expect(page.locator('.menu')).toHaveCount(1)
  await button(page, 'Insert').click() // a second click closes it
  await expect(page.locator('.menu')).toHaveCount(0)
  await page.keyboard.type(' still here')
  await expect(editor(page).locator('p').last()).toContainText('new one. still here')

  // Keys: right goes to the next menu, or into a list
  await button(page, 'Insert').click()
  await page.keyboard.press('ArrowRight')
  await expect(item(page, 'Paragraph style')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(item(page, 'Big heading')).toBeVisible()
  await expect(page.locator('.menu .menu button').first()).toBeFocused()
  await page.keyboard.press('Escape') // only the inner list
  await expect(page.locator('.menu')).toHaveCount(1)
  await expect(page.locator('.menu button').first()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('.menu')).toHaveCount(0)
  await expect(editor(page).locator('h2')).toContainText('still here')
  await expect(button(page, 'Style: Heading')).toBeVisible()
  await button(page, 'File').click()
  await page.keyboard.press('ArrowLeft') // round to the last one
  await expect(item(page, 'Privacy')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(editor(page)).toBeFocused()

  // Pointing opens the inner list, and moving across to it keeps it open
  await button(page, 'Format').click()
  await item(page, 'Align').hover()
  await expect(item(page, 'Center')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/menu-format.png` })
  await item(page, 'Center').click()
  await expect(button(page, 'Align: Center')).toBeVisible()
  await button(page, 'Style: Heading').click()
  await item(page, 'Normal text').click()
  await expect(editor(page).locator('h2')).toHaveCount(0)
})

test('File, View and the name: lectures, backup, paper, look, contents', async ({ page }) => {
  await open(page)
  await choose(page, 'File', 'New lecture')
  await expect(page.getByLabel('Lecture name')).toBeFocused()
  await page.keyboard.type('Diodes')
  await page.keyboard.press('Enter')
  await ready(page)
  await expect(button(page, 'Contents')).toHaveText('CircuitsDiodes')
  await choose(page, 'File', 'Rename lecture')
  await page.getByLabel('Lecture name').fill('Transistors')
  await page.keyboard.press('Enter')
  await expect(page.locator('.contents .title')).toHaveText(['Capacitors', 'Inductors', 'Transistors'])
  await choose(page, 'View', 'Contents list')
  await expect(page.locator('.contents')).toHaveCount(0)
  await choose(page, 'File', 'Rename lecture') // brings the list back to write in
  await expect(page.getByLabel('Lecture name')).toHaveValue('Transistors')
  await page.keyboard.press('Escape')
  await button(page, 'Contents').click()
  await expect(page.locator('.contents')).toHaveCount(0)
  await choose(page, 'View', 'Paper', 'Grid')
  await expect(page.locator('.page').first()).toHaveClass('page grid')
  await choose(page, 'View', 'Look', 'Linen')
  await expect(page.locator('html')).toHaveAttribute('data-look', 'linen')
  const file = page.waitForEvent('download')
  await choose(page, 'File', 'Back up everything')
  await file
  const picker = page.waitForEvent('filechooser')
  await choose(page, 'File', 'Restore or add from a file')
  await picker
  await expect(page.getByRole('heading', { name: 'Settings and backup' })).toBeVisible()
  await page.keyboard.press('Escape')
  await choose(page, 'File', 'Bin')
  await expect(page.getByText('The bin is empty.')).toBeVisible()
})

test('Edit: cut, copy, paste, undo and select all, in the text and on a sticky note', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page)
  const first = editor(page).locator('p').first()
  await button(page, 'Edit').click()
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await pickWord(page)
  await choose(page, 'Edit', 'Cut')
  await expect(first).not.toContainText('Type')
  await page.waitForTimeout(600) // changes made within half a second are undone together
  await choose(page, 'Edit', 'Paste')
  await expect(first).toContainText('Type')
  await choose(page, 'Edit', 'Undo')
  await expect(first).not.toContainText('Type')
  await choose(page, 'Edit', 'Redo')
  await expect(first).toContainText('Type')
  await choose(page, 'Edit', 'Select all')
  await expect.poll(async () => (await selected(page)).length).toBeGreaterThan(100)
  // The note being written on
  const note = page.locator('.note textarea')
  await page.locator('.note').click()
  await note.press('Control+a')
  await choose(page, 'Edit', 'Copy')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Drag me anywhere, even over the text.')
  await expect(note).toBeFocused()
  await choose(page, 'Edit', 'Paste')
  await choose(page, 'Edit', 'Paste')
  await expect(note).toHaveValue('Drag me anywhere, even over the text.'.repeat(2))
  await choose(page, 'Edit', 'Undo')
  await expect(note).toHaveValue('Drag me anywhere, even over the text.')
})

test('Format: every look can be switched on and shows that it is', async ({ page }) => {
  await open(page)
  await pickWord(page)
  for (const [name, tag] of [['Bold', 'strong'], ['Italic', 'em'], ['Underline', 'u'], ['Strike through', 's'], ['Highlight', 'mark'], ['Raised letters, like x²', 'sup']]) {
    await choose(page, 'Format', name)
    await expect(editor(page).locator('p').first().locator(tag).first()).toContainText('Type')
    await button(page, 'Format').click()
    await expect(page.getByRole('menuitemcheckbox', { name, exact: false })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
  }
  await choose(page, 'Format', 'Clear formatting')
  await expect(editor(page).locator('p').first().locator('strong, em, u, s, mark, sup')).toHaveCount(1) // the fixture's own bold words
  await choose(page, 'Format', 'Font and size', 'Readable')
  await expect(page.getByLabel('Font', { exact: true })).toHaveValue('literata')
})

test('the bar says where the notes are, keeps its size, and never covers the cursor', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('My Folder', { create: true })
  })
  await open(page, 'long')
  const status = page.locator('.status')
  await expect(status).toContainText('Saved in this browser')
  await button(page, 'Settings').click()
  await button(page, 'Save to a folder').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(status).toContainText('Saved to your folder')
  await editor(page).locator('p').first().click()
  await page.keyboard.type('More ')
  await expect(status).toContainText('Saving to your folder…')
  await saved(page)
  await expect(status).toContainText('Saved to your folder', { timeout: 10_000 })
  const height = async () => (await page.locator('.toolbar').boundingBox())!.height
  const tall = await height()
  await page.keyboard.press('Alt+b')
  await expect(button(page, 'Table')).toBeVisible()
  expect(await height()).toBe(tall)
  await page.setViewportSize({ width: 1093, height: 614 }) // a small laptop with Windows at 125%
  await settle(page)
  expect(await height()).toBe(tall)
  await page.screenshot({ path: `${SHOTS}/bar-small.png` })
  // The arrow keys and typing keep the line in sight, below the bar
  await page.evaluate(() => scrollTo(0, 3000))
  await editor(page).click({ position: { x: 200, y: 3200 } })
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowUp')
  const top = () => page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().top)
  await expect.poll(top).toBeGreaterThan(tall)
  await page.keyboard.type('x')
  await expect.poll(top).toBeGreaterThan(tall)
})
