import { useCallback, useEffect, useRef, useState } from 'react'
import { getMarkRange, type Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { hasAnswers, isAnswer } from './answers'
import { clearFormatting, openLink } from './format'
import { canLink, removeLink } from './LinkPanel'
import { canPoint, isPoint } from './points'
import { BOX_NAMES, boxAt, deleteBox } from './blocks'
import { Icon, Menu, type MenuItem } from './ui'

const BOX = '.formula, .picture, .tableWrapper, .flow pre'
const boxOf = (e: EventTarget | null) => (e instanceof Element ? e.closest<HTMLElement>(BOX) : null)
const BIN = 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v3.5M9 7v3.5'

/** A small bin in the margin beside the box under the mouse, or the one being written in. */
export function BoxBin({ editor, onDeleted }: { editor: Editor; onDeleted: (name: string) => void }) {
  const [at, setAt] = useState<{ box: HTMLElement; top: number; name: string } | null>(null)
  const hovered = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const page = editor.view.dom
    const withCursor = () => {
      if (!editor.view.hasFocus()) return null
      const { selection } = editor.state
      const node = selection instanceof NodeSelection ? editor.view.nodeDOM(selection.from) : editor.view.domAtPos(selection.from).node
      return boxOf(node instanceof Element ? node : (node?.parentElement ?? null))
    }
    const place = () => {
      if (editor.isDestroyed) return
      const over = hovered.current?.isConnected ? hovered.current : null
      const box = over ?? page.querySelector<HTMLElement>('.formula.writing') ?? withCursor()
      const found = box && boxAt(editor, box)
      if (!found) return setAt(null)
      const top = box.getBoundingClientRect().top - page.closest('.sheets')!.getBoundingClientRect().top
      setAt((old) => (old?.box === box && old.top === top ? old : { box, top, name: BOX_NAMES[found.node.type.name] }))
    }
    const onMove = (e: PointerEvent) => {
      if ((e.target as Element).closest?.('.box-bin')) return
      let box = boxOf(e.target)
      if (!box && hovered.current) {
        // Keep it while the mouse crosses the gap to the bin.
        const b = hovered.current.getBoundingClientRect()
        if (e.clientX >= b.right && e.clientX < b.right + 45 && e.clientY >= b.top && e.clientY <= b.bottom) box = hovered.current
      }
      if (box === hovered.current) return
      hovered.current = box
      place()
    }
    const soon = () => setTimeout(place)
    addEventListener('pointermove', onMove)
    editor.on('transaction', soon)
    for (const type of ['focusin', 'focusout', 'block-resized']) page.addEventListener(type, soon)
    return () => {
      removeEventListener('pointermove', onMove)
      editor.off('transaction', soon)
      for (const type of ['focusin', 'focusout', 'block-resized']) page.removeEventListener(type, soon)
    }
  }, [editor])
  if (!at) return null
  return (
    <button
      className="box-bin" style={{ top: at.top + 4 }} title={`Delete this ${at.name}`} aria-label={`Delete this ${at.name}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const found = boxAt(editor, at.box)
        hovered.current = null
        setAt(null)
        if (!found) return
        deleteBox(editor, found.pos)
        onDeleted(at.name)
      }}
    ><Icon d={BIN} size={16} /></button>
  )
}

type Action = MenuItem & { run: () => void }
/**
 * The menu for the right mouse button. It opens on selected text, highlights, answers and boxes.
 * Anywhere else the browser's own menu opens, because that one can correct spelling.
 */
export function RightClick({ editor, actions, covering, onPaste, say }: {
  editor: Editor
  actions: { answer: Action; hide: Action; link: Action; point: Action } // shared with the Insert and Tools menus
  covering: boolean
  onPaste: (plain: boolean) => Promise<void>
  say: (text: string) => void
}) {
  const [menu, setMenu] = useState<{ at: DOMRect; box: string } | null>(null)
  useEffect(() => {
    const { view } = editor
    const onMenu = (e: MouseEvent) => {
      if (e.shiftKey) return // a way to still reach the browser's menu
      // The editor hears about a new selection a moment late. Let it catch up first.
      ;(view as unknown as { domObserver: { flush(): void } }).domObserver.flush()
      const { state } = view
      const el = (e.target as HTMLElement).closest<HTMLElement>('.math-in') ?? boxOf(e.target)
      const box = el && boxAt(editor, el)
      const spot = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? state.selection.from
      const inside = !state.selection.empty && state.selection.ranges.some((r) => spot >= r.$from.pos && spot <= r.$to.pos)
      if (box?.node.isAtom) {
        if (!inside) view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, box.pos)))
      } else if (!inside) {
        const $spot = state.doc.resolve(spot)
        const marked = getMarkRange($spot, state.schema.marks.answer) ?? getMarkRange($spot, state.schema.marks.point) ?? getMarkRange($spot, state.schema.marks.highlight) ?? getMarkRange($spot, state.schema.marks.link)
        if (!marked && !box) return
        view.dispatch(state.tr.setSelection(marked ? TextSelection.create(state.doc, marked.from, marked.to) : TextSelection.near($spot)))
      }
      e.preventDefault()
      setMenu({ at: new DOMRect(e.clientX, e.clientY, 0, 0), box: box ? box.node.type.name : '' })
    }
    view.dom.addEventListener('contextmenu', onMenu)
    return () => view.dom.removeEventListener('contextmenu', onMenu)
  }, [editor])
  const close = useCallback(() => { setMenu(null); editor.view.focus() }, [editor])
  if (!menu) return null

  const run = () => editor.chain().focus()
  const { selection } = editor.state
  const some = !selection.empty
  const { box } = menu
  const atom = box === 'formula' || box === 'image' || box === 'mathInline'
  const clip = (what: 'cut' | 'copy') => () => {
    if (!document.execCommand(what)) say(`That didn't work. Press Ctrl+${what === 'cut' ? 'X' : 'C'} instead.`)
  }
  /** The box around the cursor, looked up again when the item is clicked. */
  const removeBox = () => {
    const { $from } = editor.state.selection
    if (atom) return deleteBox(editor, editor.state.selection.from)
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === box) return deleteBox(editor, $from.before(d))
  }
  const items: MenuItem[] = [
    { label: 'Cut', keys: 'Ctrl+X', disabled: !some, run: clip('cut') },
    { label: 'Copy', keys: 'Ctrl+C', disabled: !some, run: clip('copy') },
    { label: 'Paste', keys: 'Ctrl+V', run: () => void onPaste(false) },
    { label: 'Paste without formatting', keys: 'Ctrl+Shift+V', run: () => void onPaste(true) },
  ]
  if (box === 'formula' || box === 'mathInline') items.push({ label: 'Edit formula', keys: 'Enter', gap: true, run: () => editor.view.nodeDOM(editor.state.selection.from)?.dispatchEvent(new Event('write')) })
  if (some && !atom && box !== 'codeBlock') items.push(
    { label: editor.isActive('highlight') ? 'Remove highlight' : 'Highlight', keys: 'Ctrl+Shift+H', gap: true, run: () => run().toggleHighlight().run() },
    { label: editor.isActive('bold') ? 'Remove bold' : 'Bold', keys: 'Ctrl+B', run: () => run().toggleBold().run() },
    { label: editor.isActive('italic') ? 'Remove italic' : 'Italic', keys: 'Ctrl+I', run: () => run().toggleItalic().run() },
    { label: editor.isActive('underline') ? 'Remove underline' : 'Underline', keys: 'Ctrl+U', run: () => run().toggleUnderline().run() },
    { label: 'Clear formatting', keys: 'Ctrl+\\', run: () => clearFormatting(editor) },
  )
  const href: string | undefined = editor.getAttributes('link').href
  if (href) items.push(
    { label: 'Open link', keys: 'Ctrl+click', gap: true, run: () => openLink(href) },
    { ...actions.link, label: 'Edit link' },
    { label: 'Remove link', run: () => removeLink(editor) },
  )
  else if (some && canLink(editor)) items.push({ ...actions.link, label: 'Add a link', gap: true })
  if (canPoint(editor)) items.push({ ...actions.point, label: isPoint(editor) ? 'Take off revision sheet' : 'Add to revision sheet', gap: true })
  if (some && box !== 'codeBlock') items.push(
    { ...actions.answer, label: isAnswer(editor) ? 'Not an answer' : 'Mark as an answer', gap: true },
    { ...actions.hide, on: undefined, label: covering ? 'Show all answers' : 'Hide all answers', disabled: !covering && !hasAnswers(editor) },
  )
  if (box === 'table') items.push(
    { label: 'Add row below', gap: true, run: () => run().addRowAfter().run() },
    { label: 'Add column to the right', run: () => run().addColumnAfter().run() },
    { label: 'Delete this row', run: () => run().deleteRow().run() },
    { label: 'Delete this column', run: () => run().deleteColumn().run() },
  )
  if (some && !atom) items.push({ label: 'Delete selected text', keys: 'Del', gap: true, danger: true, run: () => run().deleteSelection().run() })
  if (box) items.push({ label: `Delete ${BOX_NAMES[box]}`, keys: atom ? 'Del' : undefined, gap: !some || atom, danger: true, run: removeBox })
  return <Menu at={menu.at} items={items} onClose={close} />
}
