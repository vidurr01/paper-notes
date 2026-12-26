import { writeFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { editor, ready, restore, saved, SHOTS } from './helpers'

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
  await expect(page.locator('.toast')).toContainText('First select the words')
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
