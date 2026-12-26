import { Editor } from '@tiptap/core'
import { extensions } from './extensions'
import { imageIds, type Content } from './storage'
import { INKS, inkPath } from './ink'
import { alignFontToRules, layoutPages, LINE, PAGE_W, STRIDE, TEXT_H, TOP } from './paper'

/**
 * PDFs are made by the browser's own "Save as PDF", which keeps text sharp and searchable.
 * On screen a lecture is one long text. Here it becomes separate A4 sheets: each holds a copy of
 * just the blocks that reach that page, laid out beside the same page gaps, so every line lands
 * in the same place as on screen.
 */
const el = (className: string, tag = 'div') => Object.assign(document.createElement(tag), { className })
const frame = () => new Promise((r) => setTimeout(r, 30))

/** Formulas and pictures are drawn a moment after the text. */
async function drawn(page: HTMLElement) {
  const waiting = () =>
    [...page.querySelectorAll('.formula-math')].some((m) => !m.childNodes.length) ||
    [...page.querySelectorAll('.math-in')].some((m) => !m.childNodes.length) ||
    [...page.querySelectorAll<HTMLImageElement>('.photo:not(.gone) img')].some((i) => !i.src || !i.complete)
  for (const until = Date.now() + 15_000; waiting() && Date.now() < until; ) await frame()
  await document.fonts.ready
}

export async function lectureSheets(content: Content, stage: HTMLElement, only?: Set<number>): Promise<HTMLElement[]> {
  const flow = el('flow')
  flow.style.setProperty('--line', `${LINE}px`)
  const floats = el('floats')
  const holder = el('')
  flow.append(floats, holder)
  stage.append(flow)
  const editor = new Editor({ element: holder, extensions, content: content.text ?? '', editable: false })
  try {
    await alignFontToRules(flow, content.font, content.size)
    await drawn(flow)
    const text = editor.view.dom
    const notes = content.notes
    const ink = content.ink ?? []
    const pages = Math.max(layoutPages(floats, text), ...notes.map((n) => n.page + 1), ...ink.map((s) => s.page + 1))

    const top = floats.getBoundingClientRect().top
    const blocks = ([...text.children] as HTMLElement[]).map((block) => {
      const box = block.getBoundingClientRect()
      const nudge = parseFloat(getComputedStyle(block).top) || 0 // only moves the letters, not the layout
      return { block, from: box.top - nudge - top, to: box.bottom - nudge - top }
    })
    const sheets: HTMLElement[] = []
    let first = 0
    for (let i = 0; i < pages; i++) {
      if (only && !only.has(i + 1)) continue
      const sheet = el('print-page')
      const paper = el(`page ${content.paper}`)
      paper.append(Object.assign(document.createElement('span'), { textContent: String(i + 1) }))
      sheet.append(paper)

      while (first < blocks.length && blocks[first].to <= i * STRIDE) first++
      let last = first
      while (last < blocks.length && blocks[last].from < i * STRIDE + TEXT_H) last++
      if (last > first) {
        const start = Math.max(0, Math.floor(blocks[first].from / STRIDE)) // the page its first block begins on
        const part = flow.cloneNode(false) as HTMLElement
        part.style.top = `${TOP - (i - start) * STRIDE}px`
        const gaps = el('floats')
        for (let p = start; p <= i; p++) gaps.append(el('float-page'), el('float-gap'))
        const copy = text.cloneNode(false) as HTMLElement
        copy.removeAttribute('contenteditable')
        const space = el('')
        space.style.height = `${blocks[first].from - start * STRIDE}px`
        copy.append(space, ...blocks.slice(first, last).map((b) => {
          const piece = b.block.cloneNode(true) as HTMLElement
          // The mask that ends code at the page's edge loses lines in Edge's PDFs, so cut it off here instead.
          if (piece.tagName === 'PRE') piece.style.clipPath = `inset(${Math.max(0, i * STRIDE - b.from)}px 0 calc(100% - ${i * STRIDE + TEXT_H - b.from}px))`
          return piece
        }))
        part.append(gaps, copy)
        sheet.append(part)
      }

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('class', 'ink')
      svg.setAttribute('width', '1')
      svg.setAttribute('height', '1')
      for (const s of ink.filter((x) => x.page === i)) {
        const path = document.createElementNS(svg.namespaceURI, 'path')
        const all = { d: inkPath(s.kind, s.pts), transform: `translate(${s.x} ${s.y})`, stroke: INKS[s.color % INKS.length][1], 'stroke-width': s.w }
        for (const [name, value] of Object.entries(all)) path.setAttribute(name, String(value))
        svg.append(path)
      }
      sheet.append(svg)

      const layer = el('note-layer')
      for (const n of notes.filter((x) => x.page === i)) {
        const note = el(`note color-${n.color}`)
        Object.assign(note.style, { left: `${n.x}px`, top: `${n.y}px`, width: `${n.w}px`, height: `${n.h}px`, zIndex: n.z, rotate: `${n.tilt}deg` })
        note.append(el('note-paper'), Object.assign(el('note-words'), { textContent: n.text }))
        if (n.fix && n.fix !== 'none') note.append(el(`note-fix ${n.fix}`))
        layer.append(note)
      }
      sheet.append(layer)
      sheets.push(sheet)
    }
    return sheets
  } finally {
    editor.destroy()
    flow.remove()
  }
}

/** Builds the sheets of these lectures, ready to be printed. `only` picks pages by number. */
export async function buildLectures(contents: Content[], plain: boolean, progress: (done: number) => void, only?: Set<number>) {
  const print = el(`print${plain ? ' plain-paper' : ''}`)
  // Laid out off the screen, because hidden things can't be measured.
  const stage = el('print-stage')
  stage.style.width = `${PAGE_W}px`
  document.body.append(stage)
  try {
    for (const [i, c] of contents.entries()) {
      progress(i)
      print.append(...(await lectureSheets(c, stage, only)))
    }
  } finally {
    stage.remove()
  }
  // The copies load their pictures again, from memory.
  if (imageIds(contents).size) await Promise.all([...print.querySelectorAll('img')].map((i) => i.decode().catch(() => {})))
  return print
}

/** Opens the browser's print window with only this in it. The title becomes the suggested file name. */
export async function printOnly(print: HTMLElement, title: string) {
  document.querySelectorAll('.print').forEach((p) => p.remove())
  document.body.append(print)
  const before = document.title
  document.title = title.replace(/[\\/:*?"<>|]+/g, ' ').trim()
  await frame()
  const done = new Promise((r) => addEventListener('afterprint', r, { once: true }))
  window.print()
  await done
  document.title = before
  print.remove()
}
