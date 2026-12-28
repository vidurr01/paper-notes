import { Node, type Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import type { MathfieldElement } from 'mathlive'
import { el, loadMath, symbolStrip } from './blocks'
import { addMathKeys, isBlank } from './mathKeys'

/**
 * A formula inside a sentence, for x² or ΔH between words. Unlike the boxes in blocks.ts it has no
 * number and never makes its line taller: what is too tall is drawn smaller.
 */
const ABOVE = 23 // px over and under the line of writing, so it stays clear of the lines around it
const BELOW = 10
const WIDEST = 600
let openNext = false // a formula that was just added opens for writing

/** Many can finish drawing at once. The page only needs to be told once. */
let telling = 0
const tellPage = (dom: HTMLElement) => {
  telling ||= requestAnimationFrame(() => {
    telling = 0
    dom.dispatchEvent(new Event('block-resized', { bubbles: true }))
  })
}

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ latex: { default: '', parseHTML: (e) => e.getAttribute('data-math') ?? '', renderHTML: (a) => ({ 'data-math': a.latex }) } }),
  parseHTML: () => [{ tag: 'span[data-math]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', HTMLAttributes, node.attrs.latex],
  renderText: ({ node }) => node.attrs.latex,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state
        if (editor.state.doc.nodeAt(selection.from)?.type !== this.type || selection.to !== selection.from + 1 || selection.empty) return false
        editor.view.nodeDOM(selection.from)?.dispatchEvent(new Event('write'))
        return true
      },
    }
  },
  addNodeView: () => ({ node, editor, getPos }) => {
    let now = node
    let field: MathfieldElement | undefined
    let strip: HTMLElement | undefined
    const dom = el('span', 'math-in')

    async function draw() {
      if (field) return
      const { latex } = now.attrs
      dom.classList.toggle('blank', !latex)
      dom.style.fontSize = ''
      if (!latex) return void (dom.textContent = 'formula')
      const { convertLatexToMarkup } = await loadMath()
      if (field || latex !== now.attrs.latex) return
      dom.innerHTML = convertLatexToMarkup(`\\textstyle ${latex}`) // the small kind of fractions, made for sentences
      fit()
      tellPage(dom)
    }
    /** Draws it smaller when it would reach into the lines around it. */
    function fit() {
      if (field) return
      dom.style.fontSize = ''
      // The first strut stands on the line of writing, so it tells what is above and what is below.
      const box = dom.firstElementChild?.getBoundingClientRect()
      const strut = dom.querySelector('.ML__strut')?.getBoundingClientRect()
      if (!box?.width || !strut) return
      const small = Math.min(1, ABOVE / strut.height, BELOW / Math.max(1, box.bottom - strut.bottom), WIDEST / box.width)
      if (small < 1) dom.style.fontSize = `${(0.95 * small).toFixed(3)}em`
    }
    const save = (latex: string) => {
      const pos = getPos()
      if (pos === undefined || editor.isDestroyed || latex === now.attrs.latex) return
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'latex', latex))
    }
    function place() {
      if (!strip) return
      const sheet = strip.parentElement!.getBoundingClientRect()
      const box = dom.getBoundingClientRect()
      const below = box.bottom + strip.offsetHeight + 12 < innerHeight
      strip.style.top = `${(below ? box.bottom + 5 : box.top - strip.offsetHeight - 5) - sheet.top}px`
    }
    /** Back to the sentence. A formula nobody wrote in goes away. */
    function leave(after: boolean) {
      const pos = getPos()
      if (pos === undefined) return
      const empty = isBlank(field?.value ?? '')
      done()
      const { tr } = editor.state
      if (empty) tr.delete(pos, pos + 1)
      editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, after && !empty ? pos + 1 : pos)))
      editor.view.focus()
    }
    async function write() {
      if (field || !editor.isEditable) return
      const { MathfieldElement, convertLatexToMarkup } = await loadMath()
      if (field || !dom.isConnected) return
      const f = (field = new MathfieldElement())
      f.defaultMode = 'inline-math'
      f.value = now.attrs.latex
      f.setAttribute('aria-label', 'Formula in a sentence')
      dom.classList.remove('blank')
      dom.style.fontSize = ''
      dom.replaceChildren(f)
      dom.classList.add('writing')
      strip = symbolStrip(f, convertLatexToMarkup)
      dom.closest('.sheets')?.append(strip)
      f.addEventListener('input', () => { save(f.value); tellPage(dom); place() })
      addMathKeys(f)
      f.addEventListener('keydown', (e) => {
        const out = e.key === 'Escape' || (e.key === 'Enter' && f.mode !== 'latex')
        if (!out && !(e.key === 'Backspace' && !f.value)) return
        e.preventDefault()
        e.stopPropagation()
        leave(out)
      }, { capture: true })
      f.addEventListener('move-out', (e) => {
        e.preventDefault()
        leave(e.detail.direction === 'forward' || e.detail.direction === 'downward')
      })
      f.addEventListener('blur', done)
      const y = scrollY
      f.focus()
      scrollTo(scrollX, y) // the formula editor scrolls the page when it opens
      place()
      tellPage(dom)
    }
    function done() {
      if (!field) return
      const latex = field.value
      field = undefined
      strip?.remove()
      strip = undefined
      dom.classList.remove('writing')
      save(latex)
      void draw()
    }
    dom.addEventListener('write', () => void write())
    dom.addEventListener('fit', fit) // the size of the text changed, see alignFontToRules
    dom.addEventListener('click', () => void write())
    void draw()
    if (openNext && !node.attrs.latex) {
      openNext = false
      setTimeout(() => void write())
    }
    return {
      dom,
      destroy: () => strip?.remove(),
      update(next) {
        if (next.type !== now.type) return false
        const same = next.attrs.latex === now.attrs.latex
        now = next
        if (field && field.value !== next.attrs.latex) field.value = next.attrs.latex // undo, from outside
        if (!same) void draw()
        return true
      },
      selectNode: () => dom.classList.add('chosen'),
      deselectNode: () => dom.classList.remove('chosen'),
      stopEvent: (e) => !!field && dom.contains(e.target as globalThis.Node),
      ignoreMutation: () => true,
    }
  },
})

/** Adds one at the cursor. Returns false where a sentence can't be, as in code. */
export function insertMath(editor: Editor): boolean {
  const { state } = editor
  const { $to } = state.selection
  const type = state.schema.nodes.mathInline
  if (!$to.parent.inlineContent || !$to.parent.canReplaceWith($to.index(), $to.index(), type)) return false
  openNext = true
  const marks = (state.storedMarks ?? $to.marks()).filter((m) => !['link', 'answer'].includes(m.type.name))
  editor.view.dispatch(state.tr.insert($to.pos, type.create(null, null, marks)).scrollIntoView())
  return true
}
