import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { checkLines, editor, open, pageCount, ready, restore, saved, settle, SHOTS } from './helpers'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const words = (text: string) => ({ type: 'text', text })
const math = (latex: string, ...marks: string[]) => ({ type: 'mathInline', attrs: { latex }, ...(marks.length && { marks: marks.map((type) => ({ type })) }) })
const par = (...content: unknown[]) => ({ type: 'paragraph', content })
async function write(p: Page, content: unknown[]) {
  const data = library(false)
  data.contents[0] = { ...data.contents[0], text: { type: 'doc', content } as any, notes: [] }
  await p.goto('/')
  await restore(p, data)
  await button(p, 'Open Circuits').click()
  await button(p, 'Capacitors').click()
  await ready(p)
}
const small = (p: Page) => editor(p).locator('.math-in')
const field = (p: Page) => p.locator('.math-in math-field')
/** Every line of text is one line tall, whatever stands in it. */
const heights = (p: Page) => editor(p).locator('p').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height / 30))

test('a formula in a sentence: write, go on, change, cancel, delete, undo', async ({ page }) => {
  await write(page, [par(words('The value'))])
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' of ')
  await page.keyboard.press('Alt+=')
  await expect(field(page)).toBeFocused()
  await expect(page.locator('.symbols')).toBeVisible()
  await page.keyboard.type('x^2')
  await page.screenshot({ path: `${SHOTS}/inline-writing.png` })
  await page.keyboard.press('Enter')
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type(' is small')
  await expect(small(page)).toHaveCount(1)
  await expect(editor(page).locator('p').first()).toContainText('is small')
  await expect(page.locator('.symbols')).toHaveCount(0)
  expect((await heights(page))[0]).toBe(1)
  // Click to change it, and leave with the arrow
  await small(page).click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type('+1')
  await page.keyboard.press('ArrowRight')
  await expect(field(page)).toHaveCount(0)
  await saved(page)
  await page.reload()
  await ready(page)
  await expect(small(page).locator('.ML__latex')).toContainText('x2+1')
  // An empty one goes away again
  await editor(page).locator('p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Alt+=')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(small(page)).toHaveCount(1)
  await page.keyboard.type('!')
  await expect(editor(page).locator('p').first()).toContainText('is small!')
  // It is deleted like a letter, by the menu too, and undo brings it back
  await small(page).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete formula' }).click()
  await expect(small(page)).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(small(page)).toHaveCount(1)
  // From the menu, also in a table; not in code
  await page.keyboard.press('Alt+b')
  await button(page, 'Insert').click()
  await page.getByRole('menuitem', { name: 'Formula in a sentence' }).click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('y')
  await page.keyboard.press('Enter')
  await expect(editor(page).locator('th .math-in')).toHaveCount(1)
  await small(page).last().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Edit formula' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Alt+k')
  await page.keyboard.press('Alt+=')
  await expect(page.locator('.toast')).toContainText("can't go here")
})

test('tall and long ones never push the lines apart, on many pages, in every size', async ({ page }) => {
  const tall = '\\frac{\\frac{a}{b}}{\\frac{c}{d}}+\\sum_{i=1}^{n}\\int_0^\\infty x\\,dx'
  const text = ' and some more words to fill the line with until it has to go on below'
  const lines = Array.from({ length: 60 }, (_, i) => par(words(`Line ${i}: `), math('\\Delta H=\\frac{q}{n}'), words(text), math(tall), words(text), math('x^2')))
  await write(page, [{ type: 'heading', attrs: { level: 1 }, content: [words('About '), math('\\Delta G')] }, ...lines])
  await expect(small(page).last().locator('.ML__latex')).toBeVisible()
  for (const size of ['medium', 'small', 'large']) {
    await page.getByLabel('Text size').selectOption(size)
    await page.waitForFunction((k) => document.documentElement.dataset.ready === k, `patrick-${size}`)
    await settle(page)
    for (const h of await heights(page)) expect(Math.abs(h - Math.round(h))).toBeLessThan(0.02)
    const r = await page.evaluate(() => {
      const top = document.querySelector('.sheets')!.getBoundingClientRect().top
      // Each formula has to lie inside a page's writing area
      return [...document.querySelectorAll('.math-in')].filter((m) => { const y = (m.getBoundingClientRect().top + m.getBoundingClientRect().bottom) / 2 - top; const at = y % 1170; return at < 88 || at > 1055 }).length
    })
    expect(r).toBe(0)
    // None reaches into the line below: the bottom stays within 10 px of the line of writing
    const deep = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.math-in')].map((m) => m.firstElementChild!.getBoundingClientRect().bottom - m.querySelector('.ML__strut')!.getBoundingClientRect().bottom)))
    expect(deep).toBeLessThan(12)
  }
  // The number of pages follows once the formulas are drawn
  const need = () => page.evaluate(() => Math.floor((document.querySelector('.ProseMirror')!.lastElementChild!.getBoundingClientRect().bottom - document.querySelector('.sheets')!.getBoundingClientRect().top - 95) / 1170) + 1)
  await expect.poll(async () => (await pageCount(page)) - (await need())).toBe(0)
  await page.evaluate(() => scrollTo(0, 0))
  await page.screenshot({ path: `${SHOTS}/inline-many.png` })
})

test('formulas in a sentence: find and replace, hidden answers, copy, PDF', async ({ page }) => {
  await write(page, [par(words('V is '), math('V=IR'), words(' and V')), par(words('Next '), math('q=mc\\Delta T'))])
  await expect(small(page).last().locator('.ML__latex')).toBeVisible()
  await editor(page).locator('p').last().click()
  await page.keyboard.press('Control+h')
  await page.getByLabel('Match capital letters').check()
  await page.getByLabel('Find', { exact: true }).fill('V')
  await expect(page.locator('.find-bar [role=status]')).toContainText('of 3')
  await page.getByLabel('Replace with').fill('U')
  await button(page, 'Replace all').click()
  await expect(small(page).first()).toContainText('U=IR')
  await expect(editor(page).locator('p').first()).toContainText('and U')
  await page.keyboard.press('Escape')
  await expect(page.locator('.find-bar')).toHaveCount(0)
  // An answer: marked while writing on it, then with the sentence around it
  await small(page).first().click()
  await page.keyboard.press('Alt+w')
  await page.keyboard.press('Escape')
  await expect(editor(page).locator('.answer .math-in, .math-in.answer')).toHaveCount(1)
  await page.keyboard.press('Alt+h')
  const strip = editor(page).locator('.covered')
  await expect(strip).toHaveCount(1)
  await strip.hover()
  expect(await strip.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('gradient') // the tape, also under the mouse
  await page.screenshot({ path: `${SHOTS}/inline-covered.png` })
  await strip.click()
  await expect(strip).toHaveCount(0)
  await expect(field(page)).toHaveCount(0) // looking doesn't open it for writing
  await button(page, 'Done').click()
  // Copied and pasted, it stays a formula
  await editor(page).locator('p').last().click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.waitForTimeout(300)
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+v')
  await expect(small(page)).toHaveCount(4)
  expect((await checkLines(page)).lines).toBeGreaterThan(4)
  await saved(page)
  await page.evaluate(() => { window.print = () => {} })
  await page.keyboard.press('Control+p')
  await button(page, 'Continue').click()
  await expect(page.locator('.print .math-in .ML__latex')).toHaveCount(4)
  writeFileSync(`${SHOTS}/inline.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }))
})

test('notes with formulas in sentences open on many', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').last().click()
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Alt+=')
    await expect(field(page)).toBeFocused()
    await page.keyboard.type('a/b')
    await page.keyboard.press('Enter')
    await page.keyboard.type(' ')
  }
  await expect(small(page)).toHaveCount(3)
  expect((await heights(page)).every((h) => Number.isInteger(Math.round(h * 100) / 100))).toBe(true)
})
