import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library, longText } from './fixtures'
import { readFileSync } from 'node:fs'
import { checkLines, editor, open, pageCount, ready, restore, saved, settle, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const tool = async (p: Page, name: string) => {
  await button(p, 'Tools').click()
  await p.locator('.menu').getByText(name, { exact: true }).click()
}
const drawings = (p: Page) => p.locator('main > svg.ink path')
/** Where each drawing is, from the top of the paper. */
const spots = (p: Page) => p.evaluate(() => {
  const top = document.querySelector('.sheets')!.getBoundingClientRect().top
  return [...document.querySelectorAll('main > svg.ink path')].map((e) => Math.round(e.getBoundingClientRect().top - top))
})
const drag = async (p: Page, points: [number, number][]) => {
  const pad = (await p.getByTestId('pen-pad').boundingBox())!
  const [first, ...rest] = points.map(([x, y]) => [pad.x + x, pad.y + y] as const)
  await p.mouse.move(...first)
  await p.mouse.down()
  for (const at of rest) await p.mouse.move(...at, { steps: 8 })
  await p.mouse.up()
}
const line = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : undefined })
const formula = (id: string, latex: string, answer = false) => ({ type: 'formula', attrs: { id, latex, lines: 2, answer } })
const openWith = async (p: Page, content: any[], more: (d: any) => void = () => {}) => {
  await p.goto('/')
  const d: any = library(false)
  d.contents[0].text = { type: 'doc', content }
  d.contents[0].notes = []
  more(d)
  await restore(p, d)
  await button(p, 'Open Circuits').click()
  await button(p, 'Capacitors').click()
  await ready(p)
}

test('pen: draws, saves, moves with its line, erases and undoes', async ({ page }) => {
  await openWith(page, ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map(line))
  await page.keyboard.press('Alt+p')
  await expect(page.getByRole('toolbar', { name: 'Pen tools' })).toBeVisible()
  await drag(page, [[110, 190], [150, 175], [190, 195], [230, 180]])
  await expect(drawings(page)).toHaveCount(1)
  for (const [i, shape] of ['Line', 'Arrow', 'Box', 'Oval'].entries()) {
    await button(page, shape).click()
    await button(page, ['Red', 'Blue', 'Green', 'Brown'][i]).click()
    await drag(page, [[300 + i * 90, 170], [370 + i * 90, 230]])
  }
  await expect(drawings(page)).toHaveCount(5)
  await page.screenshot({ path: `${SHOTS}/pen.png` })
  await page.keyboard.press('Control+z')
  await expect(drawings(page)).toHaveCount(4)
  await button(page, 'Eraser').click()
  await drag(page, [[345, 175], [325, 225]]) // across the line
  await expect(drawings(page)).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect(drawings(page)).toHaveCount(4)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pen-pad')).toHaveCount(0)

  // Two lines more above it: down by two lines. Text written after it: no change.
  const before = await spots(page)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect.poll(() => spots(page)).toEqual(before.map((y) => y + 60))
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('More')
  expect(await spots(page)).toEqual(before.map((y) => y + 60))
  await saved(page)
  await page.reload()
  await ready(page)
  await expect.poll(() => spots(page)).toEqual(before.map((y) => y + 60))
  // And onto the next page
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Home')
  for (let i = 0; i < 31; i++) await page.keyboard.press('Enter')
  await expect.poll(async () => (await spots(page))[0]).toBeGreaterThan(1170)
  expect((await checkLines(page)).bad).toEqual([])
})

test('answers: mark, cover, look under one, and keep the marks', async ({ page }) => {
  await openWith(page, [line('The time constant is R times C.'), formula('f1', 'x^2', true), line('Last line.')])
  const p = editor(page).locator('p').first()
  await page.keyboard.press('Alt+h')
  await expect(page.locator('.covered')).toHaveCount(1) // the formula
  await page.locator('.formula').click()
  await expect(page.locator('.formula.shown')).toHaveCount(1)
  await expect(page.locator('math-field')).toHaveCount(0)
  await page.keyboard.press('Alt+h')
  await expect(page.locator('.covered, .shown')).toHaveCount(0)

  await p.click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  for (let i = 0; i < 9; i++) await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Alt+w')
  await expect(page.locator('.answer')).toHaveText('R times C')
  await saved(page)
  await page.reload()
  await ready(page)
  const lines = () => p.evaluate((e) => e.getBoundingClientRect().height)
  const tall = await lines()
  await tool(page, 'Hide the answers')
  await expect(page.locator('.covered')).toHaveCount(2)
  expect(await lines()).toBe(tall)
  await page.screenshot({ path: `${SHOTS}/answers.png` })
  await page.locator('span.covered').click()
  await expect(page.locator('span.shown')).toHaveText('R times C')
  await expect(page.locator('.covered')).toHaveCount(1)
  await button(page, 'Cover all again').click()
  await expect(page.locator('.covered')).toHaveCount(2)
  await button(page, 'Done').click()
  await expect(page.locator('.covered')).toHaveCount(0)
  // Taking the mark off again
  await page.locator('.answer').click()
  await page.waitForTimeout(300) // the editor ignores a jump to the very start just after a click
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Alt+w') // part of the line wasn't marked, so now all of it is
  await expect(page.locator('.answer')).toHaveText('The time constant is R times C.')
  await page.keyboard.press('Alt+w')
  await expect(page.locator('.answer')).toHaveCount(0)
})

test('outline: shows the headings and goes to them', async ({ page }) => {
  await open(page, 'long')
  const heads = page.locator('.outline button')
  await expect(heads.first()).toHaveText('Lecture 1: Try the paper')
  await expect(heads).toHaveCount(76)
  await heads.filter({ hasText: 'Topic 12:' }).click()
  await expect(editor(page).locator('h1', { hasText: 'Topic 12:' })).toBeInViewport()
  await page.keyboard.press('End')
  await page.keyboard.type(' again')
  await expect(heads.filter({ hasText: 'Topic 12:' })).toContainText('again')
  await page.screenshot({ path: `${SHOTS}/outline.png` })
  await button(page, 'Inductors').click()
  await expect(heads).toHaveCount(0)
})

test('revision sheet: every formula of the notebook, by lecture', async ({ page }) => {
  await openWith(page, [line('Start'), formula('a', 'i=C\\frac{dv}{dt}'), ...Array.from({ length: 40 }, () => line('More')), formula('b', 'E=mc^2')], (d) => {
    d.contents[1].text = { type: 'doc', content: [formula('c', 'v=L\\frac{di}{dt}'), line('')] }
  })
  await tool(page, 'Revision sheet')
  await expect(page.locator('.revision-sheet h3')).toHaveText(['Capacitors', 'Inductors'])
  await expect(page.locator('.revision-sheet b')).toHaveText(['form1.1', 'form1.2', 'form2.1'])
  await expect(page.locator('.revision-sheet .ML__latex')).toHaveCount(3)
  await page.screenshot({ path: `${SHOTS}/revision-sheet.png` })
  await page.evaluate(() => { window.print = () => {} })
  await button(page, 'Print or save as PDF').click()
  await expect(page.locator('.print')).toHaveCount(1)
  writeFileSync(`${SHOTS}/revision-sheet.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }))
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.print')).toHaveCount(0)
  await page.locator('.revision-sheet button', { hasText: 'form1.2' }).click()
  await expect(page.locator('.formula[data-id="b"]')).toBeInViewport()
})

/** Every piece of text, with its page and its place on that page. */
const places = (p: Page, print: boolean) => p.evaluate((print) => {
  const out: string[] = []
  const read = (root: Element, top: number, left: number, only?: number) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const r = document.createRange()
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.parentElement!.closest('.formula')) continue
      r.selectNodeContents(n)
      for (const b of r.getClientRects()) {
        if (b.width < 2) continue
        const middle = (b.top + b.bottom) / 2 - top
        const page = only ?? Math.floor(middle / 1170)
        const y = only === undefined ? middle - page * 1170 : middle
        if (y > 80 && y < 1060) out.push([page, Math.round(y / 3), Math.round((b.left - left) / 3), Math.round(b.width / 3)].join())
      }
    }
  }
  if (print) document.querySelectorAll('.print-page').forEach((s, i) => { const b = s.getBoundingClientRect(); const f = s.querySelector('.flow'); if (f) read(f, b.top, b.left, i) })
  else { const b = document.querySelector('.sheets')!.getBoundingClientRect(); read(document.querySelector('.ProseMirror')!, b.top, b.left) }
  return out.sort()
}, print)
const pdfPages = (b: Buffer) => b.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length

test('PDF: each sheet matches the page on screen', async ({ page }) => {
  const extra = [{ type: 'codeBlock', content: [{ type: 'text', text: Array.from({ length: 45 }, (_, i) => `line ${i}`).join('\n') }] }, formula('f', '\\int_0^1 x\\,dx'), line('The end')]
  await openWith(page, [...longText(6), ...extra], (d) => {
    d.contents[0].notes = [{ id: 'n', page: 1, x: 500, y: 300, w: 190, h: 170, tilt: -2, color: 0, z: 1, text: 'On page two', fix: 'tape' }]
    d.contents[0].ink = [{ id: 'i', kind: 'oval', color: 1, w: 3, page: 1, x: 120, y: 400, pts: [0, 0, 200, 60] }]
  })
  await settle(page)
  const pages = await pageCount(page)
  const screen = await places(page, false)
  await page.evaluate(() => { window.print = () => {} })
  await page.keyboard.press('Control+p')
  await page.screenshot({ path: `${SHOTS}/pdf-panel.png` })
  await button(page, 'Continue').click()
  await expect(page.locator('.print-page')).toHaveCount(pages)
  await expect(page).toHaveTitle('Circuits, Capacitors')
  await page.emulateMedia({ media: 'print' })
  expect(await places(page, true)).toEqual(screen)
  // Edge's PDFs drop lines of masked text, which the check above can't see.
  expect(await page.locator('.print pre').evaluateAll((all) => all.map((e) => getComputedStyle(e).maskImage))).toEqual(['none', 'none', 'none'])
  await page.emulateMedia({ media: null })
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
  writeFileSync(`${SHOTS}/lecture.pdf`, pdf)
  expect(pdfPages(pdf)).toBe(pages)
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.print')).toHaveCount(0)
  await expect(editor(page)).toBeVisible()

  // The whole notebook, plain
  await page.keyboard.press('Control+p')
  await page.getByText('Whole notebook').click()
  await page.getByText('Plain white').click()
  await button(page, 'Continue').click()
  await expect(page.locator('.plain-paper .print-page')).toHaveCount(pages + 1)
  writeFileSync(`${SHOTS}/notebook-plain.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }))
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await expect(page).toHaveTitle('Capacitors, Circuits')
})

const item = (p: Page, name: string) => p.locator('.menu button').filter({ has: p.locator('span', { hasText: new RegExp(`^${name}$`) }) })

test('right click: highlight, mark and hide an answer, copy and paste', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openWith(page, [line('Zero comes before the first one.'), line('Capacitance is measured in farads')])
  const p = editor(page).locator('p').nth(1)
  const words = () => page.evaluate(() => getSelection()!.toString())
  // Nothing selected: the browser's own menu, which corrects spelling
  await p.click({ button: 'right', position: { x: 60, y: 15 } })
  await expect(page.locator('.menu')).toHaveCount(0)
  // Select with a drag, as people do
  const at = await p.evaluate((e) => {
    const r = document.createRange()
    r.setStart(e.firstChild!, 27); r.setEnd(e.firstChild!, 33)
    const b = r.getBoundingClientRect()
    return { left: b.left, right: b.right, y: b.top + b.height / 2 }
  })
  await page.mouse.move(at.right + 1, at.y)
  await page.mouse.down()
  await page.mouse.move(at.left + 1, at.y, { steps: 6 })
  await page.mouse.up()
  expect(await words()).toBe('farads')
  const right = () => page.mouse.click((at.left + at.right) / 2, at.y, { button: 'right' })
  await right()
  await page.screenshot({ path: `${SHOTS}/right-click.png` })
  await item(page, 'Highlight').click()
  await expect(editor(page).locator('mark')).toHaveText('farads')
  await right()
  await expect(item(page, 'Hide all answers')).toBeDisabled()
  await item(page, 'Mark as an answer').click()
  await expect(page.locator('.answer')).toHaveText('farads')
  await right()
  await item(page, 'Hide all answers').click()
  await expect(page.locator('span.covered')).toHaveCount(1)
  await page.locator('span.covered').first().click({ button: 'right' })
  await item(page, 'Show all answers').click()
  await expect(page.locator('.covered')).toHaveCount(0)
  // A click on an answer picks all of it
  await editor(page).locator('p').first().click()
  await right()
  expect(await words()).toBe('farads')
  await item(page, 'Not an answer').click()
  await expect(page.locator('.answer')).toHaveCount(0)
  await right()
  await item(page, 'Copy').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Shift+Home')
  await right()
  await item(page, 'Paste').click()
  await expect(p).toHaveText('farads')
  await expect(p.locator('mark')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(p).toHaveText('Capacitance is measured in farads')
})

test('unwanted boxes: Esc, the bin and right click remove each kind', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openWith(page, [line('Before'), line(''), line('After')])
  const texts = () => editor(page).evaluate((e) => [...e.children].map((c) => c.className.split(' ')[0] || (c.tagName === 'P' ? c.textContent : c.tagName)))
  const kinds = [['m', '.formula', 'formula'], ['b', '.tableWrapper', 'table'], ['k', '.flow pre', 'code box']]
  for (const [key, box] of kinds) {
    await editor(page).locator('p').nth(1).click()
    await page.keyboard.press(`Alt+${key}`)
    await expect(page.locator(box)).toHaveCount(1)
    if (key === 'm') await expect(page.locator('math-field')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator(box)).toHaveCount(0)
    expect(await texts()).toEqual(['Before', '', 'After'])
    await page.keyboard.type('x') // the cursor is back on that line
    expect(await texts()).toEqual(['Before', 'x', 'After'])
    await page.keyboard.press('Backspace')
  }
  // Esc keeps a box with something in it. The bin removes it, and undo brings it back.
  for (const [key, box, name] of kinds) {
    await editor(page).locator('p').nth(1).click()
    await page.keyboard.press(`Alt+${key}`)
    if (key === 'm') await expect(page.locator('math-field')).toBeFocused()
    await page.keyboard.type('abc')
    await expect(button(page, `Delete this ${name}`)).toBeVisible() // without moving the mouse there
    if (key !== 'k') await page.screenshot({ path: `${SHOTS}/bin-${name}.png` })
    await page.keyboard.press('Escape')
    await expect(page.locator(box)).toHaveCount(1)
    await page.keyboard.press('Control+Home')
    await page.locator(box).hover()
    await button(page, `Delete this ${name}`).click()
    await expect(page.locator(box)).toHaveCount(0)
    await page.keyboard.press('Control+z')
    await expect(page.locator(box)).toHaveCount(1)
    await page.locator(key === 'b' ? '.flow th >> nth=0' : box).click({ button: 'right', position: { x: 40, y: 16 } })
    if (key === 'b') await page.screenshot({ path: `${SHOTS}/right-click-table.png` })
    await item(page, `Delete ${name}`).click()
    await expect(page.locator(box)).toHaveCount(0)
    await editor(page).locator('p').first().click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
  }
  // A picture, and copying one box with the mouse
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="tomato"/></svg>') })
  const photo = page.locator('.picture')
  await expect(photo).toHaveCount(1)
  await photo.click({ button: 'right' })
  await item(page, 'Copy').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Control+v')
  await expect(photo).toHaveCount(2)
  await photo.first().hover()
  await button(page, 'Delete this picture').click()
  await expect(photo).toHaveCount(1)
  await photo.click({ button: 'right' })
  await item(page, 'Delete picture').click()
  await expect(photo).toHaveCount(0)
  // A sticky note nobody wrote on
  await page.keyboard.press('Alt+n')
  await expect(page.locator('.note textarea')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.note')).toHaveCount(0)
})

test('print: all, the current page, or chosen pages', async ({ page }) => {
  await openWith(page, longText(6))
  await settle(page)
  const pages = await pageCount(page)
  expect(pages).toBeGreaterThan(5)
  await page.evaluate(() => { window.print = () => {}; scrollTo(0, 2 * 1170 + 300) })
  const numbers = page.locator('.print-page .page > span')
  const print = async (choose: () => Promise<void>) => {
    await page.keyboard.press('Control+p')
    await choose()
    await button(page, 'Continue').click()
  }
  const over = () => page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await print(async () => { await page.getByText('Current page').click() })
  await expect(numbers).toHaveText(['3'])
  await expect(page).toHaveTitle('Circuits, Capacitors (page 3)')
  await over()
  const box = page.getByLabel('Pages to print')
  await print(async () => { await box.fill('1-99') })
  await expect(page.getByRole('alert')).toContainText(`choose from 1 to ${pages}`)
  await box.fill('two')
  await button(page, 'Continue').click()
  await expect(page.getByRole('alert')).toContainText('1-3, 5')
  await box.fill('5, 1-2')
  await page.screenshot({ path: `${SHOTS}/print-panel.png` })
  await box.press('Enter')
  await expect(numbers).toHaveText(['1', '2', '5'])
  expect(pdfPages(await page.pdf({ preferCSSPageSize: true, printBackground: true }))).toBe(3)
  await over()
})

test('shortcuts: the Help menu lists them all, and the listed ones work', async ({ page }) => {
  await openWith(page, [line('Some words'), line('')])
  // The bar keeps its two rows, also at its fullest
  await editor(page).locator('p').nth(1).click()
  await page.keyboard.press('Alt+b')
  await expect(page.locator('.flow td')).toHaveCount(6)
  expect((await page.locator('.toolbar').boundingBox())!.height).toBeLessThan(95)
  await button(page, 'Help').click()
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
  const all = (await page.locator('.shortcuts kbd').allTextContents()).join(' | ')
  for (const [, key] of readFileSync('src/StickyNote.tsx', 'utf8').matchAll(/keys: '(Alt[^']+)'/g)) expect(all).toContain(key)
  for (const [, key] of readFileSync('src/Notebook.tsx', 'utf8').matchAll(/keys: '((?:Alt|Ctrl)[^']+)'/g)) expect(all).toContain(key)
  await page.screenshot({ path: `${SHOTS}/shortcuts.png` })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+/')
  await expect(page.locator('.shortcuts')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.shortcuts')).toHaveCount(0)

  const first = editor(page).locator('> *').first()
  await first.click()
  await page.keyboard.press('End')
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
  for (const [keys, tag] of [['b', 'strong'], ['i', 'em'], ['u', 'u'], ['Shift+s', 's'], ['Shift+h', 'mark']]) {
    await page.keyboard.press(`Control+${keys}`)
    await expect(first.locator(tag)).toHaveText('words')
  }
  for (const n of [1, 2, 3]) {
    await page.keyboard.press(`Control+Alt+${n}`)
    await expect(editor(page).locator(`h${n}`)).toHaveCount(1)
  }
  await page.keyboard.press('Control+Alt+0')
  await expect(editor(page).locator('h1, h2, h3')).toHaveCount(0)
  for (const [n, list] of [[7, 'ol'], [8, 'ul:not([data-type])'], [9, 'ul[data-type="taskList"]']]) {
    await page.keyboard.press(`Control+Shift+Digit${n}`)
    await expect(editor(page).locator(`${list}`)).toHaveCount(1)
  }
  await page.keyboard.press('Control+Enter')
  await expect(editor(page).locator('li[data-checked="true"]')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+Digit9')
  await page.keyboard.press('End')
  for (const [typed, made] of [['# ', 'h1'], ['- ', 'ul:not([data-type])'], ['1. ', 'ol'], ['[ ] ', 'ul[data-type="taskList"]']]) {
    await page.keyboard.press('Enter')
    await page.keyboard.type(typed)
    await expect(editor(page).locator(made)).toHaveCount(1)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Control+Alt+0')
  }
})

test('alignment: menu, shortcuts, Enter, checkboxes, tables, page ends, reload and PDF', async ({ page }) => {
  await openWith(page, [line('Title'), line('A checkbox'), ...Array.from({ length: 40 }, (_, i) => line(`Line ${i} `.repeat(14).trim()))])
  const side = (n: number) => editor(page).locator('p, h1').nth(n).evaluate((e) => getComputedStyle(e).textAlign.replace('start', 'left'))
  await editor(page).locator('p').first().click()
  await button(page, 'Align: Left').click()
  await item(page, 'Center').click()
  await expect(button(page, 'Align: Center')).toBeVisible()
  await page.keyboard.press('Control+Alt+1') // turning it into a heading keeps it centered
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Second title')
  expect([await side(0), await side(1), await side(2)]).toEqual(['center', 'center', 'left'])
  // A centered checkbox moves with its words, and can still be ticked
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Control+Shift+Digit9')
  await page.keyboard.press('Control+Shift+e')
  const words = await editor(page).locator('li p').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 } })
  await page.mouse.click(words.x - 20, words.y)
  await expect(editor(page).locator('li[data-checked="true"]')).toHaveCount(1)
  // Everything at once, over two pages: still on the rules and off the page gap
  await page.keyboard.press('Control+a')
  for (const [key, want] of [['r', 'right'], ['e', 'center']]) {
    await page.keyboard.press(`Control+Shift+${key}`)
    await settle(page)
    expect(await side(20)).toBe(want)
    await expect(button(page, `Align: ${want[0].toUpperCase()}${want.slice(1)}`)).toBeEnabled()
    expect((await checkLines(page)).bad).toEqual([])
  }
  await page.evaluate(() => scrollTo(0, 0))
  await page.screenshot({ path: `${SHOTS}/align.png` })
  await saved(page)
  await page.reload()
  await ready(page)
  await settle(page)
  expect(await side(20)).toBe('center')
  const screen = await places(page, false)
  await page.evaluate(() => { window.print = () => {} })
  await page.keyboard.press('Control+p')
  await button(page, 'Continue').click()
  await expect(page.locator('.print')).toHaveCount(1)
  await page.emulateMedia({ media: 'print' })
  expect(await places(page, true)).toEqual(screen)
  await page.emulateMedia({ media: null })
  await expect(async () => { // the print window needs a moment to open before it can close
    await page.evaluate(() => dispatchEvent(new Event('afterprint')))
    expect(await page.locator('.print').count()).toBe(0)
  }).toPass()
  // One table cell
  await editor(page).locator('p').last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+l')
  await page.keyboard.press('Alt+b')
  await page.keyboard.type('Cell')
  await page.keyboard.press('Control+Shift+r')
  expect(await editor(page).locator('th p').evaluateAll((all) => all.map((e) => getComputedStyle(e).textAlign))).toEqual(['right', 'left', 'left'])
  // Text from Google Docs and Word brings its alignment
  await page.keyboard.press('Control+End')
  await expect.poll(() => page.evaluate(() => !!getSelection()!.anchorNode!.parentElement!.closest('table'))).toBe(false)
  await page.waitForTimeout(100)
  await editor(page).evaluate((e) => {
    const data = new DataTransfer()
    data.setData('text/html', '<p style="text-align:center">From Docs</p><p align="right">From Word</p><p style="text-align:justify">From a site</p>')
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  for (const [text, want] of [['From Docs', 'center'], ['From Word', 'right'], ['From a site', 'left']])
    expect(await editor(page).locator('p', { hasText: text }).evaluate((e) => getComputedStyle(e).textAlign.replace('start', 'left'))).toBe(want)
})

test('right click: bold, italic and underline', async ({ page }) => {
  await openWith(page, [line('Word')])
  const p = editor(page).locator('p').first()
  await p.dblclick({ position: { x: 20, y: 15 } })
  for (const [name, tag] of [['Bold', 'strong'], ['Italic', 'em'], ['Underline', 'u']]) {
    await p.click({ button: 'right', position: { x: 20, y: 15 } })
    await item(page, name).click()
    await expect(p.locator(tag)).toHaveText('Word')
    await p.click({ button: 'right', position: { x: 20, y: 15 } })
    await item(page, `Remove ${name.toLowerCase()}`).click()
    await expect(p.locator(tag)).toHaveCount(0)
  }
})
