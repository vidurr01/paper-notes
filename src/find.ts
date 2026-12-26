import { Extension, type Editor } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import type { Node as DocNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { fold } from './search'

/** Find and replace in the open lecture. The marks on the page are decorations and are never saved. */
type Range = { from: number; to: number }
type Find = { words: string; exact: boolean; hits: Range[]; at: number; marks: DecorationSet }
/** `from` picks the first match at or after a place in the text. */
type Change = { words: string; exact: boolean; from: number } | { at: number }
const key = new PluginKey<Find>('find')
const NOTHING: Find = { words: '', exact: false, hits: [], at: 0, marks: DecorationSet.empty }

function look(doc: DocNode, words: string, exact: boolean): Range[] {
  const hits: Range[] = []
  if (!words) return hits
  const same = exact ? (s: string) => s : fold
  const wanted = same(words)
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true
    // Line breaks and formula mentions take one place each, as in the document, so places match.
    const text = same(block.textBetween(0, block.content.size, undefined, '\ufffc'))
    for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + wanted.length)) hits.push({ from: pos + 1 + i, to: pos + 1 + i + wanted.length })
    return false
  })
  return hits
}
const firstFrom = (hits: Range[], from: number) => Math.max(0, hits.findIndex((h) => h.from >= from))
const draw = (doc: DocNode, f: Omit<Find, 'marks'>): Find =>
  ({ ...f, marks: DecorationSet.create(doc, f.hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === f.at ? 'hit now' : 'hit' }))) })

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
          const { words, exact } = change ?? now
          if (!words) return NOTHING
          const hits = look(tr.doc, words, exact)
          const from = change ? change.from : tr.mapping.map(now.hits[now.at]?.from ?? 0)
          return draw(tr.doc, { words, exact, hits, at: firstFrom(hits, from) })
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
/** Brings the current match into view, unless it can be seen already. */
function show(editor: Editor) {
  const { hits, at } = key.getState(editor.state)!
  if (!hits[at]) return
  const { top, bottom } = editor.view.coordsAtPos(hits[at].from)
  if (top < 130 || bottom > innerHeight - 60) scrollBy({ top: top - innerHeight / 2 })
}
export function find(editor: Editor, words: string, exact: boolean) {
  const { state } = editor
  const now = key.getState(state)!
  const from = now.hits[now.at]?.from ?? state.selection.from
  editor.view.dispatch(state.tr.setMeta(key, { words, exact, from } satisfies Change))
  show(editor)
}
export function step(editor: Editor, by: 1 | -1) {
  const { hits, at } = key.getState(editor.state)!
  if (!hits.length) return
  editor.view.dispatch(editor.state.tr.setMeta(key, { at: (at + by + hits.length) % hits.length } satisfies Change))
  show(editor)
}

/** Changes one match or all of them in a single step, so one undo brings everything back. */
export function replace(editor: Editor, text: string, all: boolean): number {
  const { hits, at, words, exact } = key.getState(editor.state)!
  const chosen = all ? hits : hits.slice(at, at + 1)
  if (!chosen.length) return 0
  const { tr, schema, doc } = editor.state
  // From the last to the first, so the places of the others stay right.
  for (const h of [...chosen].reverse()) {
    // The new words keep the look of the first letter they replace.
    if (text) tr.replaceWith(h.from, h.to, schema.text(text, doc.nodeAt(h.from)!.marks))
    else tr.delete(h.from, h.to)
  }
  closeHistory(tr) // undo takes back only this, not also what was typed just before
  tr.setMeta('preventAutolink', true)
  tr.setMeta(key, { words, exact, from: chosen[0].from + text.length } satisfies Change)
  editor.view.dispatch(tr)
  if (!all) show(editor)
  return chosen.length
}
/** Takes the marks away and leaves the current match selected. */
export function stopFinding(editor: Editor) {
  if (editor.isDestroyed) return
  const { words, hits, at } = key.getState(editor.state)!
  if (!words) return
  const { tr, doc } = editor.state
  if (hits[at]) tr.setSelection(TextSelection.create(doc, hits[at].from, hits[at].to))
  editor.view.dispatch(tr.setMeta(key, { words: '', exact: false, from: 0 } satisfies Change))
}
