import type { JSONContent } from '@tiptap/core'
import { byOrder, plural } from './app-context'
import { fullText } from './extensions'
import { cleanLibrary, newId, type Backup, type Content, type Section } from './storage'

/**
 * Adds the notes in a file to the ones that are here. Nothing here is ever changed, moved or
 * removed: a lecture that differs from the one here is added beside it as a copy. New lectures go
 * to the end, so formula numbers stay as they were. What was in the file's bin is left out.
 */
export type Added = { library: Backup; notebooks: number; lectures: number; copies: string[] }

/** Says in one line what was added. */
export function tellAdded({ notebooks, lectures, copies }: Added): string {
  const some = (n: number, one: string) => (n ? [plural(n, one)] : [])
  const what = [...some(notebooks, 'notebook'), ...some(lectures, 'lecture')].join(' and ')
  return `Added ${what}.${copies.length ? ` ${copies.length === 1 ? `"${copies[0]}" is` : `${copies.length} of them are`} beside your own, because the two are different.` : ''}`
}

const change = (node: JSONContent, f: (n: JSONContent) => JSONContent): JSONContent => {
  const next = f(node)
  return next.content ? { ...next, content: next.content.map((c) => change(c, f)) } : next
}
const EMPTY = 'empty'
/** Equal for lectures that hold the same, whatever their hidden ids are. Font and paper don't count. */
function gist(c: Content | undefined): string {
  if (!c) return EMPTY
  const text = fullText(c.text)
  if (!text && !c.notes.length && !c.ink?.length) return EMPTY
  const seen = new Map<string, number>()
  const number = (id: string) => seen.get(id) ?? seen.set(id, seen.size).get(id)
  if (text) change(text, (n) => (n.type === 'formula' && number(n.attrs!.id), n))
  const plain = text && change(text, (n) =>
    n.type === 'formula' ? { ...n, attrs: { ...n.attrs, id: number(n.attrs!.id) } }
    : n.type === 'formulaRef' ? { ...n, attrs: { to: seen.get(n.attrs!.to) ?? 'elsewhere' } }
    : n)
  const bare = (list: { id: string }[]) => list.map((x) => ({ ...x, id: 0 }))
  return JSON.stringify([plain, bare(c.notes), bare(c.ink ?? [])])
}

export function addNotes(here: Backup, file: Backup, from = 'file'): Added {
  const notebooks = [...here.notebooks]
  const sections = [...here.sections]
  const fresh: Content[] = []
  const done: Omit<Added, 'library'> = { notebooks: 0, lectures: 0, copies: [] }
  const formulas = new Map<string, string>() // copies need formula ids of their own

  // Checked the same way as the file, so that only real differences count.
  const mine = new Map(cleanLibrary(JSON.stringify(here)).contents.map((c) => [c.id, gist(c)]))
  const theirs = new Map(file.contents.map((c) => [c.id, c]))
  const gists = new Map<string, string>()
  for (const s of here.sections) gists.set(s.id, mine.get(s.id) ?? EMPTY)
  const after = (list: { order: number }[]) => Math.max(-1, ...list.map((x) => x.order)) + 1

  for (const b of file.notebooks.filter((n) => !n.deleted).sort(byOrder)) {
    const taken = notebooks.find((n) => n.id === b.id)
    // One that is in the bin here stays there. A copy made by an earlier add is used again.
    let book = taken?.deleted ? notebooks.find((n) => !n.deleted && n.created === b.created && n.name === b.name) : taken
    const known = !!book
    if (!book) {
      book = { ...b, id: taken ? newId() : b.id, order: after(notebooks.filter((n) => !n.deleted)) }
      notebooks.push(book)
      done.notebooks++
    }
    const home = book.id
    for (const s of file.sections.filter((x) => x.notebook === b.id && !x.deleted).sort(byOrder)) {
      const c = theirs.get(s.id)
      const what = gist(c)
      const same = sections.find((x) => x.id === s.id)
      // Lectures of a binned notebook aren't marked themselves, but they are out of sight too.
      const twin = same && !same.deleted && notebooks.some((n) => n.id === same.notebook && !n.deleted)
      const there = sections.filter((x) => x.notebook === home && !x.deleted)
      if (twin && (what === EMPTY || what === gists.get(s.id))) continue
      if (known && what !== EMPTY && there.some((x) => gists.get(x.id) === what)) continue
      if (known && same && what === EMPTY) continue
      const added: Section = { ...s, id: same ? newId() : s.id, notebook: home, order: after(there), title: twin ? `${s.title} (from ${from})` : s.title }
      sections.push(added)
      gists.set(added.id, what)
      done.lectures++
      if (twin) done.copies.push(added.title)
      if (!c) continue
      fresh.push({ ...c, id: added.id })
      if (same && c.text) change(c.text, (n) => (n.type === 'formula' && n.attrs?.id && formulas.set(n.attrs.id, newId()), n))
    }
  }
  const renamed = fresh.map((c) => {
    if (!c.text || !formulas.size) return c
    const copied = !here.contents.some((x) => x.id === c.id) && !theirs.has(c.id)
    return { ...c, text: change(c.text, (n) => {
      const key = n.type === 'formula' && copied ? 'id' : n.type === 'formulaRef' ? 'to' : null
      const next = key && formulas.get(n.attrs![key])
      return next ? { ...n, attrs: { ...n.attrs, [key]: next } } : n
    }) }
  })
  const ids = new Set(renamed.map((c) => c.id))
  return { ...done, library: { ...here, notebooks, sections, contents: [...here.contents.filter((c) => !ids.has(c.id)), ...renamed], images: file.images } }
}
