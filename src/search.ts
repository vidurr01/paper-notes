import type { JSONContent } from '@tiptap/core'
import { allContents, type Library } from './storage'

export type Jump = { section: string; block?: number; from?: number; length?: number; note?: string; formula?: string; picture?: number }
export type Hit = Jump & { notebook: string; where: string; kind: 'title' | 'text' | 'note'; before: string; match: string; after: string }

/** Lower case without accents, keeping every letter in the same place. */
export const fold = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => c.normalize('NFD').charAt(0)).toLowerCase()

/** The text of each paragraph or heading, in order. A line break counts as one character, as in the editor. */
export function textBlocks(node: JSONContent | null, out: string[] = []): string[] {
  if (!node) return out
  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') out.push((node.content ?? []).map((c) => c.text ?? ' ').join(''))
  else node.content?.forEach((c) => textBlocks(c, out))
  return out
}

export async function buildIndex(lib: Library) {
  const contents = new Map((await allContents()).map((c) => [c.id, c]))
  const books = new Map(lib.notebooks.filter((n) => !n.deleted).map((n) => [n.id, n]))
  return lib.sections
    .filter((s) => !s.deleted && books.has(s.notebook))
    .sort((a, b) => books.get(a.notebook)!.order - books.get(b.notebook)!.order || a.order - b.order)
    .map((s) => {
      const c = contents.get(s.id)
      return { section: s, book: books.get(s.notebook)!, blocks: textBlocks(c?.text ?? null), notes: c?.notes ?? [] }
    })
}

export function search(index: Awaited<ReturnType<typeof buildIndex>>, query: string, limit = 80): Hit[] {
  const phrase = fold(query.trim())
  const words = phrase.split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const hits: Hit[] = []
  for (const { section, book, blocks, notes } of index) {
    const test = (text: string, kind: Hit['kind'], place: Partial<Jump>) => {
      const t = fold(text)
      if (!words.every((w) => t.includes(w))) return
      const whole = t.indexOf(phrase)
      const from = whole >= 0 ? whole : t.indexOf(words[0])
      const length = whole >= 0 ? phrase.length : words[0].length
      const start = Math.max(0, from - 45)
      hits.push({
        section: section.id, notebook: book.id, where: `${book.name}, ${section.title}`, kind, ...place, from, length,
        before: (start ? '…' : '') + text.slice(start, from), match: text.slice(from, from + length),
        after: text.slice(from + length, from + length + 70) + (text.length > from + length + 70 ? '…' : ''),
      })
    }
    test(section.title, 'title', {})
    notes.forEach((n) => test(n.text, 'note', { note: n.id }))
    blocks.forEach((b, i) => test(b, 'text', { block: i }))
    if (hits.length >= limit) break
  }
  return hits.slice(0, limit)
}
