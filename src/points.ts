import { Mark, type Editor, type JSONContent } from '@tiptap/core'

/**
 * Important points: sentences chosen for the revision sheet. In the text they carry a "point" mark,
 * so they follow every later change. The sheet itself is never saved, only read from the notes.
 */
export const Point = Mark.create({
  name: 'point',
  inclusive: false,
  parseHTML: () => [{ tag: 'span[data-point]' }],
  renderHTML: () => ['span', { 'data-point': '', class: 'point', title: 'In the revision sheet' }, 0],
})

/** The words selected, and whether all of them are in the sheet already. */
function selected(editor: Editor) {
  const { selection, schema } = editor.state
  const mark = schema.marks.point
  const words: { from: number; to: number; marked: boolean }[] = []
  if (!selection.empty)
    for (const { $from, $to } of selection.ranges)
      editor.state.doc.nodesBetween($from.pos, $to.pos, (n, pos, parent) => {
        if (n.isInline && parent?.type.allowsMarkType(mark)) words.push({ from: Math.max(pos, $from.pos), to: Math.min(pos + n.nodeSize, $to.pos), marked: n.marks.some((m) => m.type === mark) })
      })
  return { words, all: words.length > 0 && words.every((w) => w.marked) }
}
export const canPoint = (editor: Editor) => selected(editor).words.length > 0
export const isPoint = (editor: Editor) => selected(editor).all

/** Adds the selected words to the revision sheet, or takes them off it. */
export function togglePoint(editor: Editor): 'added' | 'removed' | null {
  const { words, all } = selected(editor)
  if (!words.length) return null
  const { tr, schema } = editor.state
  for (const w of words) all ? tr.removeMark(w.from, w.to, schema.marks.point) : tr.addMark(w.from, w.to, schema.marks.point.create())
  editor.view.dispatch(tr)
  return all ? 'removed' : 'added'
}

/** `block`, `from` and `length` say where it is, in the way a search result does. */
export type Entry = { formula: string; latex: string } | { words: JSONContent[]; block: number; from: number; length: number }

/** What a lecture brings to the revision sheet, in the order of its pages. */
export function entriesOf(text: JSONContent | null): Entry[] {
  const found: Entry[] = []
  let block = 0
  const walk = (n: JSONContent) => {
    if (n.type === 'formula') {
      if (n.attrs!.latex) found.push({ formula: n.attrs!.id, latex: n.attrs!.latex })
    } else if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') {
      let at = 0
      let open: Extract<Entry, { words: unknown }> | null = null
      for (const c of n.content ?? []) {
        const size = c.text?.length ?? 1
        if (c.marks?.some((m) => m.type === 'point')) {
          if (!open) found.push((open = { words: [], block, from: at, length: 0 }))
          open.words.push(c)
          open.length += size
        } else open = null
        at += size
      }
      block++
    } else n.content?.forEach(walk)
  }
  if (text) walk(text)
  // A selection often takes a space or an empty bit along. That alone is no point.
  return found.filter((e) => 'formula' in e || e.words.some((w) => w.type !== 'text' || w.text!.trim()))
}
