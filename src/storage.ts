import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { JSONContent } from '@tiptap/core'
import { KINDS, type Stroke } from './ink'
import { FONTS, LOOKS, PAPERS, SIZES, type FontId, type LookId, type PaperId, type SizeId } from './paper'

/** Raise when the shape of saved data changes, and convert older data in cleanLibrary(). */
export const SCHEMA = 7 // 2 added pictures, formulas, code and tables; 3 pen drawings and answers; 4 raised and lowered letters; 5 formulas in a sentence; 6 important points; 7 also code, pictures and notes

export type Note = {
  id: string
  page: number // which page it is stuck to, counted from 0
  x: number // position from that page's top-left corner, never from the screen
  y: number
  w: number
  h: number
  tilt: number
  tiltBefore?: number // its angle before it was straightened, to go back to
  color: number
  z: number
  text: string
  fix?: 'none' | 'tape' | 'pin'
  points?: [from: number, to: number][] // parts of its text that are in the revision sheet
  anchor?: { pos: number; dy: number } // attached to this place in the text, this far below its line
}
export type Notebook = { id: string; name: string; cover: number; order: number; created: number; deleted?: number }
export type Section = { id: string; notebook: string; title: string; order: number; created: number; deleted?: number }
export type PageStyle = { font: FontId; size: SizeId; paper: PaperId }
export type Content = PageStyle & { id: string; text: JSONContent | null; notes: Note[]; ink?: Stroke[]; updated: number }
export type Settings = {
  look: LookId
  style: PageStyle // used for new lectures
  firstUse: number
  lastBackup?: number
  folderLater?: boolean // the user said "not now" to saving in a folder
  menusHidden?: boolean // only the toolbar shows over the page
}
export type Library = { notebooks: Notebook[]; sections: Section[] }
export type Backup = Library & { app: 'paper-notes'; stamp: string; schema: number; savedAt: number; contents: Content[]; look: LookId; images?: { id: string; data: string }[] }
/** Pictures live outside the text, so typing never has to save them again. They never change. */
export type Picture = { id: string; blob: Blob }

interface Shape extends DBSchema {
  notebooks: { key: string; value: Notebook }
  sections: { key: string; value: Section }
  contents: { key: string; value: Content }
  kv: { key: string; value: any }
  images: { key: string; value: Picture }
}

export const newId = () => crypto.randomUUID()
export const DEFAULT_STYLE: PageStyle = { font: 'patrick', size: 'medium', paper: 'lined' }

let opened: Promise<IDBPDatabase<Shape>> | undefined
const db = () =>
  (opened ??= openDB<Shape>('paper-notes', 2, {
    upgrade(d, from) {
      if (from < 1) {
        d.createObjectStore('notebooks', { keyPath: 'id' })
        d.createObjectStore('sections', { keyPath: 'id' })
        d.createObjectStore('contents', { keyPath: 'id' })
        d.createObjectStore('kv')
      }
      if (from < 2) d.createObjectStore('images', { keyPath: 'id' })
    },
    blocking: (_old, _new, event) => {
      ;(event.target as IDBDatabase).close()
      opened = undefined
    },
    terminated: () => (opened = undefined),
  }).catch((e) => {
    opened = undefined
    throw e
  }))

// ---- Anyone who needs to know that something was saved (the folder copy) ----
const listeners = new Set<() => void>()
export const onSaved = (f: () => void) => (listeners.add(f), () => void listeners.delete(f))
const announce = () => listeners.forEach((f) => f())

// ---- Writes happen one at a time, and reads wait for them ----
let queue: Promise<unknown> = Promise.resolve()
function write<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}
export const allWritten = () => queue

export const getKey = async (key: string) => (await db()).get('kv', key)
export const setKey = (key: string, value: unknown) =>
  write(async () => {
    const d = await db()
    await (value === undefined ? d.delete('kv', key) : d.put('kv', value, key))
  })

// ---- Closing the page can cut off a database write, so the last edit is also kept in a spot that saves instantly ----
const RESCUE = 'paper-notes:unsaved'
export function keepForLater(c: Content) {
  try {
    localStorage.setItem(RESCUE, JSON.stringify(c))
  } catch (e) {
    console.error(e) // too long for it; the normal save is still on its way
  }
}
async function rescue() {
  const raw = localStorage.getItem(RESCUE)
  if (!raw) return
  const c: Content = JSON.parse(raw)
  const d = await db()
  const stored = await d.get('contents', c.id)
  // Only for a lecture that still exists, and only if the normal save didn't make it.
  if ((await d.get('sections', c.id)) && (!stored || stored.updated < c.updated)) await putItems({ contents: [c] })
  localStorage.removeItem(RESCUE)
}

export async function openLibrary(): Promise<Library & { settings: Settings }> {
  await rescue().catch(console.error)
  await bringOverFirstPage()
  await dropUnusedImages().catch(console.error)
  const d = await db()
  const [notebooks, sections, saved] = await Promise.all([d.getAll('notebooks'), d.getAll('sections'), d.get('kv', 'settings')])
  const settings: Settings = { look: 'lamplight', style: DEFAULT_STYLE, firstUse: Date.now(), ...saved }
  if (!saved) await setKey('settings', settings)
  return { notebooks, sections, settings }
}

export const putItems = (items: Partial<Library> & { contents?: Content[] }) =>
  write(async () => {
    const tx = (await db()).transaction(['notebooks', 'sections', 'contents'], 'readwrite')
    await Promise.all([
      ...(items.notebooks ?? []).map((n) => tx.objectStore('notebooks').put(n)),
      ...(items.sections ?? []).map((s) => tx.objectStore('sections').put(s)),
      ...(items.contents ?? []).map((c) => tx.objectStore('contents').put(c)),
      tx.done,
    ])
  }).then(announce)

const DAY = 86_400_000
export const BIN_DAYS = 30
/** How many days something stays in the bin, counted from now. 0 or less means its time is over. */
export const daysLeft = (deleted: number) => Math.ceil((deleted + BIN_DAYS * DAY - Date.now()) / DAY)
/** What has been in the bin too long. A notebook takes all its lectures along. */
export function expired(lib: Library): [notebooks: string[], sections: string[]] {
  const over = (x: { deleted?: number }) => x.deleted !== undefined && daysLeft(x.deleted) <= 0
  const books = lib.notebooks.filter(over).map((n) => n.id)
  return [books, lib.sections.filter((s) => over(s) || books.includes(s.notebook)).map((s) => s.id)]
}

/** Permanent. Only called from the bin after asking, and for what `expired` finds. */
export const eraseItems = (notebooks: string[], sections: string[]) =>
  write(async () => {
    const tx = (await db()).transaction(['notebooks', 'sections', 'contents'], 'readwrite')
    await Promise.all([
      ...notebooks.map((id) => tx.objectStore('notebooks').delete(id)),
      ...sections.flatMap((id) => [tx.objectStore('sections').delete(id), tx.objectStore('contents').delete(id)]),
      tx.done,
    ])
  }).then(announce)

export async function getContent(id: string) {
  await queue
  return (await db()).get('contents', id)
}
export async function allContents() {
  await queue
  return (await db()).getAll('contents')
}

// ---- Pictures ----
export const putImages = (list: Picture[]) =>
  write(async () => {
    const tx = (await db()).transaction('images', 'readwrite')
    await Promise.all([...list.map((i) => tx.store.put(i)), tx.done])
  })
export const getImage = async (id: string) => (await (await db()).get('images', id))?.blob

/** Every picture used in these lectures. */
export function imageIds(contents: Content[]) {
  const ids = new Set<string>()
  const walk = (n: JSONContent) => {
    if (n.type === 'image' && n.attrs?.img) ids.add(n.attrs.img)
    n.content?.forEach(walk)
  }
  contents.forEach((c) => c.text && walk(c.text))
  return ids
}
/** Deleted pictures are kept until the next start, so undo can bring them back. */
const dropUnusedImages = () =>
  write(async () => {
    const tx = (await db()).transaction(['contents', 'images', 'kv'], 'readwrite')
    const before: Backup | undefined = await tx.objectStore('kv').get('beforeRestore')
    const used = imageIds([...(await tx.objectStore('contents').getAll()), ...(before?.contents ?? [])])
    for (const id of await tx.objectStore('images').getAllKeys()) if (!used.has(id)) await tx.objectStore('images').delete(id)
    await tx.done
  })

const asDataUrl = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(r.result as string)
    r.onerror = () => fail(r.error)
    r.readAsDataURL(blob)
  })
function fromDataUrl(data: string) {
  const [head, body] = data.split(',')
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: head.slice(5, head.indexOf(';')) })
}

// ---- Backup and restore ----
/** A backup file holds its pictures. The automatic copy stores them separately (see copy.ts). */
export async function exportWithPictures(): Promise<Backup> {
  const data = await exportLibrary()
  const images: Backup['images'] = []
  for (const id of imageIds(data.contents)) {
    const blob = await getImage(id)
    if (blob) images.push({ id, data: await asDataUrl(blob) })
  }
  return { ...data, images }
}
export async function exportLibrary(): Promise<Backup> {
  dispatchEvent(new Event('paper-notes:flush')) // include what was typed a moment ago
  await queue
  const tx = (await db()).transaction(['notebooks', 'sections', 'contents', 'kv'])
  const [notebooks, sections, contents, settings] = await Promise.all([
    tx.objectStore('notebooks').getAll(), tx.objectStore('sections').getAll(), tx.objectStore('contents').getAll(), tx.objectStore('kv').get('settings'),
  ])
  // The stamp comes first, so the folder copy can be recognised without reading all of it.
  return { app: 'paper-notes', stamp: newId(), schema: SCHEMA, savedAt: Date.now(), notebooks, sections, contents, look: settings?.look ?? 'lamplight' }
}

/** Replaces everything in one go: if any part fails, nothing changes. What was here is kept for undo. */
export async function importLibrary(b: Backup) {
  const pictures = (b.images ?? []).map((i): Picture => ({ id: i.id, blob: fromDataUrl(i.data) }))
  const before = await exportLibrary()
  await putImages(pictures)
  localStorage.removeItem(RESCUE)
  await write(async () => {
    const tx = (await db()).transaction(['notebooks', 'sections', 'contents', 'kv'], 'readwrite')
    const kv = tx.objectStore('kv')
    const settings = await kv.get('settings')
    await Promise.all([
      tx.objectStore('notebooks').clear(), tx.objectStore('sections').clear(), tx.objectStore('contents').clear(),
      ...b.notebooks.map((n) => tx.objectStore('notebooks').put(n)),
      ...b.sections.map((s) => tx.objectStore('sections').put(s)),
      ...b.contents.map((c) => tx.objectStore('contents').put(c)),
      kv.put({ ...settings, look: b.look }, 'settings'),
      kv.put(before, 'beforeRestore'),
      tx.done,
    ])
  })
  announce()
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) ? v : or)
const pick = <T extends string>(v: unknown, from: Record<T, unknown>, or: T) => (typeof v === 'string' && v in from ? (v as T) : or)

/** Checks a backup file before anything is replaced. Throws a message people can understand. */
export function cleanLibrary(raw: string): Backup {
  let d: unknown
  try {
    d = JSON.parse(raw)
  } catch {
    throw new Error("This file is damaged or isn't a Paper Notes backup.")
  }
  if (!isObj(d) || d.app !== 'paper-notes' || ![d.notebooks, d.sections, d.contents].every(Array.isArray)) throw new Error("This isn't a Paper Notes backup file.")
  if (num(d.schema, 0) > SCHEMA) throw new Error('This backup was made by a newer version of Paper Notes. Reload the app to update it, then try again.')
  const withId = (list: unknown[]) => list.filter((v): v is Record<string, any> => isObj(v) && typeof v.id === 'string' && v.id !== '')
  const stamps = (v: Record<string, any>) => ({ order: num(v.order, 0), created: num(v.created, 0), ...(typeof v.deleted === 'number' && { deleted: v.deleted }) })
  const notebooks = withId(d.notebooks).map((v): Notebook => ({ id: v.id, name: String(v.name ?? 'Notebook'), cover: num(v.cover, 0), ...stamps(v) }))
  const known = new Set(notebooks.map((n) => n.id))
  const sections = withId(d.sections).filter((v) => known.has(v.notebook)).map((v): Section => ({ id: v.id, notebook: v.notebook, title: String(v.title ?? 'Lecture'), ...stamps(v) }))
  const contents = withId(d.contents).map((v): Content => ({
    id: v.id,
    text: isObj(v.text) ? v.text : null,
    notes: withId(Array.isArray(v.notes) ? v.notes : []).map((n): Note => ({
      id: n.id, page: Math.max(0, Math.floor(num(n.page, 0))), x: num(n.x, 100), y: num(n.y, 100), w: num(n.w, 190), h: num(n.h, 170),
      tilt: num(n.tilt, 0), color: num(n.color, 0), z: num(n.z, 1), text: String(n.text ?? ''), fix: pick(n.fix, { none: 1, tape: 1, pin: 1 } as Record<'none' | 'tape' | 'pin', 1>, 'none'),
      ...(Array.isArray(n.points) && { points: n.points.filter((p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger) && p[0] >= 0 && p[0] < p[1]) }),
      ...(typeof n.tiltBefore === 'number' && { tiltBefore: num(n.tiltBefore, 0) }),
      ...(isObj(n.anchor) && { anchor: { pos: num(n.anchor.pos, 0), dy: num(n.anchor.dy, 0) } }),
    })),
    ink: withId(Array.isArray(v.ink) ? v.ink : []).filter((s) => Array.isArray(s.pts) && s.pts.length >= 2 && s.pts.length % 2 === 0 && s.pts.every(Number.isFinite)).map((s): Stroke => ({
      id: s.id, kind: pick(s.kind, KINDS, 'pen'), color: Math.max(0, Math.floor(num(s.color, 0))), w: num(s.w, 3), page: Math.max(0, Math.floor(num(s.page, 0))), x: num(s.x, 0), y: num(s.y, 0), pts: s.pts,
      ...(isObj(s.anchor) && { anchor: { pos: num(s.anchor.pos, 0), dy: num(s.anchor.dy, 0) } }),
    })),
    font: pick(v.font, FONTS, 'patrick'), size: pick(v.size, SIZES, 'medium'), paper: pick(v.paper, PAPERS, 'lined'), updated: num(v.updated, 0),
  }))
  return { app: 'paper-notes', stamp: String(d.stamp ?? ''), schema: SCHEMA, savedAt: num(d.savedAt, 0), notebooks, sections, contents, look: pick(d.look, LOOKS, 'lamplight'),
    images: withId(Array.isArray(d.images) ? d.images : []).filter((i) => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(i.data)).map((i) => ({ id: i.id, data: i.data })),
  }
}

/** The page written during steps 1 and 2 becomes a notebook. The old copy is left alone. */
async function bringOverFirstPage() {
  const d = await db()
  if (await d.get('kv', 'broughtOver')) return
  const names = (await indexedDB.databases()).map((x) => x.name)
  let old: any
  if (names.includes('paper-notes-proof')) {
    const p = await openDB('paper-notes-proof')
    if (p.objectStoreNames.contains('sections')) old = await p.get('sections', 'proof')
    p.close()
    if (!old) await deleteDB('paper-notes-proof')
  }
  if (old) {
    const now = Date.now()
    const notebook: Notebook = { id: newId(), name: 'My first notebook', cover: 0, order: 0, created: now }
    const section: Section = { id: newId(), notebook: notebook.id, title: 'Try-out page', order: 0, created: now }
    const content: Content = { ...DEFAULT_STYLE, id: section.id, text: old.text, notes: old.notes ?? [], font: old.font ?? 'patrick', size: old.size ?? 'medium', paper: old.paper ?? 'lined', updated: now }
    await putItems({ notebooks: [notebook], sections: [section], contents: [content] })
  }
  await setKey('broughtOver', true)
}
