import { Mark, type Editor, type JSONContent } from '@tiptap/core'
import type { Content } from './storage'

/**
 * Important points: what is chosen for the revision sheet. Words and code carry a "point" mark,
 * pictures an attribute, sticky notes a list of places, so they follow every later change. The sheet itself is never saved, only read from the notes.
 */
export const Point = Mark.create({
  name: 'point',
  inclusive: false,
  parseHTML: () => [{ tag: 'span[data-point]' }],
  renderHTML: () => ['span', { 'data-point': '', class: 'point', title: 'In the revision sheet' }, 0],
  addGlobalAttributes: () => [{
    types: ['image'],
    attributes: { point: { default: false, parseHTML: (e) => e.hasAttribute('data-point'), renderHTML: (a) => (a.point ? { 'data-point': '' } : {}) } },
  }],
})

/** The words and pictures selected, and whether all of them are in the sheet already. */
function selected(editor: Editor) {
  const { selection, schema, doc } = editor.state
  const mark = schema.marks.point
  const words: { from: number; to: number; marked: boolean }[] = []
  const pictures: { pos: number; marked: boolean }[] = []
  if (!selection.empty)
    for (const { $from, $to } of selection.ranges)
      doc.nodesBetween($from.pos, $to.pos, (n, pos, parent) => {
        if (n.type.name === 'image') pictures.push({ pos, marked: n.attrs.point })
        else if (n.isInline && parent?.type.allowsMarkType(mark)) words.push({ from: Math.max(pos, $from.pos), to: Math.min(pos + n.nodeSize, $to.pos), marked: n.marks.some((m) => m.type === mark) })
      })
  const both = [...words, ...pictures]
  return { words, pictures, any: both.length > 0, all: both.length > 0 && both.every((x) => x.marked) }
}
export const canPoint = (editor: Editor) => selected(editor).any
export const isPoint = (editor: Editor) => selected(editor).all

/** Adds what is selected to the revision sheet, or takes it off. */
export function togglePoint(editor: Editor): 'added' | 'removed' | null {
  const { words, pictures, any, all } = selected(editor)
  if (!any) return null
  const { tr, schema } = editor.state
  for (const p of pictures) tr.setNodeAttribute(p.pos, 'point', !all)
  for (const w of words) all ? tr.removeMark(w.from, w.to, schema.marks.point) : tr.addMark(w.from, w.to, schema.marks.point.create())
  editor.view.dispatch(tr)
  return all ? 'removed' : 'added'
}

// ---- On sticky notes, which hold plain text: a list of places in it ----
export type Span = [from: number, to: number]
export const within = (points: Span[] = [], from: number, to: number) => points.some(([a, b]) => a <= from && b >= to)
/** Adds a part of the note, or takes it out when it is in already. */
export function toggleSpan(points: Span[] = [], from: number, to: number): Span[] {
  if (within(points, from, to)) return points.flatMap(([a, b]): Span[] => ([[a, Math.min(b, from)], [Math.max(a, to), b]] as Span[]).filter(([x, y]) => x < y))
  const all: Span[] = []
  for (const [a, b] of [...points, [from, to] as Span].sort((x, y) => x[0] - y[0])) {
    const last = all.at(-1)
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else all.push([a, b])
  }
  return all
}
/** Where the points are after the text between `start` and `end` was replaced by `size` letters. */
function shift(points: Span[], start: number, end: number, size: number, length: number): Span[] {
  const grown = size - (end - start)
  return points.flatMap(([a, b]): Span[] => {
    // One that covered the whole note still does. One that was replaced exactly goes on with its new words.
    if (a === 0 && b === length) return length + grown ? [[0, length + grown]] : []
    if (a === start && b === end) return size ? [[a, a + size]] : []
    const x = a < start ? a : a >= end ? a + grown : end + grown
    const y = b <= start ? b : b >= end ? b + grown : start
    return x < y ? [[x, y]] : []
  })
}
/** After typing. `cursor` is where the cursor is now, which tells apart equal letters side by side. */
export function moveSpans(points: Span[] | undefined, old: string, next: string, cursor: number): Span[] | undefined {
  if (!points?.length || old === next) return points
  const most = Math.min(old.length, next.length, Math.max(0, cursor - Math.max(0, next.length - old.length)))
  let start = 0
  while (start < most && old[start] === next[start]) start++
  let end = old.length
  const grown = next.length - old.length
  while (end > start && end + grown > start && old[end - 1] === next[end + grown - 1]) end--
  return shift(points, start, end, end + grown - start, old.length)
}
/** After find and replace, which knows each place it changed. */
export function replaceSpans(points: Span[] | undefined, spots: { start: number; end: number }[], size: number, length: number): Span[] | undefined {
  let now = points
  for (const { start, end } of [...spots].reverse()) {
    now = now && shift(now, start, end, size, length)
    length += size - (end - start)
  }
  return now
}

/** `block`, `from` and `length` say where it is, in the way a search result does. */
export type Entry =
  | { kind: 'formula'; id: string; latex: string }
  | { kind: 'words'; code: boolean; words: JSONContent[]; block: number; from: number; length: number }
  | { kind: 'picture'; img: string; ratio: number; nth: number }
  | { kind: 'note'; id: string; text: string }

/** What a lecture brings to the revision sheet: its text in order, then its sticky notes. */
export function entriesOf({ text, notes }: Pick<Content, 'text' | 'notes'>): Entry[] {
  const found: Entry[] = []
  let block = 0
  let nth = 0
  const walk = (n: JSONContent) => {
    if (n.type === 'formula') {
      if (n.attrs!.latex) found.push({ kind: 'formula', id: n.attrs!.id, latex: n.attrs!.latex })
    } else if (n.type === 'image') {
      if (n.attrs!.point) found.push({ kind: 'picture', img: n.attrs!.img, ratio: n.attrs!.ratio, nth })
      nth++
    } else if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') {
      let at = 0
      let open: Extract<Entry, { kind: 'words' }> | null = null
      for (const c of n.content ?? []) {
        const size = c.text?.length ?? 1
        if (c.marks?.some((m) => m.type === 'point')) {
          if (!open) found.push((open = { kind: 'words', code: n.type === 'codeBlock', words: [], block, from: at, length: 0 }))
          open.words.push(c)
          open.length += size
        } else open = null
        at += size
      }
      block++
    } else n.content?.forEach(walk)
  }
  if (text) walk(text)
  for (const n of [...notes].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x))
    for (const [a, b] of n.points ?? []) found.push({ kind: 'note', id: n.id, text: n.text.slice(a, b).trim() })
  // A selection often takes a space or an empty bit along. That alone is no point.
  return found.filter((e) => (e.kind === 'words' ? e.words.some((w) => w.type !== 'text' || w.text!.trim()) : e.kind !== 'note' || e.text))
}
