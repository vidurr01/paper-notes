import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import type { JSONContent } from '@tiptap/core'
import { byOrder, plural, useApp } from './app-context'
import { loadMath } from './blocks'
import { formulaLabel } from './formulas'
import { entriesOf, type Entry } from './points'
import { buildLectures, printOnly } from './print'
import { allContents, type Notebook, type Section } from './storage'
import { Modal } from './ui'

const lecturesOf = (all: Section[], book: string) => all.filter((s) => s.notebook === book && !s.deleted).sort(byOrder)

type Draw = (latex: string) => string
const TAGS: Record<string, keyof JSX.IntrinsicElements> = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', highlight: 'mark', superscript: 'sup', subscript: 'sub' }
/** A piece of a sentence, with its looks and its small formulas. */
function Piece({ node, draw }: { node: JSONContent; draw: Draw | null }) {
  if (node.type === 'mathInline') return <span dangerouslySetInnerHTML={{ __html: draw ? draw(`\\textstyle ${node.attrs!.latex}`) : '' }} />
  if (node.type === 'formulaRef') return formulaLabel(node.attrs!.to)
  if (node.type !== 'text') return ' '
  return (node.marks ?? []).reduce<ReactNode>((inside, m) => {
    const Tag = TAGS[m.type]
    return Tag ? <Tag>{inside}</Tag> : inside
  }, node.text)
}

/** Every formula and every important point of the notebook, by lecture. */
export function RevisionSheet({ book, onClose }: { book: Notebook; onClose: () => void }) {
  const app = useApp()
  const [draw, setDraw] = useState<Draw | null>(null)
  const [groups, setGroups] = useState<{ s: Section; list: Entry[] }[] | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    dispatchEvent(new Event('paper-notes:flush')) // include what was marked a moment ago
    void allContents().then((all) => {
      const texts = new Map(all.map((c) => [c.id, c.text]))
      setGroups(lecturesOf(app.lib.sections, book.id).map((s) => ({ s, list: entriesOf(texts.get(s.id) ?? null) })).filter((g) => g.list.length))
    })
  }, [app.lib, book.id])
  // The part that draws formulas is big, so a notebook without any does without it.
  const needsMath = !!groups?.some((g) => g.list.some((e) => 'formula' in e || e.words.some((w) => w.type === 'mathInline')))
  useEffect(() => {
    if (needsMath) void loadMath().then((m) => setDraw(() => (latex: string) => m.convertLatexToMarkup(latex)))
  }, [needsMath])

  function print() {
    const page = document.createElement('div')
    page.className = 'print sheet-print'
    page.append(Object.assign(document.createElement('h1'), { textContent: `${book.name}: revision sheet` }), sheet.current!.cloneNode(true))
    void printOnly(page, `${book.name} revision sheet`)
  }
  const go = (s: Section, e: Entry) => {
    onClose()
    app.jumpTo(book.id, 'formula' in e ? { section: s.id, formula: e.formula } : { section: s.id, block: e.block, from: e.from, length: e.length })
  }
  return (
    <Modal title={`${book.name}: revision sheet`} onClose={onClose} wide>
      {groups?.length === 0 && <p>Nothing here yet. Select an important sentence in your notes, right-click it, and choose <b>Add to revision sheet</b>. Formulas you write with Alt+M come here by themselves.</p>}
      <div className="formula-list revision-sheet" ref={sheet}>
        {groups?.map(({ s, list }) => (
          <section key={s.id}>
            <h3>{s.title}</h3>
            {list.map((e, i) => 'formula' in e ? (
              <button key={i} title="Go to this formula" onClick={() => go(s, e)}>
                <b>{formulaLabel(e.formula)}</b>
                <span dangerouslySetInnerHTML={{ __html: draw ? draw(e.latex) : '' }} />
              </button>
            ) : (
              <button key={i} className="fact" title="Go to this point" onClick={() => go(s, e)}>
                <b aria-hidden>★</b>
                <span>{e.words.map((w, n) => <Piece key={n} node={w} draw={draw} />)}</span>
              </button>
            ))}
          </section>
        ))}
      </div>
      {!!groups?.length && <div className="answers"><button className="main" disabled={needsMath && !draw} onClick={print}>Print or save as PDF</button></div>}
    </Modal>
  )
}

/** Reads "1-3, 5" as pages 1, 2, 3 and 5. Gives back a sentence when it can't. */
function readPages(text: string, last: number): Set<number> | string {
  const pages = new Set<number>()
  for (const part of text.split(/[,;]/).map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(part)
    if (!m) return 'Write the pages like this: 1-3, 5'
    const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])].sort((x, y) => x - y)
    if (a < 1 || b > last) return `This lecture has ${plural(last, 'page')}, so choose from 1 to ${last}.`
    for (let i = a; i <= b; i++) pages.add(i)
  }
  return pages.size ? pages : 'Write the pages you want, like this: 1-3, 5'
}

/** Asks which pages to print and how they should look. */
export function PdfPanel({ book, open, pages, page, onClose }: { book: Notebook; open: string; pages: number; page: number; onClose: () => void }) {
  const app = useApp()
  const [which, setWhich] = useState('all')
  const [range, setRange] = useState('')
  const [look, setLook] = useState('paper')
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const lectures = lecturesOf(app.lib.sections, book.id)

  async function make() {
    const whole = which === 'book'
    const only = which === 'range' ? readPages(range, pages) : which === 'page' ? new Set([page]) : undefined
    if (typeof only === 'string') return setProblem(only)
    setProblem('')
    setBusy('Getting the pages ready…')
    try {
      dispatchEvent(new Event('paper-notes:flush')) // include what was typed a moment ago
      const saved = new Map((await allContents()).map((c) => [c.id, c]))
      const wanted = (whole ? lectures : lectures.filter((s) => s.id === open)).flatMap((s) => saved.get(s.id) ?? [])
      const print = await buildLectures(wanted, look === 'plain', (i) => wanted.length > 1 && setBusy(`Getting lecture ${i + 1} of ${wanted.length} ready…`), only)
      const title = whole ? book.name : `${book.name}, ${lectures.find((s) => s.id === open)?.title}${only ? ` (${only.size > 1 ? `pages ${range}` : `page ${[...only]}`})` : ''}`
      onClose()
      await printOnly(print, title)
    } catch (e) {
      console.error(e)
      setBusy('')
      setProblem("The pages couldn't be made. Your notes are fine. Reload the app and try again.")
    }
  }
  const pick = (name: string, value: string, set: (v: string) => void, options: [string, string, ReactNode][]) => (
    <fieldset className="picks" disabled={!!busy}>
      <legend>{name}</legend>
      {options.map(([id, label, hint]) => (
        <label key={id}><input type="radio" name={name} checked={value === id} onChange={() => { set(id); setProblem('') }} /><span>{label}<small>{hint}</small></span></label>
      ))}
    </fieldset>
  )
  return (
    <Modal title="Print or save as PDF" onClose={onClose}>
      {pick('Pages', which, setWhich, [
        ['all', 'All', plural(pages, 'page')],
        ['page', 'Current page', `Page ${page}`],
        ['range', 'Custom', (
          <input
            className="range" aria-label="Pages to print" placeholder="Like 1-3, 5" value={range}
            onFocus={() => setWhich('range')} onChange={(e) => { setRange(e.target.value); setProblem('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void make() } }}
          />
        )],
        ['book', 'Whole notebook', plural(lectures.length, 'lecture')],
      ])}
      {pick('Look', look, setLook, [['paper', 'Paper', 'With the lines and colors you see'], ['plain', 'Plain white', 'Saves ink when printing']])}
      <p className="hint">The print window opens next. Pick your printer there, or <b>Save as PDF</b> to get a file.</p>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="answers">
        <button className="main" data-start disabled={!!busy} onClick={() => void make()}>{busy || 'Continue'}</button>
      </div>
    </Modal>
  )
}
