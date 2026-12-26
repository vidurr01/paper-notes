import { Extension, type Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import type { Node as DocNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { replaceIn, spotsIn, tidy } from './latex'
import { replaceSpans, type Span } from './points'
import { fold } from './search'

/**
 * Find and replace in everything written in the open lecture: text, tables, code, formulas and
 * sticky notes. The marks on the page are never saved.
 */
export type NoteText = { id: string; text: string; points?: Span[] }
/** `from` is a place in the text. In formulas and notes, `start` and `end` count letters. */
type Hit =
  | { kind: 'text'; from: number; to: number }
  | { kind: 'formula'; from: number; start: number; end: number }
  | { kind: 'note'; id: string; start: number; end: number }
/** Something to compare hits with: the text comes first, then the notes in their order. */
type Place = [part: 0 | 1, at: number, start: number]
type Find = { words: string; exact: boolean; notes: NoteText[]; hits: Hit[]; at: number; marks: DecorationSet }
type Change = { words?: string; exact?: boolean; notes?: NoteText[]; near?: Place } | { at: number }
const key = new PluginKey<Find>('find')
const NOTHING: Find = { words: '', exact: false, notes: [], hits: [], at: 0, marks: DecorationSet.empty }

function look(doc: DocNode, { words, exact, notes }: Pick<Find, 'words' | 'exact' | 'notes'>): Hit[] {
  const hits: Hit[] = []
  if (!words) return hits
  const same = exact ? (s: string) => s : fold
  const wanted = same(words)
  const each = (text: string, found: (start: number, end: number) => void) => {
    const t = same(text)
    for (let i = t.indexOf(wanted); i >= 0; i = t.indexOf(wanted, i + wanted.length)) found(i, i + wanted.length)
  }
  doc.descendants((block, pos) => {
    if (block.type.name === 'formula') for (const s of spotsIn(tidy(block.attrs.latex), words, exact)) hits.push({ kind: 'formula', from: pos, ...s })
    if (!block.isTextblock) return true
    // Line breaks, formula mentions and formulas take one place each, as in the document, so places match.
    const here: Exclude<Hit, { kind: 'note' }>[] = []
    each(block.textBetween(0, block.content.size, undefined, '\ufffc'), (a, b) => here.push({ kind: 'text', from: pos + 1 + a, to: pos + 1 + b }))
    block.forEach((n, at) => { if (n.type.name === 'mathInline') for (const s of spotsIn(tidy(n.attrs.latex), words, exact)) here.push({ kind: 'formula', from: pos + 1 + at, ...s }) })
    hits.push(...here.sort((a, b) => a.from - b.from))
    return false
  })
  for (const n of notes) each(n.text, (start, end) => hits.push({ kind: 'note', id: n.id, start, end }))
  return hits
}
const placeOf = (h: Hit, notes: NoteText[]): Place =>
  h.kind === 'note' ? [1, notes.findIndex((n) => n.id === h.id), h.start] : [0, h.from, h.kind === 'formula' ? h.start : 0]
const before = (a: Place, b: Place) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) < 0

function draw(doc: DocNode, f: Omit<Find, 'marks'>): Find {
  const now = f.hits[f.at]
  const marks: Decoration[] = []
  let last = -1
  for (const h of f.hits) {
    if (h.kind === 'text') marks.push(Decoration.inline(h.from, h.to, { class: h === now ? 'hit now' : 'hit' }))
    if (h.kind !== 'formula' || h.from === last) continue
    last = h.from // one mark for the whole formula
    marks.push(Decoration.node(h.from, h.from + 1, { class: now?.kind === 'formula' && now.from === h.from ? 'hit now' : 'hit' }))
  }
  return { ...f, marks: DecorationSet.create(doc, marks) }
}

export const Finder = Extension.create({
  name: 'finder',
  addProseMirrorPlugins: () => [
    new Plugin<Find>({
      key,
      state: {
        init: () => NOTHING,
        apply(tr, now) {
          const change: Change | undefined = tr.getMeta(key)
          if (change && 'at' in change) return draw(tr.doc, { ...now, at: change.at })
          if (!change && (!tr.docChanged || !now.words)) return now
          const next = { words: now.words, exact: now.exact, notes: now.notes, ...change }
          if (!next.words) return { ...NOTHING, notes: next.notes }
          let near = change?.near
          if (!near && now.hits[now.at]) {
            near = placeOf(now.hits[now.at], now.notes)
            if (near[0] === 0) near[1] = tr.mapping.map(near[1])
          }
          const hits = look(tr.doc, next)
          const at = near ? Math.max(0, hits.findIndex((h) => !before(placeOf(h, next.notes), near))) : 0
          return draw(tr.doc, { words: next.words, exact: next.exact, notes: next.notes, hits, at })
        },
      },
      props: { decorations: (state) => key.getState(state)!.marks },
    }),
  ],
})

export const found = (editor: Editor) => {
  const { hits, at } = key.getState(editor.state)!
  return { count: hits.length, at }
}
/** The matches on each sticky note, for the notes to draw themselves. */
export type NoteHit = { start: number; end: number; now: boolean }
export function foundOnNotes(editor: Editor): Record<string, NoteHit[]> {
  const { hits, at } = key.getState(editor.state)!
  const on: Record<string, NoteHit[]> = {}
  hits.forEach((h, i) => { if (h.kind === 'note') (on[h.id] ??= []).push({ start: h.start, end: h.end, now: i === at }) })
  return on
}

const change = (editor: Editor, c: Change) => editor.view.dispatch(editor.state.tr.setMeta(key, c))
/** Brings the current match into view, unless it can be seen already. */
function show(editor: Editor) {
  const { hits, at } = key.getState(editor.state)!
  const h = hits[at]
  if (!h) return
  const { top, bottom } =
    h.kind === 'text' ? editor.view.coordsAtPos(h.from)
    : h.kind === 'formula' ? (editor.view.nodeDOM(h.from) as HTMLElement).getBoundingClientRect()
    : document.querySelector(`[data-note="${CSS.escape(h.id)}"]`)!.getBoundingClientRect()
  if (top < 180 || bottom > innerHeight - 60) scrollBy({ top: (top + bottom) / 2 - innerHeight / 2 })
}
export function find(editor: Editor, words: string, exact: boolean) {
  const { hits, at } = key.getState(editor.state)!
  change(editor, { words, exact, near: hits[at] ? undefined : [0, editor.state.selection.from, 0] })
  show(editor)
}
/** Tells the search what is written on the sticky notes now. */
export const readNotes = (editor: Editor, notes: NoteText[]) => change(editor, { notes })
export function step(editor: Editor, by: 1 | -1) {
  const { hits, at } = key.getState(editor.state)!
  if (!hits.length) return
  change(editor, { at: (at + by + hits.length) % hits.length })
  show(editor)
}

export type Replaced = {
  count: number
  broken: number // matches left alone, because the new words would break their formula
  notes: NoteText[] // sticky notes with their new text, for the caller to save
  inText: boolean
}
/** Changes one match or all of them. In the text it is a single step for undo. */
export function replace(editor: Editor, words: string, all: boolean): Replaced {
  const now = key.getState(editor.state)!
  const chosen = all ? now.hits : now.hits.slice(now.at, now.at + 1)
  const done: Replaced = { count: 0, broken: 0, notes: [], inText: false }
  if (!chosen.length) return done
  const { tr, schema, doc } = editor.state
  // From the last to the first, so the places of the others stay right.
  for (const h of [...chosen].reverse()) {
    if (h.kind !== 'text') continue
    // The new words keep the look of the first letter they replace.
    if (words) tr.replaceWith(h.from, h.to, schema.text(words, doc.nodeAt(h.from)!.marks))
    else tr.delete(h.from, h.to)
    done.count++
  }
  const formulas = Map.groupBy(chosen.filter((h) => h.kind === 'formula'), (h) => h.from)
  let grown = 0
  for (const [pos, spots] of formulas) {
    const old = tidy(doc.nodeAt(pos)!.attrs.latex)
    const latex = replaceIn(old, spots, words)
    if (latex === null) {
      done.broken += spots.length
      continue
    }
    tr.setNodeAttribute(tr.mapping.map(pos), 'latex', latex)
    grown = latex.length - old.length
    done.count += spots.length
  }
  for (const [id, spots] of Map.groupBy(chosen.filter((h) => h.kind === 'note'), (h) => h.id)) {
    const note = now.notes.find((n) => n.id === id)!
    let { text } = note
    for (const s of [...spots].reverse()) text = text.slice(0, s.start) + words + text.slice(s.end)
    done.notes.push({ id, text, points: replaceSpans(note.points, spots, words.length, note.text.length) })
    done.count += spots.length
  }
  done.inText = tr.docChanged
  if (tr.docChanged) closeHistory(tr) // undo takes back only this, not also what was typed just before
  tr.setMeta('preventAutolink', true)
  // Go on after the new words, which may hold the searched ones.
  const first = chosen[0]
  const near = placeOf(first, now.notes)
  if (first.kind === 'text') near[1] += words.length
  else near[2] = first.end + (first.kind === 'note' ? words.length - (first.end - first.start) : done.broken ? 0 : grown)
  const notes = now.notes.map((n) => done.notes.find((d) => d.id === n.id) ?? n)
  editor.view.dispatch(tr.setMeta(key, { near, notes } satisfies Change))
  if (!all) show(editor)
  return done
}
/** Takes the marks away and leaves the current match selected. */
export function stopFinding(editor: Editor) {
  if (editor.isDestroyed) return
  const { words, hits, at } = key.getState(editor.state)!
  if (!words) return
  const { tr, doc } = editor.state
  const h = hits[at]
  if (h?.kind === 'text') tr.setSelection(TextSelection.create(doc, h.from, h.to))
  if (h?.kind === 'formula') tr.setSelection(NodeSelection.create(doc, h.from))
  editor.view.dispatch(tr.setMeta(key, { words: '' } satisfies Change))
}
