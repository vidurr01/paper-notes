import { expect, test } from '@playwright/test'
import { checkLines, editor, open, pageCount, saved, settle, SHOTS } from './helpers'

for (const font of ['patrick', 'kalam', 'literata'])
  test(`25 pages sit on the rules: ${font}`, async ({ page }) => {
    await open(page, 'long')
    await page.getByLabel('Font', { exact: true }).selectOption(font)
    for (const size of ['small', 'medium', 'large']) {
      await page.getByLabel('Text size').selectOption(size)
      await page.waitForFunction((k) => document.documentElement.dataset.ready === k, `${font}-${size}`)
      await settle(page)
      const r = await checkLines(page)
      console.log(font, size, JSON.stringify(r))
      expect(r.bad).toEqual([])
      await expect.poll(() => pageCount(page)).toBe(r.pages)
    }
  })

test('typing stays smooth on page 1 of a 25+ page text', async ({ page }) => {
  await open(page, 'long')
  await editor(page).locator('p').first().click()
  await page.evaluate(() => {
    const w = window as any
    w.ms = []
    addEventListener('keydown', () => { const t = performance.now(); const c = new MessageChannel(); requestAnimationFrame(() => { c.port1.onmessage = () => w.ms.push(performance.now() - t); c.port2.postMessage(0) }) }, true)
  })
  await page.keyboard.type('The quick brown fox writes a very long lecture note without waiting. '.repeat(3), { delay: 15 })
  const ms: number[] = await page.evaluate(() => (window as any).ms).then((all: number[]) => { console.log('slow keys (index:ms)', all.map((m, i) => [i, Math.round(m)]).filter((x) => x[1] > 30).join(' ')); return all.sort((a: number, b: number) => a - b) })
  const at = (q: number) => Math.round(ms[Math.floor((ms.length - 1) * q)])
  console.log(`key to painted frame: median ${at(0.5)} ms, 95% ${at(0.95)} ms, worst ${at(1)} ms, pages ${await pageCount(page)}`)
  expect(at(0.95)).toBeLessThan(50)
  expect((await checkLines(page)).bad).toEqual([])
})

test('a paragraph added on page 1 reflows later pages, and undo puts it back', async ({ page }) => {
  await open(page, 'long')
  const state = () => page.evaluate(() => [...document.querySelectorAll('.ProseMirror > *')].map((e) => [e.textContent, Math.round(e.getBoundingClientRect().bottom + scrollY)] as const))
  const before = await state()
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Home')
  await page.keyboard.insertText('A new paragraph about something the lecturer said late. '.repeat(25))
  await page.keyboard.press('Enter')
  await settle(page)
  const after = await state()
  expect(after.length).toBe(before.length + 1)
  expect(after.slice(2).map((b) => b[0])).toEqual(before.slice(1).map((b) => b[0]))
  expect(after.at(-2)![1]).toBeGreaterThan(before.at(-2)![1])
  expect((await checkLines(page)).bad).toEqual([])
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z')
  await settle(page)
  expect(await state()).toEqual(before)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await expect.poll(() => pageCount(page)).toBe(1)
})

test('empty lines and checkboxes never fall into the gap between pages', async ({ page }) => {
  await open(page)
  await editor(page).click()
  const inGaps = (sel: string) => page.evaluate((s) => {
    const top = document.querySelector('.sheets')!.getBoundingClientRect().top
    return [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()).map((b) => ((b.top + b.bottom) / 2 - top) % 1170).filter((y) => y < 88 || y > 1062).length
  }, sel)
  await page.keyboard.press('Control+a')
  for (let i = 0; i < 75; i++) await page.keyboard.press('Enter')
  await settle(page)
  expect(await pageCount(page)).toBe(3)
  expect(await inGaps('.ProseMirror p br')).toBe(0)
  await page.keyboard.press('Control+a')
  for (let i = 0; i < 75; i++) await page.keyboard.press('Shift+Enter')
  await settle(page)
  console.log('soft-break lines: pages', await pageCount(page), 'in gaps', await inGaps('.ProseMirror p br'))
  expect(await inGaps('.ProseMirror p br')).toBe(0)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('[ ] ')
  for (let i = 0; i < 36; i++) { await page.keyboard.insertText('Task ' + i); await page.keyboard.press('Enter') }
  await settle(page)
  expect((await checkLines(page)).bad).toEqual([])
  const task = page.locator('li[data-checked]').nth(32)
  await task.scrollIntoViewIfNeeded()
  const text = await task.locator('p').evaluate((p) => { const r = document.createRange(); r.selectNodeContents(p); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 } })
  await page.mouse.click(text.x - 16, text.y)
  await expect(task).toHaveAttribute('data-checked', 'true')
  await page.screenshot({ path: `${SHOTS}/tasks.png` })
})

test('notes drag without touching text, and survive reload and window changes', async ({ page, browser }) => {
  await open(page, 'long')
  const note = page.locator('.note').first()
  const text = await editor(page).innerHTML()
  const lines = await checkLines(page)
  const spot = () => page.evaluate(() => { const n = document.querySelector('.note') as HTMLElement; const s = document.querySelector('.sheets')!.getBoundingClientRect(); return { left: n.offsetLeft, top: n.offsetTop, sheet: s.width } })
  const start = await spot()
  const b = (await note.boundingBox())!
  await page.mouse.move(b.x + 80, b.y + 80)
  await page.mouse.down()
  await page.mouse.move(b.x - 150, b.y + 140, { steps: 8 })
  await expect(note).toHaveClass(/lifted/)
  await page.waitForTimeout(250)
  await page.screenshot({ path: `${SHOTS}/lifted.png` })
  // Hold near the bottom edge to carry it to a later page.
  await page.mouse.move(b.x - 150, 760, { steps: 4 })
  await expect.poll(async () => (await spot()).top, { timeout: 15000 }).toBeGreaterThan(1500)
  await page.mouse.move(b.x - 150, 400, { steps: 4 })
  await page.mouse.up()
  const dropped = await spot()
  expect(dropped.left).toBeCloseTo(start.left - 230, -1)
  await note.click({ position: { x: 90, y: 90 } })
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Exam question!')
  await page.keyboard.press('Escape')
  expect(await editor(page).innerHTML()).toBe(text)
  expect((await checkLines(page)).lines).toBe(lines.lines)
  await saved(page)

  await page.reload()
  await page.waitForFunction(() => document.documentElement.dataset.ready)
  expect(await spot()).toEqual(dropped)
  await expect(note.locator('textarea')).toHaveValue('Exam question!')
  expect(await editor(page).textContent()).toContain('Topic 25')
  // Browser zoom is the same thing to a page as a smaller window with bigger pixels.
  await page.setViewportSize({ width: 911, height: 512 })
  expect(await spot()).toEqual(dropped)
  expect((await checkLines(page)).bad).toEqual([])
  void browser
})

test('sticky note can be added by shortcut, resized, deleted and brought back', async ({ page }) => {
  await open(page)
  await page.keyboard.press('Alt+n')
  const notes = page.locator('.note')
  await expect(notes).toHaveCount(2)
  await page.keyboard.type('Second note')
  await page.keyboard.press('Escape')
  const n = notes.nth(1)
  await expect(n.locator('textarea')).toHaveValue('Second note')
  const w = await n.evaluate((e: HTMLElement) => e.offsetWidth)
  const h = (await n.locator('.note-resize').boundingBox())!
  await page.mouse.move(h.x + 9, h.y + 9)
  await page.mouse.down()
  const bottom = () => n.evaluate((e: HTMLElement) => e.offsetTop + e.offsetHeight)
  const floor = await bottom()
  await page.mouse.move(h.x + 59, h.y + 49, { steps: 5 })
  await page.mouse.up()
  expect(await n.evaluate((e: HTMLElement) => e.offsetWidth)).toBeGreaterThan(w + 40)
  expect(await bottom()).toBeGreaterThan(floor + 30)
  await n.hover()
  await n.getByLabel('Delete note').click()
  await expect(notes).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(notes).toHaveCount(2)
})

test('Shift+Enter lines edit normally', async ({ page }) => {
  await open(page)
  await editor(page).locator('p').first().click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('one')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('two')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('three')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('?')
  expect(await editor(page).evaluate((e: HTMLElement) => e.innerText.trim())).toBe('one?\ntwo!\nthree')
  await page.keyboard.press('Delete')
  expect(await editor(page).evaluate((e: HTMLElement) => e.innerText.trim())).toBe('one?two!\nthree')
})

test('Enter keeps the heading, and Enter on an empty heading ends it', async ({ page }) => {
  await open(page)
  const blocks = () => editor(page).evaluate((e) => [...e.children].map((c) => `${c.tagName} ${c.textContent}`))
  for (const level of [1, 2, 3]) {
    await editor(page).locator(':scope > *').first().click({ position: { x: 12, y: 12 } })
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await page.keyboard.press('Control+Alt+0')
    await page.getByRole('button', { name: 'Style: ' }).click()
    await page.getByRole('menuitemcheckbox', { name: `Ctrl+Alt+${level}` }).click()
    await page.keyboard.type('One')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Two')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('normal')
    // The editor always keeps one blank line after a heading, so there is somewhere to click.
    expect(await blocks()).toEqual([`H${level} One`, `H${level} Tw`, `H${level} o`, 'P normal', 'P '])
    expect((await checkLines(page)).bad).toEqual([])
  }
  await page.waitForTimeout(250) // the editor ignores a jump to the start within 0.2 s of getting the focus
  await page.keyboard.press('Control+Home')
  await page.waitForTimeout(100)
  await page.keyboard.press('Enter')
  expect((await blocks()).slice(0, 2)).toEqual(['P ', 'H3 One'])
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+y')
  expect(await blocks()).toContain('P normal')
})

// side: where to grab, which way to pull, and a spot that should be uncovered (as parts of the note)
const LIFTS = {
  left: { grab: [0.03, 0.5], pull: [130, 10], see: [0.2, 0.55] },
  right: { grab: [0.97, 0.5], pull: [-130, 10], see: [0.8, 0.55] },
  bottom: { grab: [0.5, 0.97], pull: [5, -120], see: [0.5, 0.88] },
}
for (const [side, { grab, pull, see }] of Object.entries(LIFTS))
  test(`lifting from the ${side} shows the text underneath`, async ({ page }) => {
    await open(page, 'long')
    await page.evaluate(() => scrollTo(0, 0))
    const note = page.locator('.note').first()
    const html = await editor(page).innerHTML()
    const place = () => note.evaluate((e: HTMLElement) => [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight])
    const before = await place()
    const b = (await note.boundingBox())!
    const at = ([x, y]: number[]) => ({ x: b.x + b.width * x, y: b.y + b.height * y })
    const g = at(grab)
    const v = at(see)
    const visible = () => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.ProseMirror'), v)
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${side}-${name}.png`, clip: { x: b.x - 60, y: b.y - 90, width: 320, height: 300 } })
    expect(await visible()).toBe(false)
    await page.mouse.move(g.x, g.y)
    await expect(note).toHaveClass(/peeled/)
    await page.waitForTimeout(400)
    await shot('1hint')
    await page.mouse.down()
    await page.mouse.move(g.x + pull[0], g.y + pull[1], { steps: 8 })
    await page.waitForTimeout(500)
    await shot('2drag')
    expect(await visible()).toBe(true)
    await page.mouse.up()
    await page.mouse.move(20, 400)
    await expect(note).not.toHaveClass(/peeled/)
    expect(await visible()).toBe(false)
    // A click keeps it lifted, and the text below can be used
    await page.mouse.click(g.x, g.y)
    await page.mouse.move(20, 400)
    await page.waitForTimeout(1000)
    await shot('3open')
    expect(await visible()).toBe(true)
    await page.mouse.dblclick(v.x, v.y)
    expect(await page.evaluate(() => document.activeElement!.classList.contains('ProseMirror'))).toBe(true)
    const flap = (await note.locator('polygon').boundingBox())!
    await page.mouse.click(flap.x + flap.width / 2, flap.y + flap.height / 2)
    await page.mouse.move(20, 400)
    await expect(note).not.toHaveClass(/peeled/)
    await note.getByLabel('Lift note').click()
    await expect(note).toHaveClass(/peeled/)
    expect(await editor(page).innerHTML()).toBe(html)
    expect(await place()).toEqual(before)
  })

test('a heading is never left alone at the bottom of a page', async ({ page }) => {
  const stranded = () => page.evaluate(() => {
    const top = document.querySelector('.sheets')!.getBoundingClientRect().top
    const pageOf = (e: Element, last: boolean) => {
      const r = document.createRange()
      r.selectNodeContents(e)
      const b = [...r.getClientRects()].filter((x) => x.width > 1)
      return b.length ? Math.floor(((last ? b.at(-1)! : b[0]).top - top) / 1170) : null
    }
    return [...document.querySelectorAll('.ProseMirror > :is(h1, h2, h3)')].filter((h) => {
      if (!h.textContent) return false
      const next = h.nextElementSibling
      const n = next && pageOf(next, false)
      return n != null && n !== pageOf(h, true)
    }).map((h) => `${h.tagName} ${h.textContent} / ${h.getBoundingClientRect().top - top} / next ${h.nextElementSibling!.tagName} ${h.nextElementSibling!.getBoundingClientRect().top - top}`)
  })
  await open(page, 'long')
  expect(await stranded()).toEqual([])
  // Slide everything down one line at a time, so each heading meets the page end.
  const slide = async () => {
    await page.keyboard.press('Control+Home')
    await page.waitForTimeout(100) // a person can't press Enter in the same millisecond
    for (let i = 0; i < 34; i++) {
      await page.keyboard.press('Enter')
      expect(await stranded()).toEqual([])
    }
    expect((await checkLines(page)).bad).toEqual([])
  }
  await editor(page).locator('p').first().click()
  await slide()
  // Two headings in a row, then text
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('Start')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Alt+1')
  await page.keyboard.type('Chapter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Alt+2')
  await page.keyboard.type('Part')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Text')
  await slide()
})

test('a failed save is shown, not hidden', async ({ page }) => {
  await open(page)
  await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new Error('disk full') } })
  await editor(page).locator('p').first().click()
  await page.keyboard.type('hello')
  await expect(page.getByRole('status')).toContainText('Not saved!')
  await page.keyboard.press('Control+s')
  await page.waitForTimeout(400)
  await expect(page.locator('.toast')).toHaveCount(0) // never says saved when it isn't
})

test('pictures to look at', async ({ page }) => {
  await open(page, 'long')
  await page.evaluate(() => scrollTo(0, 1170 * 3 - 330))
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${SHOTS}/gap.png` })
  // Select across a page gap with the mouse
  await page.mouse.move(500, 180)
  await page.mouse.down()
  await page.mouse.move(700, 600, { steps: 6 })
  await page.mouse.up()
  await page.screenshot({ path: `${SHOTS}/select.png` })
})

for (const look of ['Oak desk', 'Lamplight', 'Linen'])
  test(`the finished page: ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 1230 })
    await open(page, 'sample')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: look }).click()
    await page.getByRole('button', { name: 'Close' }).click()
    expect((await checkLines(page)).bad).toEqual([])
    await page.mouse.move(5, 300)
    await page.waitForTimeout(300)
    const name = look.split(' ')[0].toLowerCase()
    await page.screenshot({ path: `${SHOTS}/look-${name}.png` })
    // Close-up: one note lifted from the right, one from the bottom, and text selected across a heading
    await page.locator('.note').nth(1).locator('.right').click()
    await page.locator('.note').nth(2).locator('.bottom').click()
    await page.mouse.move(420, 372)
    await page.mouse.down()
    await page.mouse.move(600, 640, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(1000)
    await page.screenshot({ path: `${SHOTS}/look-${name}-close.png`, clip: { x: 370, y: 300, width: 740, height: 760 } })
    for (const paper of ['grid', 'dotted', 'plain']) {
      await page.getByRole('button', { name: 'View', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Paper' }).click()
      await page.getByRole('menuitemcheckbox', { name: paper }).click()
      await page.screenshot({ path: `${SHOTS}/look-${name}-${paper}.png`, clip: { x: 286, y: 70, width: 420, height: 380 } })
    }
    await saved(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-look', name)
    await expect(page.locator('.page').first()).toHaveClass(/plain/)
  })

test('the editor is left alone when only the messages around it change', async ({ page }) => {
  await open(page)
  // Counts how often the editor refreshes itself. It shouldn't, when only the messages around it change.
  await page.evaluate(() => {
    const e = (document.querySelector('.ProseMirror') as any).editor
    const old = e.setOptions.bind(e)
    ;(window as any).refreshed = 0
    e.setOptions = (o: unknown) => { (window as any).refreshed++; old(o) }
  })
  await editor(page).locator('p').last().click()
  await page.keyboard.type('some words')
  await saved(page)
  await page.keyboard.press('Alt+n')
  await saved(page)
  expect(await page.evaluate(() => (window as any).refreshed)).toBe(0)
})
