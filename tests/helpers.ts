import { expect, type Page } from '@playwright/test'
import { library } from './fixtures'

export const SHOTS = process.env.SHOTS ?? 'test-results/shots'
export const editor = (p: Page) => p.locator('.ProseMirror')
export const pageCount = (p: Page) => p.locator('.page').count()
export const saved = (p: Page) => expect(p.locator('.status')).toHaveClass('status saved')
export const settle = (p: Page) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
export const ready = (p: Page) => p.waitForFunction(() => document.documentElement.dataset.ready)

export async function restore(p: Page, data: unknown) {
  await p.getByRole('button', { name: 'Settings and backup' }).click()
  await p.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) })
}
/** Fills an empty browser from a backup, then opens the first lecture. */
export async function open(p: Page, kind: 'short' | 'long' | 'sample' = 'short') {
  // The laptop's own internet may drop during a run. Only a test that sets `offlineTest` should notice.
  await p.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { get: () => true })
    addEventListener('offline', (e) => { if (!(window as any).offlineTest) e.stopImmediatePropagation() }, true)
  })
  await p.goto('/')
  await restore(p, library(kind === 'long', kind === 'sample'))
  await p.getByRole('button', { name: 'Open Circuits' }).click()
  await p.getByRole('button', { name: 'Capacitors', exact: true }).click()
  await ready(p)
  await expect(editor(p)).toContainText('Lecture')
  if (kind === 'long') await expect.poll(() => pageCount(p)).toBeGreaterThanOrEqual(20)
}

/** Works out each line's baseline from font metrics, separately from the app's own method. */
export const checkLines = (p: Page) =>
  p.evaluate(() => {
    const top = document.querySelector('.sheets')!.getBoundingClientRect().top
    const root = document.querySelector('.ProseMirror')!
    const ctx = document.createElement('canvas').getContext('2d')!
    const ascent = new Map<string, number>()
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let lines = 0, worst = 0
    const bad: string[] = []
    const perPage = new Set<number>()
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.parentElement!.closest('pre, .formula')) continue // these cover the rules with their own paper
      const cs = getComputedStyle(n.parentElement!)
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      if (!ascent.has(font)) { ctx.font = font; ascent.set(font, Math.round(ctx.measureText('x').fontBoundingBoxAscent)) }
      const r = document.createRange()
      r.selectNodeContents(n)
      for (const box of r.getClientRects()) {
        if (box.width < 1) continue
        lines++
        const y = box.top + ascent.get(font)! - top
        const inPage = y % 1170
        perPage.add(Math.floor(y / 1170))
        const off = Math.abs(((inPage - 29 + 15) % 30) - 15)
        worst = Math.max(worst, off)
        if (off > 1 || inPage < 90 || inPage > 1051) bad.push(`${y.toFixed(1)} off ${off.toFixed(1)} ${n.textContent!.slice(0, 30)}`)
      }
    }
    for (const br of root.querySelectorAll('br')) perPage.add(Math.floor((br.getBoundingClientRect().top - top) / 1170))
    return { lines, worst, pages: perPage.size, bad: bad.slice(0, 8), badCount: bad.length }
  })

