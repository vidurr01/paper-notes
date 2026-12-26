import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'
import { setSide, sideOf, type Side } from './align'
import { coverAnswers, hasAnswers, toggleAnswer } from './answers'
import { byOrder, plural, useApp } from './app-context'
import { insertBlock, insertCode, insertFormula, insertTable } from './blocks'
import { BoxBin, RightClick } from './BoxTools'
import { Contents } from './Contents'
import { canOpen, extensions } from './extensions'
import { allowCopy, useCopy } from './copy'
import { findFormula, formulaLabel, readOthers, renumber } from './formulas'
import { FindBar } from './FindBar'
import { foundOnNotes, type NoteText } from './find'
import { openLink } from './format'
import { FormulaPicker } from './FormulaPicker'
import { addImage } from './images'
import { bounds, fromCorner, touches, type Stroke } from './ink'
import { alignFontToRules, FONTS, LINE, layoutPages, PAGE_H, PAGE_W, PAPERS, SIZES, STRIDE, TOP, type FontId, type PaperId, type SizeId } from './paper'
import { cleanPaste } from './paste'
import { InkLayer, Pen } from './Pen'
import { canLink, LinkPanel } from './LinkPanel'
import type { Jump } from './search'
import { allContents, getContent, keepForLater, newId, putItems, type Content, type Note, type Notebook as Book, type Section } from './storage'
import { Shortcuts } from './Shortcuts'
import { FormulaSheet, PdfPanel } from './Study'
import { COLOR_COUNT, NOTE_KEYS, StickyNote } from './StickyNote'
import { Icon, Menu, type MenuItem } from './ui'

/** A heading in the open lecture, and which block of text it is. */
export type Heading = { text: string; level: number; block: number }
type SaveState = 'saved' | 'saving' | 'failed'
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)
const WIDE = 1290 // room for the contents list beside the page

export function Notebook({ book, section, jump }: { book: Book; section: Section | undefined; jump: (Jump & { key: number }) | null }) {
  const app = useApp()
  const [content, setContent] = useState<Content | null>(null)
  const [error, setError] = useState('')
  const [list, setList] = useState(innerWidth >= WIDE)
  const [outline, setOutline] = useState<Heading[]>([])
  const id = section?.id

  useEffect(() => {
    let current = true
    setContent(null)
    setOutline([])
    setError('')
    if (id)
      getContent(id).then(
        (c) => {
          if (!current) return
          const found = c ?? { ...app.settings.style, id, text: null, notes: [], updated: 0 }
          // Never open a page we can't show in full: autosave would then overwrite what's missing.
          if (canOpen(found.text)) setContent(found)
          else setError('Part of this lecture was made with a newer version of the app.')
        },
        (e) => current && setError(String(e?.message ?? e)),
      )
    return () => void (current = false)
  }, [id])

  const contents = list && <Contents book={book} open={id} outline={outline} narrow={() => innerWidth < WIDE && setList(false)} />
  const toggle = () => setList((v) => !v)
  // The contents list stays in place while lectures load, so naming a new one isn't interrupted.
  return (
    <>
      {contents}
      {content && content.id === id ? (
        <Lecture key={content.id} book={book.id} onOutline={setOutline} initial={content} jump={jump?.section === content.id ? jump : null} listOpen={list} toggleList={toggle} />
      ) : (
        <nav className="toolbar" aria-label="Writing tools"><Nav listOpen={list} toggleList={toggle} /></nav>
      )}
      {error && <p className="fatal" role="alert">This lecture couldn't be opened, so nothing was changed. Reload to try again. ({error})</p>}
      {!id && <p className="fatal">This notebook has no lectures yet. Add one from the contents list.</p>}
    </>
  )
}

function Nav({ listOpen, toggleList }: { listOpen: boolean; toggleList: () => void }) {
  const app = useApp()
  return (
    <>
      <button onClick={() => app.go()} title="Back to the shelf"><Icon d="M10 3 5 8l5 5" /> Shelf</button>
      <button aria-pressed={listOpen} onClick={toggleList}>Contents</button>
    </>
  )
}

function Lecture({ book, onOutline, initial, jump, listOpen, toggleList }: {
  book: string; onOutline: (h: Heading[]) => void; initial: Content; jump: (Jump & { key: number }) | null; listOpen: boolean; toggleList: () => void
}) {
  const app = useApp()
  const copy = useCopy()
  const [notes, setNotes] = useState(initial.notes)
  const [ink, setInk] = useState(initial.ink ?? [])
  const [pen, setPen] = useState(false)
  const [covering, setCovering] = useState(false)
  const [panel, setPanel] = useState<'formulas' | 'pdf' | 'keys' | 'link' | null>(null)
  const [finding, setFinding] = useState(0) // counts the calls, 0 when closed
  const [font, setFont] = useState<FontId>(initial.font)
  const [size, setSize] = useState<SizeId>(initial.size)
  const [paper, setPaper] = useState<PaperId>(initial.paper)
  const [textPages, setTextPages] = useState(1)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [fresh, setFresh] = useState('')
  const [flash, setFlash] = useState('')
  const [ready, setReady] = useState(false)
  const [picking, setPicking] = useState(false)
  const pictures = useRef<HTMLInputElement>(null)
  const flow = useRef<HTMLDivElement>(null)
  const floats = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  const say = useRef(app.say)
  say.current = app.say
  // Where attached notes hold on to the text. Kept outside React because it shifts with every key.
  const anchors = useRef(new Map(initial.notes.filter((n) => n.anchor).map((n) => [n.id, n.anchor!.pos])))
  const inkAnchors = useRef(new Map((initial.ink ?? []).filter((s) => s.anchor).map((s) => [s.id, s.anchor!.pos])))

  /** Adds pictures one below the other. */
  const addPictures = useCallback(async (files: File[], at?: number) => {
    for (const f of files) {
      try {
        at = insertBlock(editorRef.current!, { type: 'image', attrs: await addImage(f) }, at)
      } catch (e) {
        console.error(e)
        say.current((e as Error).message)
      }
    }
  }, [])

  const editor = useEditor({
    extensions,
    content: initial.text ?? '',
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { 'aria-label': 'Page text' },
      transformPastedHTML: cleanPaste,
      handlePaste(_view, event) {
        const files = imagesIn(event.clipboardData)
        // Word also sends a picture of the copied text. Then the text itself is wanted.
        const html = event.clipboardData?.getData('text/html') ?? ''
        if (!files.length || new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim()) return false
        void addPictures(files)
        return true
      },
      handleDrop(view, event) {
        const files = imagesIn(event.dataTransfer)
        if (!files.length) return false
        event.preventDefault()
        void addPictures(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
        return true
      },
      handleClick(_view, _pos, event) {
        const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]')
        if (!link || !(event.ctrlKey || event.metaKey)) return false
        event.preventDefault()
        openLink(link.href)
        return true
      },
      // The checkbox is drawn inside the first line (see style.css), so catch clicks beside it.
      handleDOMEvents: {
        mousedown(view, event) {
          const p = (event.target as HTMLElement).closest<HTMLElement>('li[data-checked] > div > p:first-child')
          if (!p || event.button !== 0) return false
          const line = document.createRange()
          line.selectNodeContents(p)
          const first = line.getClientRects()[0] ?? p.getBoundingClientRect()
          if (event.clientX > first.left || event.clientX < first.left - 34 || event.clientY > first.bottom + 6) return false
          event.preventDefault()
          const $pos = view.state.doc.resolve(view.posAtDOM(p, 0))
          const depth = $pos.depth - 1
          const item = $pos.node(depth)
          view.dispatch(view.state.tr.setNodeMarkup($pos.before(depth), undefined, { ...item.attrs, checked: !item.attrs.checked }))
          return true
        },
      },
    },
  })

  const editorRef = useRef(editor)
  editorRef.current = editor
  const latest = useRef({ notes, ink, font, size, paper })
  latest.current = { notes, ink, font, size, paper }

  /** The ruled line, counted from the top of the paper, that holds this place in the text. */
  const lineAt = useCallback((e: Editor, pos: number) => {
    const c = e.view.coordsAtPos(clamp(pos, 0, e.state.doc.content.size))
    const y = (c.top + c.bottom) / 2 - layer.current!.getBoundingClientRect().top
    return Math.floor((y - TOP) / LINE) * LINE + TOP
  }, [])

  /** The last place in the text on the ruled line at this height. With `x`, the place on that line under it. */
  const textAt = useCallback((y: number, x?: number) => {
    const target = Math.max(TOP, Math.floor((y - TOP) / LINE) * LINE + TOP)
    const blocks: [number, number][] = []
    editorRef.current!.state.doc.descendants((node, pos) => {
      if (node.isTextblock) blocks.push([pos + 1, pos + 1 + node.content.size])
      return !node.isTextblock
    })
    /** The last number that fits, if all the ones before it fit too. */
    const search = (from: number, to: number, fits: (n: number) => boolean) => {
      while (from < to) {
        const mid = Math.ceil((from + to) / 2)
        if (fits(mid)) from = mid
        else to = mid - 1
      }
      return from
    }
    const e = editorRef.current!
    const [start, stop] = blocks[search(0, blocks.length - 1, (i) => lineAt(e, blocks[i][0]) <= target)] ?? [1, 1]
    const end = search(start, stop, (pos) => lineAt(e, pos) <= target)
    if (x === undefined) return end
    const line = lineAt(e, end)
    const left = layer.current!.getBoundingClientRect().left
    return search(start, end, (pos) => lineAt(e, pos) < line || e.view.coordsAtPos(pos).left - left <= x)
  }, [lineAt])

  /** Attached notes and pen drawings move to wherever their line went. */
  const follow = useCallback((e: Editor) => {
    if (inkAnchors.current.size) {
      const lines = new Map<number, number>() // drawings made together share a place in the text
      const moved = new Map<string, { page: number; y: number }>()
      for (const s of latest.current.ink) {
        const pos = inkAnchors.current.get(s.id)
        if (!s.anchor || pos === undefined) continue
        const line = lines.get(pos) ?? lineAt(e, pos)
        lines.set(pos, line)
        const page = Math.max(0, Math.floor(line / STRIDE))
        const y = line - page * STRIDE + s.anchor.dy
        if (Math.abs(page * STRIDE + y - s.page * STRIDE - s.y) > 0.5) moved.set(s.id, { page, y })
      }
      if (moved.size) setInk((all) => all.map((s) => (moved.has(s.id) ? { ...s, ...moved.get(s.id) } : s)))
    }
    if (!anchors.current.size) return
    const place = new Map<string, { page: number; y: number }>()
    for (const n of latest.current.notes) {
      const pos = anchors.current.get(n.id)
      if (!n.anchor || pos === undefined) continue
      const line = lineAt(e, pos)
      const page = Math.max(0, Math.floor(line / STRIDE))
      const y = clamp(line - page * STRIDE + n.anchor.dy, 0, PAGE_H - n.h)
      if (page !== n.page || Math.abs(y - n.y) > 0.5) place.set(n.id, { page, y })
    }
    if (place.size) setNotes((all) => all.map((n) => (place.has(n.id) ? { ...n, ...place.get(n.id) } : n)))
  }, [lineAt])

  // Formula numbers start with the lecture's place in the notebook.
  const order = app.lib.sections.filter((s) => s.notebook === book && !s.deleted).sort(byOrder).map((s) => s.id).join()
  const number = useRef(1)
  number.current = order.split(',').indexOf(initial.id) + 1
  const relabel = useCallback((e: Editor) => renumber(e.state.doc, e.view.dom, initial.id, number.current), [initial.id])
  useEffect(() => {
    let current = true
    void allContents().then((all) => {
      if (!current) return
      const texts = new Map(all.map((c) => [c.id, c.text]))
      readOthers(order.split(',').map((id, i) => ({ id, number: i + 1, text: texts.get(id) ?? null })).filter((l) => l.id !== initial.id))
      relabel(editor)
    })
    return () => void (current = false)
  }, [editor, order, initial.id, relabel])

  const measure = useCallback((e: Editor) => {
    if (!floats.current) return
    setTextPages(layoutPages(floats.current, e.view.dom))
    follow(e)
  }, [follow])

  // Autosave: shortly after each change, and at once when leaving.
  const flush = useCallback((leaving?: unknown) => {
    clearTimeout(timer.current)
    if (!timer.current) return
    timer.current = 0
    const { notes: list, ink: drawings, ...style } = latest.current
    const content: Content = {
      id: initial.id, text: editor.getJSON(), ...style, updated: Date.now(),
      notes: list.map((n) => (n.anchor ? { ...n, anchor: { ...n.anchor, pos: anchors.current.get(n.id) ?? n.anchor.pos } } : n)),
      ink: drawings.map((s) => (s.anchor ? { ...s, anchor: { ...s.anchor, pos: inkAnchors.current.get(s.id) ?? s.anchor.pos } } : s)),
    }
    if (leaving === true) keepForLater(content)
    putItems({ contents: [content] }).then(
      () => { if (!timer.current) setSaveState('saved') },
      (e) => {
        console.error(e)
        setSaveState('failed')
        timer.current ||= window.setTimeout(flush, 5000) // keep trying
      },
    )
  }, [editor, initial.id])
  const touch = useCallback(() => {
    setSaveState((s) => (s === 'failed' ? s : 'saving'))
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 350)
  }, [flush])

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush(true)
    const onLeave = () => flush(true)
    document.addEventListener('visibilitychange', onHide)
    addEventListener('pagehide', onLeave)
    addEventListener('paper-notes:flush', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      removeEventListener('pagehide', onLeave)
      removeEventListener('paper-notes:flush', flush)
      flush()
      clearTimeout(timer.current)
    }
  }, [flush])

  useEffect(() => {
    const onTransaction = ({ transaction }: { transaction: any }) => {
      if (transaction.docChanged) for (const [id, pos] of anchors.current) anchors.current.set(id, transaction.mapping.map(pos, 1))
      if (transaction.docChanged) for (const [id, pos] of inkAnchors.current) {
        // Enter in front of a line pushes the drawing down with it. Enter after a line leaves it there.
        const $at = transaction.before.resolve(clamp(pos, 0, transaction.before.content.size))
        inkAnchors.current.set(id, transaction.mapping.map(pos, $at.parentOffset === 0 && $at.parent.content.size ? 1 : -1))
      }
    }
    let shown = ''
    const outline = () => {
      const heads: Heading[] = []
      let block = 0
      editor.state.doc.descendants((n) => {
        if (n.type.name === 'heading' && n.textContent.trim()) heads.push({ text: n.textContent.trim(), level: n.attrs.level, block })
        if (n.isTextblock) block++
        return !n.isTextblock
      })
      const next = JSON.stringify(heads)
      if (next !== shown) onOutline(heads)
      shown = next
    }
    outline()
    const onUpdate = () => { relabel(editor); measure(editor); touch(); outline() }
    const onResize = () => measure(editor)
    const page = editor.view.dom
    page.addEventListener('block-resized', onResize)
    editor.on('transaction', onTransaction)
    editor.on('update', onUpdate)
    return () => {
      editor.off('transaction', onTransaction)
      editor.off('update', onUpdate)
      page.removeEventListener('block-resized', onResize)
    }
  }, [editor, measure, relabel, touch, onOutline])

  useLayoutEffect(() => {
    let current = true
    alignFontToRules(flow.current!, font, size).then(() => {
      if (!current) return
      measure(editor)
      setReady(true)
      document.documentElement.dataset.ready = `${font}-${size}`
    })
    return () => {
      current = false
      delete document.documentElement.dataset.ready
    }
  }, [editor, font, size, measure])

  const mounted = useRef(false)
  useEffect(() => {
    if (mounted.current) touch()
    mounted.current = true
  }, [notes, ink, font, size, paper, touch])
  const styled = useRef(false)
  useEffect(() => {
    if (styled.current) app.setStyle({ font, size, paper })
    styled.current = true
  }, [font, size, paper])

  // Come back to the same place after a reload, or go to a search result.
  const spot = `scroll:${initial.id}`
  useEffect(() => {
    if (!ready) return
    if (!jump) scrollTo(0, Number(sessionStorage.getItem(spot)) || 0)
    const keep = () => sessionStorage.setItem(spot, String(scrollY))
    addEventListener('scroll', keep, { passive: true })
    return () => removeEventListener('scroll', keep)
  }, [ready, spot])
  const showFormula = useCallback((id: string) => {
    const box = editor.view.dom.querySelector<HTMLElement>(`.formula[data-id="${CSS.escape(id)}"]`)
    if (!box) return
    scrollBy({ top: box.getBoundingClientRect().top - innerHeight / 2 + 60, behavior: 'smooth' })
    box.classList.remove('found')
    void box.offsetWidth // so the glow can start again
    box.classList.add('found')
  }, [editor])
  useEffect(() => {
    const page = editor.view.dom
    const onOpen = (e: Event) => {
      const f = findFormula((e as CustomEvent<string>).detail)
      if (!f) say.current('That formula was deleted')
      else if (f.section === initial.id) showFormula(f.id)
      else app.jumpTo(book, { section: f.section, formula: f.id })
    }
    const onCopy = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      const label = formulaLabel(id)
      const data = { 'text/plain': label, 'text/html': `<span data-to="${id}">${label}</span>` }
      navigator.clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(data).map(([type, text]) => [type, new Blob([text], { type })])))])
        .then(() => say.current(`${label} copied. Paste it where you want to mention it.`), () => say.current("That couldn't be copied. Use Insert, then Reference to a formula."))
    }
    page.addEventListener('open-formula', onOpen)
    page.addEventListener('copy-reference', onCopy)
    return () => {
      page.removeEventListener('open-formula', onOpen)
      page.removeEventListener('copy-reference', onCopy)
    }
  }, [app, book, editor, initial.id, showFormula])
  useEffect(() => {
    if (!ready || !jump) return
    if (jump.formula) return showFormula(jump.formula)
    if (jump.note) {
      const n = latest.current.notes.find((x) => x.id === jump.note)
      if (!n) return
      scrollTo({ top: layer.current!.getBoundingClientRect().top + scrollY + n.page * STRIDE + n.y + n.h / 2 - innerHeight / 2 })
      setFlash(n.id)
      const t = setTimeout(() => setFlash(''), 1800)
      return () => clearTimeout(t)
    }
    if (jump.block === undefined) return void scrollTo(0, 0)
    // Wait for the search window to close, because it hands the cursor back as it goes.
    const t = setTimeout(() => {
      let i = 0
      let start = -1
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock && i++ === jump.block) start = pos + 1
        return start < 0
      })
      if (start < 0) return
      const from = start + (jump.from ?? 0)
      const end = editor.state.doc.content.size
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, Math.min(from, end), Math.min(from + (jump.length ?? 0), end))))
      editor.view.focus()
      scrollBy({ top: editor.view.coordsAtPos(from).top - innerHeight / 2 })
    }, 30)
    return () => clearTimeout(t)
  }, [ready, jump?.key])

  const change = useCallback((id: string, patch: Partial<Note>) => setNotes((all) => all.map((n) => (n.id === id ? { ...n, ...patch } : n))), [])
  const raise = useCallback((id: string) => setNotes((all) => {
    const top = Math.max(...all.map((n) => n.z))
    const me = all.find((n) => n.id === id)
    return !me || (me.z === top && all.filter((n) => n.z === top).length === 1) ? all : all.map((n) => (n.id === id ? { ...n, z: top + 1 } : n))
  }), [])
  const back = useCallback((id: string) => setNotes((all) => {
    const low = Math.min(...all.map((n) => n.z))
    return all.map((n) => (n.id === id ? { ...n, z: low - 1 } : n))
  }), [])
  const overlaps = useCallback((id: string) => {
    // Measured on screen, so tilted notes count correctly enough
    const box = (n: string) => layer.current!.querySelector(`[data-note="${n}"]`)!.getBoundingClientRect()
    const a = box(id)
    return latest.current.notes.some((n) => {
      if (n.id === id) return false
      const b = box(n.id)
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    })
  }, [])
  const duplicate = useCallback((id: string) => setNotes((all) => {
    const n = all.find((x) => x.id === id)
    if (!n) return all
    return [...all, { ...n, id: newId(), anchor: undefined, x: Math.min(n.x + 22, PAGE_W - n.w), y: Math.min(n.y + 22, PAGE_H - n.h), z: Math.max(...all.map((x) => x.z)) + 1 }]
  }), [])
  const remove = (id: string) => {
    const gone = latest.current.notes.find((n) => n.id === id)
    if (!gone) return
    setNotes((all) => all.filter((n) => n.id !== id))
    app.say('Sticky note deleted', { label: 'Undo', run: () => setNotes((all) => (all.some((n) => n.id === id) ? all : [...all, gone])) })
  }

  /** Holds on to the text on the line beside the top of the note. */
  const attach = useCallback((id: string, on: boolean) => {
    const n = latest.current.notes.find((x) => x.id === id)
    if (!n) return
    if (!on) {
      anchors.current.delete(id)
      return change(id, { anchor: undefined })
    }
    const top = n.page * STRIDE + n.y
    const from = textAt(top + 20)
    anchors.current.set(id, from)
    change(id, { anchor: { pos: from, dy: top - lineAt(editor, from) } })
  }, [change, editor, lineAt, textAt])
  // Moving an attached note attaches it to the text at its new spot.
  const noteMoved = useCallback((id: string) => {
    if (anchors.current.has(id)) setTimeout(() => attach(id, true))
  }, [attach])

  const add = useCallback(() => {
    // Put it on the paper, near the middle of what is on screen.
    const top = innerHeight / 2 - layer.current!.getBoundingClientRect().top - 85
    const page = Math.max(0, Math.floor((top + 85) / STRIDE))
    const id = newId()
    setFresh(id)
    setNotes((all) => [...all, {
      id, page, w: 190, h: 170, text: '', fix: 'none',
      x: 480 + Math.round(Math.random() * 60),
      y: Math.min(Math.max(top - page * STRIDE, 20), PAGE_H - 190),
      tilt: Math.round((Math.random() * 6 - 3) * 10) / 10,
      color: all.length % COLOR_COUNT,
      z: Math.max(0, ...all.map((n) => n.z)) + 1,
    }])
  }, [])

  // ---- The pen. Its undo is separate from the text's, and lasts until the pen is put away. ----
  const steps = useRef<{ drawn?: string; rubbed?: Stroke[] }[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const rubbing = useRef<Stroke[]>([])
  const lastDrawn = useRef({ at: 0, pos: 0, box: bounds([0, 0]) })
  const draw = (s: Pick<Stroke, 'kind' | 'color' | 'w' | 'pts'>) => {
    const box = bounds(s.pts)
    const near = lastDrawn.current
    // Letters and arrows drawn one after the other stay together.
    const together = Date.now() - near.at < 2500 && box.x < near.box.right + 60 && box.right > near.box.x - 60 && box.y < near.box.bottom + 45 && box.bottom > near.box.y - 45
    const pos = together ? near.pos : textAt((box.y + box.bottom) / 2, (box.x + box.right) / 2)
    lastDrawn.current = { at: Date.now(), pos, box }
    const page = Math.max(0, Math.floor(((box.y + box.bottom) / 2) / STRIDE))
    const id = newId()
    inkAnchors.current.set(id, pos)
    steps.current.push({ drawn: id })
    setCanUndo(true)
    setInk((all) => [...all, { ...s, id, page, x: box.x, y: box.y - page * STRIDE, pts: fromCorner(s.pts, box.x, box.y), anchor: { pos, dy: box.y - lineAt(editor, pos) } }])
  }
  const rub = (x: number, y: number) => {
    const hit = latest.current.ink.filter((s) => !rubbing.current.includes(s) && touches(s, x - s.x, y - s.page * STRIDE - s.y))
    if (!hit.length) return
    rubbing.current.push(...hit)
    const gone = new Set(hit.map((s) => s.id))
    setInk((all) => all.filter((s) => !gone.has(s.id)))
  }
  const rubbed = () => {
    if (rubbing.current.length) steps.current.push({ rubbed: rubbing.current })
    rubbing.current = []
    setCanUndo(steps.current.length > 0)
  }
  const undoPen = () => {
    const step = steps.current.pop()
    setCanUndo(steps.current.length > 0)
    if (step) setInk((all) => (step.rubbed ? [...all, ...step.rubbed] : all.filter((s) => s.id !== step.drawn)))
  }
  const penOut = (out: boolean) => {
    steps.current = []
    lastDrawn.current.at = 0
    setCanUndo(false)
    setPen(out)
  }

  // ---- Studying ----
  const study = (on: boolean) => {
    if (on && !hasAnswers(editor)) return app.say('No answers marked yet. Select some words, right-click them, and choose Mark as an answer.')
    coverAnswers(editor, on)
    setCovering(on)
  }

  /** Pasting from a menu. The browser asks once whether that's allowed. */
  const paste = async (plain: boolean) => {
    try {
      const all = await navigator.clipboard.read()
      const read = async (type: string) => {
        const item = all.find((i) => i.types.includes(type))
        return item && (await item.getType(type))
      }
      editor.view.focus()
      const html = plain ? undefined : await (await read('text/html'))?.text()
      const text = await (await read('text/plain'))?.text()
      const image = await read('image/png')
      if (html && (text || !image)) editor.view.pasteHTML(html)
      else if (text) editor.view.pasteText(text)
      else if (image) await addPictures([new File([image], 'picture.png', { type: 'image/png' })])
    } catch (e) {
      console.warn(e)
      app.say(`The browser didn't allow pasting from here. Press Ctrl+${plain ? 'Shift+' : ''}V instead.`)
    }
  }

  // One list for the Tools menu and its shortcuts, like the one for Insert.
  const tools: (MenuItem & { code: string })[] = [
    { code: 'KeyP', keys: 'Alt+P', label: 'Pen', on: pen, run: () => penOut(!pen) },
    { code: 'KeyW', keys: 'Alt+W', label: 'Mark as an answer', run: () => { if (!toggleAnswer(editor)) app.say('First select the answer: words, a formula or a picture. Code cannot be hidden yet.') } },
    { code: 'KeyH', keys: 'Alt+H', label: 'Hide the answers', on: covering, run: () => study(!covering) },
    { code: 'KeyG', keys: 'Alt+G', label: 'Formula sheet', run: () => setPanel('formulas') },
    { code: 'Find', keys: 'Ctrl+H', label: 'Find and replace', run: () => setFinding((n) => n + 1) },
    { code: 'PDF', keys: 'Ctrl+P', label: 'Print or save as PDF', run: () => setPanel('pdf') },
  ]
  // One list for the Insert menu and its shortcuts. `code` is the key pressed with Alt.
  const inserts: (MenuItem & { code: string })[] = [
    { code: 'KeyN', keys: 'Alt+N', label: 'Sticky note', run: add },
    { code: 'Link', keys: 'Ctrl+K', label: 'Link', run: () => (canLink(editor) ? setPanel('link') : app.say("A link can't go here. Put the cursor in normal text first.")) },
    { code: 'KeyM', keys: 'Alt+M', label: 'Formula', run: () => insertFormula(editor) },
    { code: 'KeyR', keys: 'Alt+R', label: 'Reference to a formula', run: () => setPicking(true) },
    { code: 'KeyI', keys: 'Alt+I', label: 'Picture', run: () => pictures.current!.click() },
    { code: 'KeyB', keys: 'Alt+B', label: 'Table', run: () => insertTable(editor) },
    { code: 'KeyK', keys: 'Alt+K', label: 'Code', run: () => insertCode(editor) },
  ]
  const insertsNow = useRef(inserts)
  insertsNow.current = [...inserts, ...tools]
  useEffect(() => {
    const mouse = { x: -1, y: -1 }
    const onMove = (e: PointerEvent) => { mouse.x = e.clientX; mouse.y = e.clientY }
    const onKey = (e: KeyboardEvent) => {
      const own = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && CTRL[e.code]
      if (own) {
        // The browser would print the screen instead of the pages, search the web, or open its history.
        e.preventDefault()
        // A link belongs in the text, not in a sticky note or formula being written.
        const elsewhere = own === 'Link' && (e.target as HTMLElement).closest('input, textarea, math-field')
        if (!e.repeat && !elsewhere && !document.querySelector('dialog[open]')) insertsNow.current.find((i) => i.code === own)!.run()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'Slash' && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        return setPanel('keys')
      }
      const insert = e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && !document.querySelector('dialog[open]') && insertsNow.current.find((i) => i.code === e.code)
      if (insert) {
        e.preventDefault()
        if (!e.repeat) insert.run()
      }
      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && NOTE_KEYS.includes(e.code) && !document.querySelector('dialog[open]')) {
        // The note being written on comes first, then the one under the mouse.
        const target = document.activeElement?.closest('.note') ?? noteUnder(mouse)
        // With no note in play, leave the arrows and Delete to the text.
        if (!target && !e.code.startsWith('Key')) return
        e.preventDefault()
        if (e.repeat) return
        if (target) target.dispatchEvent(new CustomEvent('note-key', { detail: e.code }))
        else say.current('Point at a sticky note, or click it, then use the shortcut')
      }
    }
    addEventListener('keydown', onKey)
    addEventListener('pointermove', onMove)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('pointermove', onMove)
    }
  }, [])

  // Keep a page alive while a sticky note or drawing is on it, even if the text gets shorter.
  const pages = Math.max(textPages, notes.reduce((m, n) => Math.max(m, n.page + 1), 1), ink.reduce((m, s) => Math.max(m, s.page + 1), 1))

  const hits = useEditorState({ editor, selector: ({ editor: e }) => foundOnNotes(e) })
  const notesInOrder = finding ? [...notes].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x) : notes
  const writeNotes = (texts: NoteText[]) => setNotes((all) => all.map((n) => ({ ...n, text: texts.find((t) => t.id === n.id)?.text ?? n.text })))

  const bookNow = app.lib.notebooks.find((n) => n.id === book)!
  const where = copy.kind === 'drive' ? 'Google Drive' : 'Folder'
  const copyNote = copy.status === 'ask' ? `${where} copy is paused` : copy.status === 'error' ? `${where} copy isn't working` : ''

  return (
    <>
      <Toolbar editor={editor} font={font} size={size} setFont={setFont} setSize={setSize} paper={paper} setPaper={setPaper} inserts={inserts} tools={tools} showKeys={() => setPanel('keys')}>
        <Nav listOpen={listOpen} toggleList={toggleList} />
      </Toolbar>
      <div className={`status ${saveState}`} role="status">
        {saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : 'Not saved! Copy your latest text somewhere safe. Trying again…'}
        <span className="count"> · {plural(pages, 'page')}</span>
        {copyNote && <button onMouseDown={(e) => e.preventDefault()} onClick={() => (copy.status === 'ask' ? void allowCopy().catch((e) => app.say(e.message)) : app.openSettings())}>{copyNote}. {copy.status === 'ask' ? 'Continue' : 'Details'}</button>}
      </div>
      <input ref={pictures} type="file" accept="image/*" multiple hidden aria-label="Picture file" onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        void addPictures(files)
      }} />
      {picking && <FormulaPicker onClose={() => setPicking(false)} onPick={(to) => { setPicking(false); setTimeout(() => editor.chain().focus().insertContent([{ type: 'formulaRef', attrs: { to } }, { type: 'text', text: ' ' }]).run(), 30) }} />}
      {panel === 'keys' && <Shortcuts inserts={inserts} tools={tools} onClose={() => setPanel(null)} />}
      {panel === 'link' && <LinkPanel editor={editor} onClose={() => setPanel(null)} />}
      {finding > 0 && <FindBar editor={editor} notes={notesInOrder} setNotes={writeNotes} call={finding} say={app.say} onClose={() => setFinding(0)} />}
      {panel === 'formulas' && <FormulaSheet book={bookNow} onClose={() => setPanel(null)} />}
      {panel === 'pdf' && <PdfPanel book={bookNow} open={initial.id} pages={pages} page={clamp(Math.floor((innerHeight / 2 - layer.current!.getBoundingClientRect().top) / STRIDE) + 1, 1, pages)} onClose={() => setPanel(null)} />}
      <RightClick editor={editor} covering={covering} onPaste={paste} say={app.say} actions={{ answer: tools.find((t) => t.code === 'KeyW')!, hide: tools.find((t) => t.code === 'KeyH')!, link: inserts.find((i) => i.code === 'Link')! }} />
      {covering && !pen && (
        <div className="float-bar" role="toolbar" aria-label="Study tools">
          <span>Click a strip to see the answer</span>
          <button onClick={() => study(true)}>Cover all again</button>
          <button onClick={() => study(false)}>Done</button>
        </div>
      )}
      <main className="sheets" style={{ width: PAGE_W, height: (pages - 1) * STRIDE + PAGE_H, visibility: ready ? undefined : 'hidden' }}>
        {Array.from({ length: pages }, (_, i) => (
          <div key={i} className={`page ${paper}`} style={{ top: i * STRIDE, height: PAGE_H }}><span>{i + 1}</span></div>
        ))}
        <div className="flow" ref={flow} style={{ ['--line' as string]: `${LINE}px` }}>
          <div className="floats" ref={floats} aria-hidden />
          <EditorContent editor={editor} />
        </div>
        <InkLayer ink={ink} />
        <BoxBin editor={editor} onDeleted={(name) => app.say(`Deleted the ${name}. Ctrl+Z brings it back.`)} />
        <div className="note-layer" ref={layer}>
          {notes.map((n) => (
            <StickyNote
              key={n.id} note={n} autoFocus={n.id === fresh} flash={n.id === flash} hits={hits[n.id]}
              onChange={change} onRaise={raise} onDelete={remove} onDuplicate={duplicate} onBack={back} onAttach={attach} overlaps={overlaps} onMoved={noteMoved}
            />
          ))}
        </div>
        {pen && <Pen onDraw={draw} onRub={rub} onRubbed={rubbed} onUndo={undoPen} canUndo={canUndo} onClose={() => penOut(false)} />}
      </main>
    </>
  )
}

/** Which entry of the Insert and Tools menus each Ctrl key opens. */
const CTRL: Record<string, string> = { KeyP: 'PDF', KeyH: 'Find', KeyK: 'Link' }

const SIDES: Record<Side, [name: string, keys: string, icon: string]> = {
  left: ['Left', 'Ctrl+Shift+L', 'M2.5 4h11M2.5 8h7M2.5 12h9'],
  center: ['Center', 'Ctrl+Shift+E', 'M2.5 4h11M4.5 8h7M3.5 12h9'],
  right: ['Right', 'Ctrl+Shift+R', 'M2.5 4h11M6.5 8h7M4.5 12h9'],
}

function Toolbar({ editor, font, size, setFont, setSize, paper, setPaper, inserts, tools, showKeys, children }: {
  editor: Editor; font: FontId; size: SizeId
  setFont: (f: FontId) => void; setSize: (s: SizeId) => void
  paper: PaperId; setPaper: (p: PaperId) => void; inserts: MenuItem[]; tools: MenuItem[]; showKeys: () => void; children: ReactNode
}) {
  const app = useApp()
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive('heading', { level: 1 }), h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }),
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), highlight: e.isActive('highlight'),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), table: e.isActive('table'),
      side: sideOf(e),
      undo: e.can().undo(), redo: e.can().redo(),
    }),
  })
  const [menu, setMenu] = useState<{ at: DOMRect; items: MenuItem[] } | null>(null)
  const run = () => editor.chain().focus()
  const sideItems = (Object.keys(SIDES) as Side[]).map((s): MenuItem => ({ label: SIDES[s][0], keys: SIDES[s][1], on: on.side === s, run: () => setSide(editor, s) }))
  const tableItems: MenuItem[] = [
    { label: 'Add row below', keys: 'Tab in last cell', run: () => run().addRowAfter().run() },
    { label: 'Add column to the right', run: () => run().addColumnAfter().run() },
    { label: 'Delete this row', run: () => run().deleteRow().run() },
    { label: 'Delete this column', run: () => run().deleteColumn().run() },
    { label: 'Delete table', danger: true, run: () => run().deleteTable().run() },
  ]
  const M = (label: string, items: MenuItem[]) => (
    <button aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), items })}>{label} <Icon d="M4 6.5 8 10.5l4-4" size={11} /></button>
  )
  const B = (label: string, title: string, active: boolean, action: () => void, disabled = false) => (
    <button title={title} aria-label={title} aria-pressed={active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={action}>{label}</button>
  )
  return (
    <nav className="toolbar" aria-label="Writing tools">
      {children}
      <i />
      {B('↶', 'Undo (Ctrl+Z)', false, () => run().undo().run(), !on.undo)}
      {B('↷', 'Redo (Ctrl+Y)', false, () => run().redo().run(), !on.redo)}
      <i />
      {B('H1', 'Big heading (Ctrl+Alt+1)', on.h1, () => run().toggleHeading({ level: 1 }).run())}
      {B('H2', 'Heading (Ctrl+Alt+2)', on.h2, () => run().toggleHeading({ level: 2 }).run())}
      {B('H3', 'Small heading (Ctrl+Alt+3)', on.h3, () => run().toggleHeading({ level: 3 }).run())}
      <i />
      {B('B', 'Bold (Ctrl+B)', on.bold, () => run().toggleBold().run())}
      {B('I', 'Italic (Ctrl+I)', on.italic, () => run().toggleItalic().run())}
      {B('U', 'Underline (Ctrl+U)', on.underline, () => run().toggleUnderline().run())}
      {B('Mark', 'Highlighter (Ctrl+Shift+H)', on.highlight, () => run().toggleHighlight().run())}
      <i />
      <button
        aria-haspopup="menu" title="Align the text" aria-label={`Align: ${SIDES[on.side ?? 'left'][0]}`} disabled={!on.side}
        onMouseDown={(e) => e.preventDefault()} onClick={(e) => setMenu({ at: e.currentTarget.getBoundingClientRect(), items: sideItems })}
      ><Icon d={SIDES[on.side ?? 'left'][2]} size={16} /><Icon d="M4 6.5 8 10.5l4-4" size={11} /></button>
      {B('•', 'Bullets (Ctrl+Shift+8)', on.bullet, () => run().toggleBulletList().run())}
      {B('1.', 'Numbered list (Ctrl+Shift+7)', on.ordered, () => run().toggleOrderedList().run())}
      {B('☑', 'Checkboxes (Ctrl+Shift+9)', on.task, () => run().toggleTaskList().run())}
      <i />
      <select aria-label="Font" value={font} onChange={(e) => setFont(e.target.value as FontId)}>
        {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
      </select>
      <select aria-label="Text size" value={size} onChange={(e) => setSize(e.target.value as SizeId)}>
        {Object.keys(SIZES).map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
      </select>
      <select aria-label="Paper" value={paper} onChange={(e) => setPaper(e.target.value as PaperId)}>
        {Object.entries(PAPERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <i />
      {M('Insert', inserts)}
      {on.table ? M('Table', tableItems) : B('Table', 'New table (Alt+B)', false, () => insertTable(editor))}
      {B('+ Note', 'New sticky note (Alt+N)', false, inserts[0].run)}
      {B('Pen', 'Pen (Alt+P)', !!tools[0].on, tools[0].run)}
      {M('Tools', tools.slice(1))}
      <i />
      <button onClick={app.openSearch} title="Search all notebooks (Ctrl+Shift+F)">Search</button>
      <button onClick={app.openSettings}>Settings</button>
      <button className="info" title="Keyboard shortcuts (Ctrl+/)" aria-label="Keyboard shortcuts" onClick={showKeys}><Icon d="M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM8 7.5v3.7M8 4.8v.01" size={17} /></button>
      {menu && <Menu at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
    </nav>
  )
}

/** The top note at this spot. Not `:hover`, because a lifted note lets the mouse through to the text. */
const noteUnder = (at: { x: number; y: number }) =>
  [...document.querySelectorAll<HTMLElement>('.note')]
    .filter((n) => { const b = n.getBoundingClientRect(); return at.x >= b.left && at.x <= b.right && at.y >= b.top && at.y <= b.bottom })
    .sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0]
const imagesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'))
