import { Extension, Node, nodeInputRule, type Editor, type JSONContent } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state'
import type { Node as DocNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { MathfieldElement } from 'mathlive'
import { allFormulas, findFormula, formulaLabel } from './formulas'
import { imageUrl } from './images'
import { addMathKeys, changeLine, isBlank, toggleWords } from './mathKeys'
import { LINE } from './paper'
import { newId } from './storage'

/**
 * Formulas, pictures, code and tables. Every box is a whole number of lines tall, so the text
 * after it stays on the rules. Formulas, pictures and table rows move to the next page whole;
 * code splits between lines like normal text.
 */
const TALLEST = 30 // lines; a box taller than a page could never fit anywhere
const lines = (px: number, least = 1) => Math.min(TALLEST, Math.max(least, Math.ceil(px / LINE)))
export const el = (tag: string, className: string) => Object.assign(document.createElement(tag), { className })
/** Tells the page that a box changed size without the text changing. */
const resized = (from: HTMLElement) => from.dispatchEvent(new Event('block-resized', { bubbles: true }))

let mathlive: Promise<typeof import('mathlive')> | undefined
/** The formula editor is big, so it's only loaded for pages that have formulas. */
export const loadMath = () =>
  (mathlive ??= import('mathlive').then((m) => {
    m.MathfieldElement.fontsDirectory = null // the fonts come with the app, see main.tsx
    m.MathfieldElement.soundsDirectory = null
    return m
  }))

/** Buttons under a formula being written: what it shows, its name, and what it inserts (#@ is what was just typed, #? a gap to fill). */
const SYMBOLS: [string, string, string][] = [
  ['\\frac{a}{b}', 'Fraction (type /)', '\\frac{#@}{#?}'], ['x^n', 'Power (type ^)', '#@^{#?}'], ['x_n', 'Small number below (type _)', '#@_{#?}'], ['\\sqrt{x}', 'Square root (type sqrt)', '\\sqrt{#0}'],
  ['\\int_a^b', 'Integral (type int)', '\\int_{#?}^{#?}'], ['\\sum', 'Sum (type sum)', '\\sum_{#?}^{#?}'], ['\\frac{d}{dx}', 'Derivative', '\\frac{d#?}{d#?}'], ['\\frac{\\partial}{\\partial x}', 'Partial derivative', '\\frac{\\partial #?}{\\partial #?}'], ['\\lim', 'Limit (type lim)', '\\lim_{#?\\to #?}'],
  ['\\vec{v}', 'Vector', '\\vec{#0}'], ['\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}', 'Matrix', '\\begin{bmatrix}#?&#?\\\\#?&#?\\end{bmatrix}'],
  ...['times', 'pm', 'neq', 'le', 'ge', 'approx', 'to', 'infty', 'degree', 'pi', 'theta', 'omega', 'alpha', 'beta', 'lambda', 'mu', 'rho', 'sigma', 'tau', 'phi', 'epsilon', 'eta', 'Delta', 'Omega', 'nabla'].map((n): [string, string, string] => [`\\${n}`, n, `\\${n}`]),
]

/** The row of buttons below a formula that is being written. */
export function symbolStrip(f: MathfieldElement, show: (latex: string) => string) {
  const strip = el('div', 'symbols')
  strip.addEventListener('mousedown', (e) => e.preventDefault()) // keep writing in the formula
  const words = Object.assign(el('button', 'words'), { textContent: 'Words', title: 'Words, like the name of a formula (type ")', tabIndex: -1 })
  words.addEventListener('click', () => toggleWords(f))
  const mark = () => words.setAttribute('aria-pressed', String(f.mode === 'text'))
  f.addEventListener('mode-change', () => setTimeout(mark))
  mark()
  strip.append(words)
  for (const [look, name, latex] of SYMBOLS) {
    const b = document.createElement('button')
    b.innerHTML = show(look)
    b.title = name
    b.ariaLabel = name
    b.tabIndex = -1
    b.addEventListener('click', () => { f.insert(latex, { focus: true, selectionMode: 'placeholder' }); f.dispatchEvent(new Event('input')) })
    strip.append(b)
  }
  return strip
}

/** What people call each box. */
export const BOX_NAMES: Record<string, string> = { formula: 'formula', image: 'picture', table: 'table', codeBlock: 'code box', mathInline: 'formula' }
/** Which box in the text this is on the page. */
export function boxAt(editor: Editor, dom: HTMLElement) {
  let found: { pos: number; node: DocNode } | undefined
  editor.state.doc.descendants((node, pos) => {
    if (found) return false
    if (node.type.name in BOX_NAMES && editor.view.nodeDOM(pos) === dom) found = { pos, node }
    // Formulas in a sentence can be anywhere, also in a table. The other boxes are never inside one another.
    return dom.matches('.math-in') || !(node.type.name in BOX_NAMES || node.isTextblock)
  })
  return found
}
export function deleteBox(editor: Editor, pos: number) {
  const { doc } = editor.state
  const tr = closeHistory(editor.state.tr) // its own step, so undo brings it back
  tr.delete(pos, pos + doc.nodeAt(pos)!.nodeSize)
  editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1)))
  editor.view.focus()
}
/** Changes a box nobody wrote in back into an empty line. */
function cancelBox(editor: Editor, pos: number) {
  const { tr, doc, schema } = editor.state
  const end = pos + doc.nodeAt(pos)!.nodeSize
  const next = doc.resolve(end).nodeAfter
  if (next?.type.name === 'paragraph' && !next.content.size) tr.delete(pos, end) // that line is already there
  else tr.replaceWith(pos, end, schema.nodes.paragraph.create())
  editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos))).scrollIntoView())
  editor.view.focus()
}
/** Esc removes an empty box, and steps out below one with something in it. */
const EscapeBox = Extension.create({
  name: 'escapeBox',
  addKeyboardShortcuts: () => ({
    Escape: ({ editor }) => {
      const { selection, tr, schema } = editor.state
      if (selection instanceof NodeSelection) {
        if (selection.node.type.name !== 'formula' || selection.node.attrs.latex) return false
        cancelBox(editor, selection.from)
        return true
      }
      const { $from } = selection
      for (let d = $from.depth; d > 0; d--) {
        const box = $from.node(d)
        if (!(box.type.name in BOX_NAMES)) continue
        let written = !!box.textContent.trim()
        box.descendants((n) => void (written ||= n.isInline && !n.isText))
        if (!written) cancelBox(editor, $from.before(d))
        else {
          const after = $from.after(d)
          if (!tr.doc.resolve(after).nodeAfter) tr.insert(after, schema.nodes.paragraph.create())
          editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after))).scrollIntoView())
        }
        return true
      }
      return false
    },
  }),
})

let openNext = '' // a formula that was just added opens for writing

export const Formula = Node.create({
  name: 'formula',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    id: { default: '', parseHTML: (e) => e.getAttribute('data-id') ?? '', renderHTML: (a) => ({ 'data-id': a.id }) },
    latex: { default: '', parseHTML: (e) => e.getAttribute('data-latex') ?? '', renderHTML: (a) => ({ 'data-latex': a.latex }) },
    lines: { default: 2, parseHTML: (e) => Number(e.getAttribute('data-lines')) || 2, renderHTML: (a) => ({ 'data-lines': a.lines }) },
  }),
  parseHTML: () => [{ tag: 'div[data-latex]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes],
  renderText: ({ node }) => node.attrs.latex,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== this.name) return false
        editor.view.nodeDOM(selection.from)?.dispatchEvent(new Event('write'))
        return true
      },
    }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        // A pasted copy is a new formula with its own number.
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged)) return
          const seen = new Set<string>()
          const tr = state.tr
          state.doc.descendants((n, pos) => {
            if (n.type.name !== 'formula') return !n.isTextblock
            if (!n.attrs.id || seen.has(n.attrs.id)) tr.setNodeAttribute(pos, 'id', newId())
            seen.add(n.attrs.id)
          })
          return tr.docChanged ? tr : undefined
        },
      }),
    ]
  },
  addNodeView: () => ({ node, editor, getPos }) => {
    let now = node
    let field: MathfieldElement | undefined
    let strip: HTMLElement | undefined
    const dom = el('div', 'formula')
    const math = el('div', 'formula-math')
    const label = el('span', 'formula-label')
    dom.append(math, label)

    const fit = () => {
      dom.style.height = `${(field ? lines(math.scrollHeight + 14, 2) : now.attrs.lines) * LINE}px`
      if (!strip) return
      const sheet = strip.parentElement!.getBoundingClientRect()
      const box = dom.getBoundingClientRect()
      const below = box.bottom + strip.offsetHeight + 12 < innerHeight
      strip.style.top = `${(below ? box.bottom + 5 : box.top - strip.offsetHeight - 3) - sheet.top}px`
    }
    const save = (attrs: object, undoable = true) => {
      const pos = getPos()
      if (pos === undefined || editor.isDestroyed) return
      const { tr } = editor.state
      if (!undoable) tr.setMeta('addToHistory', false)
      editor.view.dispatch(tr.setNodeMarkup(pos, undefined, { ...now.attrs, ...attrs }))
    }
    async function draw() {
      dom.dataset.id = label.dataset.labelFor = now.attrs.id
      label.textContent = formulaLabel(now.attrs.id)
      fit()
      if (field) return
      math.classList.toggle('blank', !now.attrs.latex)
      if (!now.attrs.latex) return void (math.textContent = 'Click to write a formula')
      const { convertLatexToMarkup } = await loadMath()
      if (field) return
      math.innerHTML = convertLatexToMarkup(now.attrs.latex)
      // Long formulas shrink a little rather than getting cut off.
      math.style.fontSize = ''
      const wide = math.scrollWidth / math.clientWidth
      if (wide > 1) math.style.fontSize = `${Math.max(0.55, 1 / wide)}em`
    }
    function leave(after: boolean) {
      const pos = getPos()
      if (pos === undefined) return
      const { state, view } = editor
      const at = after ? pos + now.nodeSize : pos
      const tr = state.tr
      // There must be a line to continue on.
      if (after && !state.doc.resolve(at).nodeAfter?.isTextblock) tr.insert(at, state.schema.nodes.paragraph.create())
      tr.setSelection(TextSelection.near(tr.doc.resolve(at), after ? 1 : -1)).scrollIntoView()
      view.dispatch(tr)
      view.focus()
    }
    async function write() {
      if (field) return
      const { MathfieldElement, convertLatexToMarkup } = await loadMath()
      if (field || !dom.isConnected) return
      const f = (field = new MathfieldElement())
      f.value = now.attrs.latex
      f.setAttribute('aria-label', 'Formula')
      f.placeholder = '\\text{Type here, like x/2 or sqrt. Shift+Enter: new line. Esc cancels}'
      math.classList.remove('blank')
      math.style.fontSize = ''
      math.replaceChildren(f)
      dom.classList.add('writing')
      strip = symbolStrip(f, convertLatexToMarkup)
      dom.closest('.sheets')?.append(strip)
      f.addEventListener('input', () => {
        fit()
        save({ latex: f.value, lines: lines(math.scrollHeight + 14, 2) })
      })
      addMathKeys(f, () => math.scrollHeight + 50 < TALLEST * LINE)
      f.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !f.value) {
          e.preventDefault()
          const pos = getPos()
          if (pos === undefined) return
          done()
          editor.chain().deleteRange({ from: pos, to: pos + 1 }).focus().run()
        } else if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && f.mode !== 'latex')) {
          e.preventDefault()
          e.stopPropagation()
          const pos = getPos()
          if (!isBlank(f.value) || pos === undefined) return leave(true)
          done()
          cancelBox(editor, pos)
        }
      }, { capture: true })
      f.addEventListener('move-out', (e) => {
        e.preventDefault()
        const { direction } = e.detail
        if ((direction === 'upward' || direction === 'downward') && changeLine(f, direction === 'upward' ? -1 : 1)) return
        leave(direction === 'forward' || direction === 'downward')
      })
      f.addEventListener('blur', done)
      // The formula editor scrolls the page when it opens. Stay where we are, unless the box is out of sight.
      const y = scrollY
      f.focus()
      fit()
      resized(dom)
      scrollTo(scrollX, y)
      const box = dom.getBoundingClientRect()
      if (box.top < 100 || box.bottom > innerHeight - 20) scrollBy({ top: box.top - innerHeight / 2 })
    }
    function done() {
      if (!field) return
      const latex = field.value // fast typing can get here before the last 'input' event
      field = undefined
      strip?.remove()
      strip = undefined
      dom.classList.remove('writing')
      if (latex !== now.attrs.latex) save({ latex })
      void draw().then(refit)
    }
    /** The number of lines the finished formula needs. */
    function refit() {
      if (field || !dom.isConnected) return
      const tall = now.attrs.latex ? lines((math.firstElementChild?.getBoundingClientRect().height ?? 0) + 18, 2) : 2
      if (tall !== now.attrs.lines) save({ lines: tall }, false)
      resized(dom)
    }
    dom.addEventListener('write', () => void write())
    math.addEventListener('click', () => void write())
    label.title = 'Copy a reference to this formula'
    label.addEventListener('click', () => dom.dispatchEvent(new CustomEvent('copy-reference', { bubbles: true, detail: now.attrs.id })))
    void draw()
    if (openNext && openNext === node.attrs.id) {
      openNext = ''
      setTimeout(() => void write())
    }
    return {
      dom,
      destroy: () => strip?.remove(),
      update(next) {
        if (next.type !== now.type) return false
        const same = next.attrs.latex === now.attrs.latex && next.attrs.id === now.attrs.id && next.attrs.lines === now.attrs.lines
        const changed = next.attrs.latex !== now.attrs.latex
        now = next
        // Undo changes the text from outside while the box is open.
        if (field && field.value !== next.attrs.latex) field.value = next.attrs.latex
        // Changed by find and replace or undo: it may have become taller or shorter.
        if (!same) void draw().then(() => { if (changed) refit() })
        return true
      },
      selectNode: () => dom.classList.add('chosen'),
      deselectNode: () => dom.classList.remove('chosen'),
      stopEvent: (e) => !!field && math.contains(e.target as globalThis.Node),
      ignoreMutation: () => true,
    }
  },
})

/** A clickable mention of a formula, inside a sentence. */
export const FormulaRef = Node.create({
  name: 'formulaRef',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ to: { default: '', parseHTML: (e) => e.getAttribute('data-to') ?? '', renderHTML: (a) => ({ 'data-to': a.to }) } }),
  parseHTML: () => [{ tag: 'span[data-to]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', HTMLAttributes, formulaLabel(node.attrs.to)],
  renderText: ({ node }) => formulaLabel(node.attrs.to),
  addInputRules() {
    // Typing form1.4 and a space makes a reference, if that formula exists.
    return [
      nodeInputRule({
        find: (text) => {
          const m = /(?:^|\s)(form\d+\.\d+)\s$/i.exec(text)
          const to = m && allFormulas().find((f) => f.label === m[1].toLowerCase())
          return m && to ? { index: m.index + m[0].indexOf(m[1]), text: m[0].trimStart(), replaceWith: m[1], data: { to: to.id } } : null
        },
        type: this.type,
        getAttributes: (m) => ({ to: m.data?.to }),
      }),
    ]
  },
  addNodeView: () => ({ node }) => {
    const dom = el('span', 'form-ref')
    dom.dataset.labelFor = node.attrs.to
    dom.textContent = formulaLabel(node.attrs.to)
    dom.classList.toggle('lost', !findFormula(node.attrs.to))
    dom.title = 'Go to this formula'
    dom.addEventListener('click', () => dom.dispatchEvent(new CustomEvent('open-formula', { bubbles: true, detail: node.attrs.to })))
    return { dom, ignoreMutation: () => true }
  },
})

export const Picture = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    img: { default: '', parseHTML: (e) => e.getAttribute('data-img') ?? '', renderHTML: (a) => ({ 'data-img': a.img }) },
    ratio: { default: 0.75, parseHTML: (e) => Number(e.getAttribute('data-ratio')) || 0.75, renderHTML: (a) => ({ 'data-ratio': a.ratio }) },
    w: { default: 400, parseHTML: (e) => Number(e.getAttribute('data-w')) || 400, renderHTML: (a) => ({ 'data-w': a.w }) },
  }),
  parseHTML: () => [{ tag: 'figure[data-img]' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', HTMLAttributes],
  addNodeView: () => ({ node, editor, getPos }) => {
    let now = node
    const dom = el('figure', 'picture')
    const photo = el('div', 'photo')
    const img = document.createElement('img')
    img.alt = 'Picture in your notes'
    img.draggable = false
    const grip = el('i', 'photo-grip')
    grip.title = 'Drag to resize'
    photo.append(img, grip)
    dom.append(photo)
    const widest = () => Math.min(626, (TALLEST * LINE - 26) / now.attrs.ratio)
    const size = (w: number) => {
      const width = Math.min(Math.max(w, 80), widest())
      photo.style.width = `${width}px`
      photo.style.height = `${width * now.attrs.ratio}px`
      dom.style.height = `${lines(width * now.attrs.ratio + 24) * LINE}px`
      return width
    }
    const mark = () => {
      dom.classList.toggle('in-sheet', now.attrs.point)
      dom.title = now.attrs.point ? 'In the revision sheet' : ''
    }
    mark()
    size(now.attrs.w)
    void imageUrl(now.attrs.img).then((url) => {
      if (url) img.src = url
      else photo.classList.add('gone')
    })
    // Otherwise the browser starts dragging the whole picture
    grip.addEventListener('mousedown', (e) => e.preventDefault())
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      const from = e.clientX
      let w = now.attrs.w
      // The picture is centered, so each side moves by half.
      const move = (ev: PointerEvent) => { w = size(now.attrs.w + (ev.clientX - from) * 2); resized(dom) }
      const up = () => {
        grip.removeEventListener('pointermove', move)
        const pos = getPos()
        if (pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'w', Math.round(w)))
      }
      grip.addEventListener('pointermove', move)
      grip.addEventListener('lostpointercapture', up, { once: true })
    })
    return {
      dom,
      update(next) {
        if (next.type !== now.type || next.attrs.img !== now.attrs.img) return false
        now = next
        mark()
        size(now.attrs.w)
        return true
      },
      selectNode: () => dom.classList.add('chosen'),
      deselectNode: () => dom.classList.remove('chosen'),
      stopEvent: (e) => e.target === grip,
      ignoreMutation: () => true,
    }
  },
})

/** An empty line of code has no width and would slip into a page gap. This gives it a little. */
const emptyCodeLines = new Plugin({
  props: {
    decorations(state) {
      const found: Decoration[] = []
      state.doc.descendants((n, pos) => {
        if (n.type.name !== 'codeBlock') return !n.isTextblock
        const text = n.textContent
        for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1))
          if (i === 0 || text[i - 1] === '\n') found.push(Decoration.inline(pos + 1 + i, pos + 2 + i, { class: 'empty-line' }))
        return false
      })
      return DecorationSet.create(state.doc, found)
    },
  },
})
export const Code = CodeBlock.extend({
  marks: 'point', // code can be in the revision sheet, but has no looks of its own
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), emptyCodeLines]
  },
  // Its background is lined up with the pages from outside (see layoutPages), which isn't an edit.
  addNodeView: () => () => {
    const dom = document.createElement('pre')
    const contentDOM = dom.appendChild(document.createElement('code'))
    dom.spellcheck = false
    return { dom, contentDOM, ignoreMutation: (m) => m.type === 'attributes' }
  },
}).configure({ enableTabIndentation: true, tabSize: 2 })

const cell = { content: 'paragraph+' }
export const blocks = [EscapeBox, Formula, FormulaRef, Picture, Code, Table.configure({ resizable: false }), TableRow, TableHeader.extend(cell), TableCell.extend(cell)]

/** Puts a block on its own line: in place of an empty line, or after the block being written. */
export function insertBlock(editor: Editor, block: JSONContent, at?: number) {
  const { state } = editor
  const $at = at === undefined ? state.selection.$to : state.doc.resolve(at)
  const top = $at.depth ? $at.node(1) : undefined
  const empty = top?.type.name === 'paragraph' && !top.content.size
  const from = !top ? $at.pos : empty ? $at.before(1) : $at.after(1)
  const node = state.schema.nodeFromJSON(block)
  const tr = state.tr.replaceWith(from, empty ? $at.after(1) : from, node)
  const end = from + node.nodeSize
  if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, state.schema.nodes.paragraph.create())
  // Start writing in the first cell or line, or below a picture.
  tr.setSelection(TextSelection.near(tr.doc.resolve(node.isAtom ? end : from + 1)))
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
  return end
}
export function insertFormula(editor: Editor) {
  openNext = newId()
  insertBlock(editor, { type: 'formula', attrs: { id: openNext } })
}
export function insertCode(editor: Editor) {
  if (!editor.chain().focus().toggleCodeBlock().run()) insertBlock(editor, { type: 'codeBlock' })
}
export function insertTable(editor: Editor) {
  const row = (type: string) => ({ type: 'tableRow', content: Array.from({ length: 3 }, () => ({ type, content: [{ type: 'paragraph' }] })) })
  insertBlock(editor, { type: 'table', content: [row('tableHeader'), row('tableCell'), row('tableCell')] })
}

