import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { checkLines, editor, open, pageCount, ready, restore, saved, settle, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const insert = async (p: Page, item: string) => {
  await settle(p) // a menu closes when the page scrolls
  await button(p, 'Insert').click()
  await p.locator('.menu').getByText(item, { exact: true }).click()
}
const labels = (p: Page) => p.locator('.formula-label').allTextContents()
/** Every box starts on a rule, is a whole number of lines tall, and lies inside one page's writing area. */
const badBoxes = (p: Page) =>
  p.evaluate(() => {
    const top = document.querySelector('.flow')!.getBoundingClientRect().top
    return [...document.querySelectorAll('.formula, .picture, .flow tr')].flatMap((e) => {
      const b = e.getBoundingClientRect()
      const from = b.top - top
      const inPage = ((from % 1170) + 1170) % 1170
      const off = (v: number) => Math.abs(v - Math.round(v / 30) * 30)
      return off(from) > 0.6 || off(b.height) > 0.6 || inPage + b.height > 960.6 ? [`${e.className || e.tagName} at ${from} tall ${b.height}`] : []
    })
  })
const writeFormula = async (p: Page, keys: string) => {
  await p.keyboard.press('Alt+m')
  await expect(p.locator('math-field')).toBeFocused()
  await p.keyboard.type(keys)
  await p.waitForTimeout(150)
  const box = (await p.locator('.formula.writing').boundingBox())!
  expect(box.y, 'the box being written on stays in view').toBeGreaterThan(40)
  expect(box.y + box.height).toBeLessThan(768)
  await p.keyboard.press('Enter')
  await expect(p.locator('math-field')).toHaveCount(0)
}

/** The sample note would cover what these tests click on. */
const withoutNote = async (p: Page) => {
  await p.locator('.note').hover()
  await p.keyboard.press('Alt+Delete')
  await expect(p.locator('.note')).toHaveCount(0)
}

test('formulas: write, number, mention, renumber, reload', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').nth(0).click()
  await page.keyboard.press('End')
  await writeFormula(page, 'V=IR')
  await page.keyboard.type('Between ')
  await writeFormula(page, 'x/2')
  expect(await labels(page)).toEqual(['form1.1', 'form1.2'])
  await page.keyboard.type('As form1.2 shows')
  await expect(page.locator('.form-ref')).toHaveText('form1.2')

  // A new one above moves every number, and the mention follows.
  await editor(page).locator('h1').click()
  await page.keyboard.press('End')
  await writeFormula(page, 'E=mc^2')
  expect(await labels(page)).toEqual(['form1.1', 'form1.2', 'form1.3'])
  await expect(page.locator('.form-ref')).toHaveText('form1.3')
  await expect(page.locator('.formula-math .ML__frac-line')).toHaveCount(1)
  await expect.poll(() => badBoxes(page)).toEqual([])
  expect((await checkLines(page)).bad).toEqual([])
  await page.locator('.form-ref').click()
  await expect(page.locator('.formula.found')).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/formulas.png` })

  await saved(page)
  await page.reload()
  await ready(page)
  expect(await labels(page)).toEqual(['form1.1', 'form1.2', 'form1.3'])
  await expect(page.locator('.formula-math .ML__frac-line')).toHaveCount(1)

  // From another lecture: numbered by its own lecture, picked from a list, and jumps back.
  await button(page, 'Inductors').click()
  await ready(page)
  await expect(editor(page)).toContainText('inductor')
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await writeFormula(page, 'L')
  expect(await labels(page)).toEqual(['form2.1'])
  await page.keyboard.press('Alt+r')
  await expect(page.locator('.formula-list button')).toHaveCount(4)
  await page.screenshot({ path: `${SHOTS}/formula-picker.png` })
  await page.locator('.formula-list button').nth(2).click()
  await expect(page.locator('.form-ref')).toHaveText('form1.3')
  await page.locator('.form-ref').click()
  await expect(editor(page)).toContainText('Lecture 1')
  await expect(page.locator('.formula.found .formula-label')).toHaveText('form1.3')
})

test('formulas: undo, delete, copies get their own number', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  // Typing and pressing Enter without any pause loses nothing
  await page.keyboard.press('Alt+m')
  await expect(page.locator('math-field')).toBeFocused()
  await page.keyboard.type('a/b')
  await page.keyboard.press('Enter')
  await expect(page.locator('.formula-math .ML__frac-line')).toHaveCount(1)
  await page.keyboard.type('See form1.1 here')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Control+v')
  await expect.poll(() => labels(page)).toEqual(['form1.1', 'form1.2'])
  await page.keyboard.press('Control+z')
  await expect.poll(() => labels(page)).toEqual(['form1.1'])
  await page.locator('.formula-math').click()
  await expect(page.locator('math-field')).toBeFocused()
  for (let i = 0; i < 8; i++) await page.keyboard.press('Backspace')
  await expect(page.locator('.formula')).toHaveCount(0)
  await expect(page.locator('.form-ref')).toHaveClass(/lost/)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.formula')).toHaveCount(1)
})

test('formulas: the symbol buttons work with the mouse', async ({ page }) => {
  await open(page)
  await withoutNote(page)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Alt+m')
  await expect(page.locator('math-field')).toBeFocused()
  await page.keyboard.type('y=x')
  await page.locator('.symbols').getByLabel('Power').click()
  await page.keyboard.type('2+') // a power ends by itself after one digit
  await page.locator('.symbols').getByLabel('Square root').click()
  await page.keyboard.type('3')
  await page.keyboard.press('ArrowRight')
  await page.locator('.symbols').getByLabel('omega', { exact: true }).click()
  await page.screenshot({ path: `${SHOTS}/symbols.png` })
  expect((await page.locator('math-field').evaluate((f: any) => f.value)).replace(/[{}\s]/g, '')).toBe('y=x^2+\\sqrt3\\omega')
  await editor(page).locator('h1').click() // clicking away finishes it
  await expect(page.locator('.symbols')).toHaveCount(0)
  await expect(page.locator('.formula-math .ML__sqrt-sign')).toHaveCount(1)
})

test('pictures: add, paste, resize, reload, and travel inside a backup', async ({ page, browser }) => {
  await open(page)
  await withoutNote(page)
  const shot = await page.screenshot()
  await editor(page).locator('p').first().click()
  await page.getByLabel('Picture file').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: shot }, { name: 'b.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect width="300" height="100" fill="tomato"/></svg>') }])
  await expect(page.locator('.photo img')).toHaveCount(2)
  await editor(page).evaluate(async (e) => {
    const c = Object.assign(document.createElement('canvas'), { width: 200, height: 150 })
    c.getContext('2d')!.fillRect(20, 20, 90, 90)
    const data = new DataTransfer()
    data.items.add(new File([await new Promise<Blob>((r) => c.toBlob((b) => r(b!)))], 'x.png', { type: 'image/png' }))
    data.setData('text/html', '<img src="https://example.com/x.png">')
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.photo img')).toHaveCount(3)
  await expect.poll(() => badBoxes(page)).toEqual([])
  const first = page.locator('.photo').first()
  await first.hover()
  const before = (await first.boundingBox())!
  await page.mouse.move(before.x + before.width - 5, before.y + before.height - 5)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width - 65, before.y + before.height - 30, { steps: 5 })
  await page.mouse.up()
  const after = (await first.boundingBox())!
  expect(after.width).toBeCloseTo(before.width - 120, -1)
  expect(await badBoxes(page)).toEqual([])
  await page.screenshot({ path: `${SHOTS}/pictures.png` })
  await page.getByLabel('Picture file').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('nope') })
  await expect(page.getByText("can't be read")).toBeVisible()

  await saved(page)
  await page.reload()
  await ready(page)
  await expect.poll(() => page.locator('.photo img').evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0) && all.length)).toBe(3)
  await button(page, 'Settings').click()
  const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Back up everything').click()])
  const other = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage()
  await other.goto('/')
  await restore(other, readFileSync(await file.path(), 'utf8'))
  await button(other, 'Open Circuits').click()
  await button(other, 'Capacitors').click()
  await expect.poll(() => other.locator('.photo img').evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0) && all.length)).toBe(3)
  await other.context().close()
})

test('code: splits across pages, keeps empty lines, and is searchable', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Alt+k')
  await expect(page.locator('.flow pre')).toHaveCount(1)
  await page.keyboard.type('def f(x):')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.type('return x')
  expect(await page.locator('.flow pre').innerText()).toContain('def f(x):\n  return x')
  await page.keyboard.insertText('\n' + Array.from({ length: 70 }, (_, i) => (i % 3 ? `line ${i}` : '')).join('\n'))
  await settle(page)
  await expect.poll(() => pageCount(page)).toBe(3)
  const { bad } = await checkLines(page)
  expect(bad).toEqual([])
  // No line, empty or not, may sit in the gap between two pages.
  const inGap = await page.locator('.flow pre code').evaluate((code) => {
    const top = document.querySelector('.flow')!.getBoundingClientRect().top
    const r = document.createRange()
    let count = 0
    const walk = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      for (let i = 0; i < n.textContent!.length; i++) {
        r.setStart(n, i); r.setEnd(n, i + 1)
        const y = (r.getBoundingClientRect().top - top + 5) % 1170
        if (y > 965) count++
      }
    return count
  })
  expect(inGap).toBe(0)
  await page.evaluate(() => scrollTo(0, 640))
  await settle(page)
  await page.screenshot({ path: `${SHOTS}/code-split.png` })
  // A new line at the end can be typed on
  await page.keyboard.press('Enter')
  await page.keyboard.type('the_end')
  expect(await page.locator('.flow pre').innerText()).toMatch(/line 68\n?.*\nthe_end$/s)
  await page.keyboard.press('Control+Shift+f')
  await page.getByLabel('Search for').fill('line 52')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('line 52')
})

test('tables: write with Tab, change rows and columns, continue on the next page', async ({ page }) => {
  await open(page)
  await withoutNote(page)
  await editor(page).locator('p').last().click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await insert(page, 'Table')
  for (const w of ['Part', 'Unit', 'Symbol', 'Resistor', 'ohm', 'R']) {
    await page.keyboard.type(w)
    await page.keyboard.press('Tab')
  }
  await expect(page.locator('.flow tr').nth(1)).toHaveText('ResistorohmR')
  expect((await checkLines(page)).bad).toEqual([])
  const tool = async (item: string) => {
    await page.locator('.toolbar').getByRole('button', { name: 'Table' }).click()
    await page.locator('.menu').getByText(item).click()
  }
  await tool('Add column')
  await expect(page.locator('.flow tr').first().locator('th')).toHaveCount(4)
  await tool('Delete this column')
  await tool('Add row')
  await expect(page.locator('.flow tr')).toHaveCount(4)
  await page.keyboard.type('A longer answer that needs more than a single line in this small cell')
  await page.screenshot({ path: `${SHOTS}/table.png` })
  // Tab in the last cell adds a row
  await editor(page).locator('td').last().click()
  for (let i = 0; i < 34 * 3; i++) await page.keyboard.press('Tab')
  await expect.poll(() => pageCount(page)).toBeGreaterThan(1)
  await expect.poll(() => badBoxes(page)).toEqual([])
  expect((await checkLines(page)).bad).toEqual([])
  await tool('Delete table')
  await expect(page.locator('.flow table')).toHaveCount(0)
  await expect.poll(() => pageCount(page)).toBe(1)
})

test('all four together, in each look', async ({ page }) => {
  await open(page, 'sample')
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await writeFormula(page, 'i=C(dv)/(dt)')
  await page.keyboard.type('Use form1.1 for the lab.')
  await page.keyboard.press('Enter')
  await insert(page, 'Code')
  await page.keyboard.type('tau = R * C\nprint(tau)  # seconds')
  await page.keyboard.press('Control+Enter')
  await page.keyboard.press('ArrowDown')
  await insert(page, 'Table')
  await page.keyboard.type('Time')
  for (const w of ['Voltage', 'Current', '0', '0 V', 'largest', '5 RC', 'full', 'none']) { await page.keyboard.press('Tab'); await page.keyboard.type(w) }
  await expect.poll(() => badBoxes(page)).toEqual([])
  for (const look of ['Oak desk', 'Lamplight', 'Linen']) {
    await button(page, 'Settings').click()
    await button(page, look).click()
    await button(page, 'Close').click()
    await page.evaluate(() => scrollTo(0, 60))
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${SHOTS}/blocks-${look.split(' ')[0].toLowerCase()}.png` })
  }
})
