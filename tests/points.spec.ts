import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { editor, ready, restore, saved, SHOTS } from './helpers'
import { moveSpans, replaceSpans, toggleSpan } from '../src/points'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const t = (text: string, ...marks: string[]) => ({ type: 'text', text, ...(marks.length && { marks: marks.map((type) => ({ type })) }) })
const par = (...content: unknown[]) => ({ type: 'paragraph', content })
async function start(p: Page, content: unknown[], more: (d: any) => void = () => {}) {
  const d = library(false) as any
  d.contents[0] = { ...d.contents[0], text: { type: 'doc', content }, notes: [] }
  more(d)
  await p.goto('/')
  await restore(p, d)
  await button(p, 'Open Circuits').click()
  await button(p, 'Capacitors').click()
  await ready(p)
}
/** Drags the mouse over these words, as a person does. */
async function drag(p: Page, words: string) {
  const [from, to] = await p.evaluate((w) => {
    const walk = document.createTreeWalker(document.querySelector('.ProseMirror')!, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.textContent!.indexOf(w)
      if (i < 0) continue
      const r = document.createRange()
      r.setStart(n, i); r.setEnd(n, i + w.length)
      const b = r.getBoundingClientRect()
      return [[b.left + 1, b.top + b.height / 2], [b.right - 1, b.top + b.height / 2]]
    }
    throw new Error(`no ${w}`)
  }, words)
  await p.mouse.move(from[0], from[1])
  await p.mouse.down()
  await p.mouse.move(to[0], to[1], { steps: 6 })
  await p.mouse.up()
  await expect.poll(() => p.evaluate(() => getSelection()!.toString())).toBe(words)
  return [(from[0] + to[0]) / 2, from[1]] as const
}
const rows = (p: Page) => p.locator('.revision-sheet button')

test('a notebook of facts: add sentences with a right click, see them, go to them, take one off', async ({ page }) => {
  await start(page, [par(t('Some background first.')), par(t('The French Revolution began in 1789.'), t(' It ended in 1799.')), ...Array.from({ length: 45 }, () => par(t('More'))), par(t('Napoleon took power.'))])
  await page.keyboard.press('Alt+g')
  await expect(page.getByText('Nothing here yet')).toBeVisible()
  await page.keyboard.press('Escape')
  const at = await drag(page, 'The French Revolution began in 1789.')
  await page.mouse.click(at[0], at[1], { button: 'right' })
  await page.screenshot({ path: `${SHOTS}/point-menu.png` })
  await page.getByRole('menuitem', { name: 'Add to revision sheet' }).click()
  await expect(editor(page).locator('.point')).toHaveText('The French Revolution began in 1789.')
  await page.locator('.toast').getByText('Open it').click()
  await expect(rows(page)).toHaveText(['★The French Revolution began in 1789.'])
  await page.keyboard.press('Escape')
  // With the keys, further down
  await editor(page).locator('p', { hasText: 'Napoleon' }).click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.press('Alt+Shift+g')
  await expect(editor(page).locator('.point')).toHaveCount(2)
  // It follows later changes, and words typed after it stay out
  await page.keyboard.press('End')
  await page.keyboard.type(' Later.')
  await expect(editor(page).locator('.point').last()).toHaveText('Napoleon took power.')
  await page.evaluate(() => scrollTo(0, 0))
  await saved(page)
  await page.reload()
  await ready(page)
  await button(page, 'Tools').click()
  await page.locator('.menu').getByText('Revision sheet', { exact: true }).click()
  await expect(rows(page)).toHaveCount(2)
  await rows(page).last().click()
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Napoleon took power.')
  await expect(editor(page).locator('.point').last()).toBeInViewport()
  // A right click on it is enough to take it off
  await editor(page).locator('.point').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Take off revision sheet' }).click()
  await expect(editor(page).locator('.point')).toHaveCount(1)
  await page.keyboard.press('Control+z')
  await expect(editor(page).locator('.point')).toHaveCount(2)
  // Nothing selected
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Alt+Shift+g')
  await expect(page.locator('.toast')).toContainText('First select what you want')
})

test('points and formulas together: order, looks, other lectures, hidden answers, PDF', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await start(page, [
    { type: 'heading', attrs: { level: 1 }, content: [t('Energy')] },
    par(t('Work is '), t('path dependent', 'bold', 'point'), t(' ', 'point'), t('always', 'italic', 'point'), t('. '), t(' ', 'point')),
    { type: 'formula', attrs: { id: 'a', latex: '\\Delta U=q+w', lines: 2 } },
    { type: 'bulletList', content: [{ type: 'listItem', content: [par(t('At constant pressure ', 'point'), { type: 'mathInline', attrs: { latex: 'q=\\Delta H' }, marks: [{ type: 'point' }] })] }] },
    par(t('Secret', 'point', 'answer')),
  ], (d) => { d.contents[1].text = { type: 'doc', content: [par(t('From the next lecture', 'point'))] } })
  await page.keyboard.press('Alt+g')
  await expect(page.locator('.revision-sheet h3')).toHaveText(['Capacitors', 'Inductors'])
  await expect(rows(page).locator('b')).toHaveText(['★', 'form1.1', '★', '★', '★'])
  await expect(rows(page).first()).toContainText('path dependent always')
  await expect(rows(page).first().locator('strong')).toHaveText('path dependent')
  await expect(page.locator('.revision-sheet .ML__latex')).toHaveCount(2)
  await page.screenshot({ path: `${SHOTS}/revision-mixed.png` })
  await page.evaluate(() => { window.print = () => {} })
  await button(page, 'Print or save as PDF').click()
  await expect(page.locator('.print')).toHaveCount(1)
  writeFileSync(`${SHOTS}/revision-mixed.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }))
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await rows(page).last().click()
  await expect(editor(page)).toHaveText('From the next lecture')
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('From the next lecture')
  await button(page, 'Capacitors').click()
  await expect(editor(page)).toContainText('Energy')
  await page.keyboard.press('Alt+h')
  await expect(editor(page).locator('.covered')).toHaveText('Secret')
  expect(await editor(page).locator('.point').last().evaluate((e) => getComputedStyle(e).textDecorationColor)).toMatch(/, 0\)$|transparent/)
  await page.screenshot({ path: `${SHOTS}/points-page.png` })
  // Marking doesn't push the lines apart
  for (const h of await editor(page).locator('p').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) expect(h % 30).toBe(0)
  expect(errors).toEqual([])
})

test('parts of a note stay on their words while the note changes', () => {
  const text = 'one two three'
  const moved = (next: string, cursor: number, spans: [number, number][] = [[4, 7]]) => (moveSpans(spans, text, next, cursor) ?? []).map(([a, b]) => next.slice(a, b))
  expect(moved('zero one two three', 5)).toEqual(['two']) // before it
  expect(moved('one two three four', 18)).toEqual(['two']) // after it
  expect(moved('one two! three', 8)).toEqual(['two']) // right after it
  expect(moved('one big two three', 8)).toEqual(['two']) // right before it
  expect(moved('one tw-o three', 7)).toEqual(['tw-o']) // inside it
  expect(moved('one three', 4)).toEqual([]) // it is gone, although the next word starts with the same letter
  expect(moved('one 2 three', 5)).toEqual(['2']) // written over
  expect(moved('', 0)).toEqual([])
  expect(moved('one two three four', 18, [[0, 13]])).toEqual(['one two three four']) // the whole note stays whole
  expect(replaceSpans([[4, 7]], [{ start: 0, end: 3 }, { start: 4, end: 7 }], 5, 13)).toEqual([[6, 11]])
  expect(toggleSpan([[0, 3]], 2, 7)).toEqual([[0, 7]])
  expect(toggleSpan([[0, 13]], 4, 7)).toEqual([[0, 4], [7, 13]])
  expect(toggleSpan([[4, 7]], 4, 7)).toEqual([])
})

test('code, pictures and sticky notes go into the revision sheet too', async ({ page }) => {
  await start(page, [par(t('Start')), { type: 'codeBlock', content: [t('tau = R * C\nprint(tau)')] }, par(t('End'))], (d) => {
    d.contents[0].notes = [{ id: 'n1', page: 0, x: 480, y: 420, w: 200, h: 170, tilt: 0, color: 0, z: 1, text: 'Exam: 5 questions. Bring a pen.', fix: 'none' }, { id: 'n2', page: 0, x: 200, y: 620, w: 190, h: 150, tilt: 0, color: 1, z: 1, text: 'All of this', fix: 'none' }]
  })
  // Code
  const at = await drag(page, 'tau = R * C')
  await page.mouse.click(at[0], at[1], { button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to revision sheet' }).click()
  await expect(editor(page).locator('pre .point')).toHaveText('tau = R * C')
  // A picture
  await editor(page).locator('p').last().click()
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() })
  const photo = editor(page).locator('.picture')
  await expect(photo.locator('img')).toBeVisible()
  await photo.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to revision sheet' }).click()
  await expect(photo).toHaveClass(/in-sheet/)
  // Selected words on a sticky note, with a right click
  const note = page.locator('[data-note="n1"]')
  const area = note.locator('textarea')
  await note.scrollIntoViewIfNeeded()
  await note.click()
  await expect(area).toBeFocused()
  await area.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(0, 18))
  await area.click({ button: 'right', position: { x: 30, y: 12 } })
  await page.screenshot({ path: `${SHOTS}/point-note.png` })
  await page.getByRole('menuitem', { name: 'Add to revision sheet' }).click()
  await expect(note.locator('.point')).toHaveText('Exam: 5 questions.')
  await expect(area).toBeFocused()
  await area.press('Home')
  await page.keyboard.type('Big ')
  await expect(note.locator('.point')).toHaveText('Exam: 5 questions.')
  // The whole note, from its own menu
  const other = page.locator('[data-note="n2"]')
  await other.hover()
  await other.getByLabel('More note options').click()
  await page.locator('.menu').getByText('Add to revision sheet', { exact: true }).click()
  await expect(other.locator('.point')).toHaveText('All of this')
  await saved(page)
  await page.reload()
  await ready(page)
  await page.keyboard.press('Alt+g')
  await expect(rows(page)).toHaveCount(4)
  await expect(rows(page).locator('span').first()).toHaveText('tau = R * C')
  await expect.poll(() => page.locator('.revision-sheet img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await expect(page.locator('.from-note span')).toHaveText(['Exam: 5 questions.', 'All of this'])
  await page.screenshot({ path: `${SHOTS}/revision-everything.png` })
  await page.evaluate(() => { window.print = () => {} })
  await button(page, 'Print or save as PDF').click()
  await expect(page.locator('.print')).toHaveCount(1)
  writeFileSync(`${SHOTS}/revision-everything.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }))
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await page.locator('.from-note').first().click()
  await expect(note).toHaveClass(/flash/)
  await page.keyboard.press('Alt+g')
  await page.locator('.from-picture').click()
  await expect(photo).toHaveClass(/found/)
  await expect(photo).toBeInViewport()
  await page.screenshot({ path: `${SHOTS}/points-everywhere.png` })
  // Off again: the key on a note takes the whole note, a right click on marked words takes just those
  await other.click()
  await page.keyboard.press('Alt+Shift+g')
  await expect(other.locator('.point')).toHaveCount(0)
  await photo.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Take off revision sheet' }).click()
  await expect(photo).not.toHaveClass(/in-sheet/)
})
