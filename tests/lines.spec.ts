import { expect, test, type Page } from '@playwright/test'
import { spotsIn } from '../src/latex'
import { editor, open, ready, saved, SHOTS } from './helpers'

const field = (p: Page) => p.locator('math-field')
const value = (p: Page) => field(p).evaluate((f: any) => f.value.replace(/\s+/g, ' '))
const start = async (p: Page, keys = 'Alt+m') => {
  await editor(p).locator('p').last().click()
  await p.keyboard.press('End')
  await p.keyboard.press(keys)
  await expect(field(p)).toBeFocused()
}
const type = (p: Page, text: string) => p.keyboard.type(text, { delay: 15 })

test('several formulas in one box, with a name', async ({ page }) => {
  await open(page)
  await start(page)
  await type(page, `"Newton's second law"`)
  await page.keyboard.press('Shift+Enter')
  await type(page, 'F = ma')
  await page.keyboard.press('Shift+Enter')
  await type(page, 'a = F/m')
  await page.keyboard.press('Shift+Enter') // from inside the fraction
  await type(page, 'p = mv')
  const all = "\\displaylines{\\text{Newton's second law}\\\\ F\\;=\\;ma\\\\ a\\;=\\;\\frac{F}{m}\\\\ p\\;=\\;mv}"
  expect(await value(page)).toBe(all)
  await page.screenshot({ path: `${SHOTS}/lines-writing.png` })
  expect(await page.locator('.symbols').evaluate((e) => e.clientHeight)).toBeLessThan(90) // two rows

  // Up and down go from line to line, and only leave from the last one
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp')
  await type(page, '!') // among words it goes on in words
  expect(await value(page)).toMatch(/\\text\{[^}]*!/)
  await page.keyboard.press('Backspace')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  await type(page, '+c')
  expect(await value(page)).toContain('mv+c')

  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveCount(0)
  await expect(page.locator('.formula .ML__text').first()).toBeVisible()
  // The box is a whole number of lines tall and holds everything
  const fits = () => page.locator('.formula').evaluate((e) => {
    const box = e.getBoundingClientRect(), inner = e.querySelector('.formula-math')!.firstElementChild!.getBoundingClientRect()
    const room = e.querySelector('.formula-math')!.getBoundingClientRect()
    const words = e.querySelector('.ML__text')!.getBoundingClientRect()
    const centered = Math.abs(words.left + words.right - room.left - room.right) < 4
    return centered && box.height % 30 === 0 && inner.top >= box.top && inner.bottom <= box.bottom
  })
  await expect.poll(fits).toBe(true)
  await saved(page)
  await page.reload()
  await ready(page)
  await expect(page.locator('.formula .ML__frac-line')).toHaveCount(1)
  await expect.poll(fits).toBe(true)
  await page.screenshot({ path: `${SHOTS}/lines-done.png` })

  await page.keyboard.press('Alt+g')
  await expect(page.locator('.revision-sheet .ML__text').first()).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/lines-sheet.png` })
})

test('space, backspace and esc in a formula', async ({ page }) => {
  await open(page)
  await start(page)
  await page.keyboard.press('Space') // nothing to space out yet
  expect(await value(page)).toBe('')
  await type(page, 'x/2 +1 ') // the first space still steps out of the fraction
  expect(await value(page)).toBe('\\frac{x}{2}+1\\;')
  await type(page, '(a b)')
  expect(await value(page)).toContain('a\\;b')
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace')
  await type(page, 'ab')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('Backspace') // takes the empty line away again
  expect(await value(page)).not.toContain('displaylines')
  await page.keyboard.press('Escape')
  await expect(page.locator('.formula')).toHaveCount(1)
})

test('the Words button, and words in a formula inside a sentence', async ({ page }) => {
  await open(page)
  await start(page)
  const words = page.getByRole('button', { name: 'Words' })
  await words.click()
  await expect(words).toHaveAttribute('aria-pressed', 'true')
  await type(page, 'Ohm law')
  await words.click()
  await expect(words).toHaveAttribute('aria-pressed', 'false')
  await type(page, 'V=IR')
  expect(await value(page)).toBe('\\text{Ohm law}V=IR')
  await page.keyboard.press('Enter')
  await start(page, 'Alt+=')
  await type(page, 'x "if" y')
  expect(await value(page)).toBe('x\\;\\text{if}\\;y')
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveCount(0)
})

test('a box stops growing before it is taller than a page', async ({ page }) => {
  await open(page)
  await start(page)
  for (let i = 0; i < 45; i++) { await page.keyboard.type('x'); await page.keyboard.press('Shift+Enter') }
  expect(await page.locator('.formula').evaluate((e) => e.getBoundingClientRect().height)).toBeLessThanOrEqual(900)
  expect(await page.locator('.formula-math').evaluate((e) => e.scrollHeight)).toBeLessThanOrEqual(900)
})

test('spaces in a formula do not hide it from find', () => {
  const at = (latex: string, words: string) => spotsIn(latex, words, false).map((s) => latex.slice(s.start, s.end))
  expect(at('V\\;=\\;IR', 'V=IR')).toEqual(['V\\;=\\;IR'])
  expect(at('V\\;=\\;IR', 'V = IR')).toEqual(['V\\;=\\;IR'])
  expect(at('a\\;b', 'b')).toEqual(['b'])
  expect(at('\\displaylines{\\text{Ohm law}\\\\ V=IR}', 'Ohm law')).toEqual(['Ohm law'])
  expect(at('\\displaylines{\\text{Ohm law}\\\\ V=IR}', 'displaylines')).toEqual([])
})
