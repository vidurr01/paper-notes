import { Mark, type Editor } from '@tiptap/core'
import type { Node as DocNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { boxAt } from './blocks'

/**
 * Hide answers. Words carry an "answer" mark, formulas and pictures an "answer" attribute. While
 * studying, each is covered with a strip that lifts when clicked. Covering is never saved.
 */
type Range = { from: number; to: number; box: boolean }
type Cover = { on: boolean; open: number[]; strips: DecorationSet }
type Change = { on: boolean } | { flip: number }
const key = new PluginKey<Cover>('answers')
const BOXES = ['formula', 'image']

function findAnswers(doc: DocNode): Range[] {
  const found: Range[] = []
  doc.descendants((n, pos) => {
    if (BOXES.includes(n.type.name)) {
      if (n.attrs.answer) found.push({ from: pos, to: pos + n.nodeSize, box: true })
    } else if (n.isInline && n.marks.some((m) => m.type.name === 'answer')) {
      const last = found.at(-1)
      // Bold and normal words side by side are still one answer.
      if (last && !last.box && last.to === pos) last.to = pos + n.nodeSize
      else found.push({ from: pos, to: pos + n.nodeSize, box: false })
    }
  })
  return found
}

function cover(doc: DocNode, on: boolean, open: number[]): Cover {
  if (!on) return { on, open: [], strips: DecorationSet.empty }
  const strips = findAnswers(doc).map((r) => {
    const look = { class: open.includes(r.from) ? 'shown' : 'covered', title: open.includes(r.from) ? 'Click to cover it again' : 'Click to see the answer' }
    return r.box ? Decoration.node(r.from, r.to, look) : Decoration.inline(r.from, r.to, look)
  })
  return { on, open, strips: DecorationSet.create(doc, strips) }
}

export const Answer = Mark.create({
  name: 'answer',
  inclusive: false,
  parseHTML: () => [{ tag: 'span[data-answer]' }],
  renderHTML: () => ['span', { 'data-answer': '', class: 'answer' }, 0],
  addGlobalAttributes: () => [{
    types: BOXES,
    attributes: { answer: { default: false, parseHTML: (e) => e.hasAttribute('data-answer'), renderHTML: (a) => (a.answer ? { 'data-answer': '' } : {}) } },
  }],
  addProseMirrorPlugins: () => [
    new Plugin<Cover>({
      key,
      state: {
        init: (_, state) => cover(state.doc, false, []),
        apply(tr, now) {
          const change: Change | undefined = tr.getMeta(key)
          if (!change && (!tr.docChanged || !now.on)) return now
          const open = now.open.map((p) => tr.mapping.map(p))
          if (!change) return cover(tr.doc, now.on, open)
          if ('on' in change) return cover(tr.doc, change.on, [])
          return cover(tr.doc, now.on, open.includes(change.flip) ? open.filter((p) => p !== change.flip) : [...open, change.flip])
        },
      },
      props: { decorations: (state) => key.getState(state)!.strips },
      view(view) {
        // Caught before the boxes see it, so a covered formula doesn't open for writing.
        const onMouse = (e: MouseEvent) => {
          const strip = (e.target as HTMLElement).closest<HTMLElement>('.covered, .shown')
          if (!strip || e.button !== 0) return
          e.preventDefault()
          e.stopPropagation()
          if (e.type !== 'click') return
          const hit = findAnswers(view.state.doc).find((r) => (r.box ? view.nodeDOM(r.from) === strip : holds(view, r, strip)))
          if (hit) view.dispatch(view.state.tr.setMeta(key, { flip: hit.from } satisfies Change))
        }
        view.dom.addEventListener('mousedown', onMouse, true)
        view.dom.addEventListener('click', onMouse, true)
        return {
          destroy() {
            view.dom.removeEventListener('mousedown', onMouse, true)
            view.dom.removeEventListener('click', onMouse, true)
          },
        }
      },
    }),
  ],
})
const holds = (view: EditorView, r: Range, strip: HTMLElement) => {
  const pos = view.posAtDOM(strip, 0)
  return pos >= r.from && pos < r.to
}

/** Covers every answer, or uncovers them all. */
export const coverAnswers = (editor: Editor, on: boolean) => editor.view.dispatch(editor.state.tr.setMeta(key, { on } satisfies Change))
export const hasAnswers = (editor: Editor) => findAnswers(editor.state.doc).length > 0

/** The words and boxes that are selected, and whether all of them are answers already. */
function selected(editor: Editor) {
  const { state } = editor
  const { selection, doc } = state
  const mark = state.schema.marks.answer
  const boxes: [number, DocNode][] = []
  // A formula being written on comes first.
  const writing = document.activeElement?.closest<HTMLElement>('.formula')?.dataset.id
  const small = document.activeElement?.closest<HTMLElement>('.math-in') // one inside a sentence
  if (writing) doc.descendants((n, pos) => void (n.type.name === 'formula' && n.attrs.id === writing && boxes.push([pos, n])))
  else if (small) {
    const found = boxAt(editor, small)
    if (found) return { boxes, words: [{ from: found.pos, to: found.pos + 1, marked: found.node.marks.some((m) => m.type === mark) }], off: found.node.marks.some((m) => m.type === mark) }
  } else if (selection.empty) return null
  else doc.nodesBetween(selection.from, selection.to, (n, pos) => void (BOXES.includes(n.type.name) && boxes.push([pos, n])))

  const words: { from: number; to: number; marked: boolean }[] = []
  if (!writing && !small && !(selection instanceof NodeSelection && selection.node.isBlock))
    for (const { $from, $to } of selection.ranges)
      doc.nodesBetween($from.pos, $to.pos, (n, pos, parent) => {
        if (n.isInline && parent?.type.allowsMarkType(mark)) words.push({ from: Math.max(pos, $from.pos), to: Math.min(pos + n.nodeSize, $to.pos), marked: n.marks.some((m) => m.type === mark) })
      })
  if (!boxes.length && !words.length) return null
  return { boxes, words, off: boxes.every(([, n]) => n.attrs.answer) && words.every((w) => w.marked) }
}
export const isAnswer = (editor: Editor) => !!selected(editor)?.off

/** Marks what is selected as an answer, or takes the mark off. Returns false if nothing is selected. */
export function toggleAnswer(editor: Editor): boolean {
  const what = selected(editor)
  if (!what) return false
  const { boxes, words, off } = what
  const { tr, schema } = editor.state
  const mark = schema.marks.answer
  for (const [pos] of boxes) tr.setNodeAttribute(pos, 'answer', !off)
  for (const w of words) off ? tr.removeMark(w.from, w.to, mark) : tr.addMark(w.from, w.to, mark.create())
  editor.view.dispatch(tr)
  return true
}
