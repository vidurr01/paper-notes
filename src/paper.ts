/**
 * Page geometry in CSS pixels (A4 at 96 dpi). Everything vertical is a multiple of LINE,
 * including the distance from one page to the next. That keeps text on the rules on every page.
 */
export const LINE = 30 // about 8 mm
export const PAGE_W = 794
export const PAGE_H = 1123
export const STRIDE = LINE * 39 // top of one page to the top of the next
export const TOP = LINE * 3 // space above the first writing line
export const LINES_PER_PAGE = 32
export const TEXT_H = LINE * LINES_PER_PAGE
export const GAP_H = STRIDE - TEXT_H // bottom margin + desk + next top margin

export const FONTS = {
  patrick: { label: 'Neat handwriting', css: '"Patrick Hand"', scale: 1 },
  kalam: { label: 'Flowing handwriting', css: '"Kalam"', scale: 0.88 },
  literata: { label: 'Readable', css: '"Literata"', scale: 0.82 },
} as const
export type FontId = keyof typeof FONTS

export const SIZES = { small: 18, medium: 21, large: 24 } as const
export type SizeId = keyof typeof SIZES

export const PAPERS = { lined: 'Lined', grid: 'Grid', dotted: 'Dotted', plain: 'Plain' } as const
export type PaperId = keyof typeof PAPERS

export const LOOKS = { oak: 'Oak desk', lamplight: 'Lamplight', linen: 'Linen' } as const
export type LookId = keyof typeof LOOKS

/**
 * Fonts place their letters at different heights inside a line. Measure where the baseline
 * really lands for each kind of block, and store the nudge that puts it on the ruled line.
 */
export async function alignFontToRules(flow: HTMLElement, font: FontId, size: SizeId) {
  const f = FONTS[font]
  const px = SIZES[size] * f.scale
  await Promise.all([400, 700].map((w) => document.fonts.load(`${w} ${px}px ${f.css}`)))
  flow.style.setProperty('--font', `${f.css}, cursive`)
  flow.style.setProperty('--size', `${px}px`)
  const probe = document.createElement('div')
  probe.className = 'probe'
  flow.append(probe)
  for (const tag of ['p', 'h1', 'h2', 'h3']) {
    const el = document.createElement(tag)
    el.innerHTML = 'x<span style="display:inline-block;width:0;height:0"></span>'
    probe.append(el)
    const box = el.getBoundingClientRect()
    const baseline = el.lastElementChild!.getBoundingClientRect().bottom - box.top
    flow.style.setProperty(`--dy-${tag}`, `${(box.height - 1 - baseline).toFixed(2)}px`)
  }
  probe.remove()
  // Formulas inside sentences measure themselves against the size of the text.
  for (const m of flow.querySelectorAll('.math-in')) m.dispatchEvent(new Event('fit'))
}

/**
 * Page breaks. The text is ONE continuous editor. Beside it sit invisible floats: a zero-width
 * one as tall as a page's writing area, then a full-width one covering the gap. The browser
 * flows text around them, so reflow, selection and undo all stay native.
 * Returns how many pages the text needs.
 */
export function layoutPages(floats: HTMLElement, text: HTMLElement): number {
  for (let round = 0; ; round++) {
    const last = text.lastElementChild as HTMLElement | null
    if (!last) return 1
    const top = floats.getBoundingClientRect().top
    // offset 'top' nudge is visual only, so remove it from the measurement
    const nudge = parseFloat(getComputedStyle(last).top) || 0
    const bottom = last.getBoundingClientRect().bottom - nudge - top
    const pages = Math.max(1, Math.floor((bottom - 2) / STRIDE) + 1)
    const have = floats.childElementCount / 2
    // Every box fits on a page, so this settles quickly. The limit only guards against a mistake.
    if (have > pages || round > 12) {
      lineUpCode(text, top)
      return pages
    }
    const want = Math.ceil(pages * 1.25) + 4
    for (let i = have; i < want; i++) {
      const page = document.createElement('div')
      page.className = 'float-page'
      const gap = document.createElement('div')
      gap.className = 'float-gap'
      floats.append(page, gap)
    }
  }
}

/** Code has a tinted background that must stop at each page's edge, so tell it where the pages are. */
function lineUpCode(text: HTMLElement, top: number) {
  for (const pre of text.getElementsByTagName('pre')) {
    const from = `${-(Math.round(pre.getBoundingClientRect().top - top) % STRIDE)}px`
    if (pre.style.getPropertyValue('--from') !== from) pre.style.setProperty('--from', from)
  }
}
