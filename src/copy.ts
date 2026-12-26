import { useSyncExternalStore } from 'react'
import { cleanLibrary, exportLibrary, getImage, getKey, imageIds, importLibrary, onSaved, putImages, setKey, type Backup, type Picture } from './storage'

/**
 * Keeps a second copy of everything outside the browser: in Google Drive (drive.ts) or in a folder
 * (folder.ts). Safety rule: notes there are only overwritten if this browser wrote them last, which
 * is checked with a stamp. Anything else becomes a question for the user.
 */
export interface Place {
  kind: 'folder' | 'drive'
  name: string
  wait: number // how long to collect changes before saving, in ms
  /** Asks the user for permission again. Only call this from a click. */
  allow(): Promise<boolean>
  /** Prolongs a permission that is running out, without asking anything. Only call this from a click. */
  renew?(): Promise<boolean>
  /** Stamp of the notes there, or undefined when there are none. */
  stamp(): Promise<string | undefined>
  read(): Promise<string>
  write(text: string, stamp: string): Promise<void>
  /** Once a day, copies the current notes aside before they are replaced. */
  keepOlder(): Promise<void>
  /** Moves the current notes out of the way, never deleting them. */
  setAside(): Promise<void>
  /** Pictures never change, so each is stored once under its id. Gives the time each was put there. */
  images(): Promise<Map<string, number>>
  putImage(id: string, blob: Blob): Promise<void>
  getImage(id: string): Promise<Blob | undefined>
  dropImage(id: string): Promise<void>
  /** Reads every other copy of the notes that is kept there: the dated ones and those set aside. */
  eachCopy(read: (text: string) => void): Promise<void>
}
/** Saving can't go on until the user clicks something. */
export class NeedsUser extends Error {}
/** An error whose message is written for the user. */
export class Plain extends Error {}

export type CopyState = {
  status: 'none' | 'ok' | 'saving' | 'ask' | 'conflict' | 'error'
  kind?: Place['kind']
  name?: string
  savedAt?: number
  waiting?: boolean // the newest changes are not there yet
  found?: Backup // what conflicting notes hold
  message?: string
}

let state: CopyState = { status: 'none' }
let place: Place | undefined
let sent: Set<string> | undefined // pictures known to be there already
const watchers = new Set<() => void>()
const set = (s: CopyState) => {
  state = s
  watchers.forEach((f) => f())
}
const about = (p: Place) => ({ kind: p.kind, name: p.name })
export const useCopy = () => useSyncExternalStore((f) => (watchers.add(f), () => void watchers.delete(f)), () => state)

export const dayName = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const stampKey = (p: Place) => `${p.kind}Stamps`

let timer = 0
let running: Promise<void> | undefined
let dirty = false

function schedule(wait = place?.wait ?? 0) {
  if (!place || state.status === 'ask' || state.status === 'conflict' || state.status === 'none') return
  dirty = true
  if (!state.waiting) set({ ...state, waiting: true })
  timer ||= window.setTimeout(() => void saveCopy(), wait)
}

export function saveCopy(): Promise<void> {
  clearTimeout(timer)
  timer = 0
  return (running ??= run().finally(() => {
    running = undefined
    if (dirty && state.status === 'ok') schedule()
  }))
}

async function run() {
  if (!place) return
  const p = place
  // The user may switch to another place while a save is on its way.
  const report = (s: Omit<CopyState, 'kind' | 'name'>) => { if (place === p) set({ ...about(p), ...s }) }
  dirty = false
  try {
    report({ status: 'saving', savedAt: state.savedAt })
    const mine: string[] = (await getKey(stampKey(p))) ?? []
    const there = await p.stamp()
    if (there !== undefined && !mine.includes(there)) return report(await conflict(p))
    if (there !== undefined) await p.keepOlder()
    const data = await exportLibrary()
    // Pictures go first, so the notes never mention one that isn't there.
    sent ??= new Set((await p.images()).keys())
    for (const id of imageIds(data.contents)) {
      if (sent.has(id)) continue
      const blob = await getImage(id)
      if (blob) await p.putImage(id, blob)
      sent.add(id)
    }
    // Remember both the old and new stamp first, in case the app closes in the middle.
    await setKey(stampKey(p), [there, data.stamp].filter((s) => s !== undefined))
    await p.write(JSON.stringify(data), data.stamp)
    report({ status: 'ok', savedAt: data.savedAt, waiting: dirty })
    await dropSparePictures(p, data).catch(console.warn) // not important enough to bother anyone with
  } catch (e) {
    dirty = true
    if (e instanceof NeedsUser || (e as DOMException)?.name === 'NotAllowedError') return report({ status: 'ask', savedAt: state.savedAt })
    console.error(e)
    report({ status: 'error', message: e instanceof Plain ? e.message : "The copy can't be saved right now. Trying again soon." })
    timer ||= window.setTimeout(() => void saveCopy(), 30_000)
  }
}

const WEEK = 7 * 86_400_000
/**
 * Once a week, removes pictures that nothing there needs any more. One is only removed when it has
 * been there for a week and neither the notes, their bin, nor any older copy mentions it. If a
 * single copy can't be read, nothing is removed.
 */
async function dropSparePictures(p: Place, data: Backup) {
  const key = `${p.kind}Tidied`
  if (Date.now() - ((await getKey(key)) ?? 0) < WEEK) return
  await setKey(key, Date.now() - WEEK + WEEK / 7) // if it doesn't work out, tomorrow is soon enough
  const before: Backup | undefined = await getKey('beforeRestore')
  const used = imageIds([...data.contents, ...(before?.contents ?? [])])
  // The week also protects pictures another device has just sent, before the notes that show them.
  const spare = new Set([...(await p.images())].filter(([id, added]) => !used.has(id) && Date.now() - added > WEEK).map(([id]) => id))
  if (spare.size)
    await p.eachCopy((text) => {
      if (!text.includes('"app":"paper-notes"')) throw new Error("An older copy can't be read, so no pictures were removed")
      for (const id of spare) if (text.includes(id)) spare.delete(id)
    })
  if (place !== p || (spare.size && (await p.stamp()) !== data.stamp)) return // someone else saved meanwhile
  for (const id of spare) {
    sent?.delete(id) // if undo brings it back, it is sent again
    await p.dropImage(id)
  }
  await setKey(key, Date.now())
}

async function conflict(p: Place): Promise<CopyState> {
  const text = await p.read()
  try {
    return { status: 'conflict', found: cleanLibrary(text) }
  } catch (e) {
    return { status: 'conflict', message: (e as Error).message }
  }
}

/** For Ctrl+S: copies everything now instead of a few seconds from now, and tells how it went. */
export async function saveCopyNow(): Promise<CopyState> {
  if (!place || state.status === 'ask' || state.status === 'conflict') return state
  await running // one that is on its way may have missed the last words
  await saveCopy()
  return state
}

/** Start at app launch with the place used last time, if any. */
export async function startCopy(last: Place | undefined, ready: boolean) {
  onSaved(() => schedule())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && dirty && state.status === 'ok') void saveCopy()
  })
  // No need to wait for the next try when the internet comes back.
  addEventListener('online', () => { if (state.status === 'error') void saveCopy() })
  if (!last) return
  place = last
  set({ ...about(last), status: ready ? 'ok' : 'ask' })
  if (ready) schedule(1500)
}
export async function usePlaceFromNowOn(p: Place) {
  clearTimeout(timer)
  timer = 0
  await running
  place = p
  sent = undefined
  set({ ...about(p), status: 'ok' })
  await saveCopy()
}
export async function allowCopy() {
  const p = place
  if (!p || !(await p.allow()) || place !== p) return
  set({ ...about(p), status: 'ok', savedAt: state.savedAt })
  await saveCopy()
}
/** Called with clicks the user makes anyway, so that they are hardly ever asked to continue. */
export async function renewCopy() {
  const p = place
  if (!p?.renew || state.status === 'conflict' || !(await p.renew()) || place !== p) return
  if (state.status !== 'ask') return
  set({ ...about(p), status: 'ok', savedAt: state.savedAt })
  await saveCopy()
}
export async function stopCopy() {
  clearTimeout(timer)
  timer = 0
  place = undefined
  sent = undefined
  await Promise.all([setKey('folder', undefined), setKey('drive', undefined)])
  set({ status: 'none' })
}

/** Stores the pictures of the notes found there in this browser. */
async function bringPictures(found: Backup, p: Place) {
  const pictures: Picture[] = []
  for (const id of imageIds(found.contents)) {
    if (await getImage(id)) continue
    const blob = await p.getImage(id)
    if (blob) pictures.push({ id, blob })
  }
  await putImages(pictures)
}
/** Bring the notes found there into this browser. */
export async function takeFoundNotes() {
  if (!state.found || !place) return
  const { found } = state
  const p = place
  await bringPictures(found, p)
  await importLibrary(found)
  await setKey(stampKey(p), [found.stamp])
  set({ ...about(p), status: 'ok', savedAt: found.savedAt })
}
/** Puts both together with `merge`, here and there. The notes found there are also set aside as they were. */
export async function keepBoth(merge: (here: Backup, found: Backup) => Backup) {
  if (!state.found || !place) return
  const { found } = state
  await bringPictures(found, place)
  await importLibrary(merge(await exportLibrary(), found))
  await keepBrowserNotes()
}
/** Keep this browser's notes. The other ones are set aside, never lost. */
export async function keepBrowserNotes() {
  if (!place) return
  await place.setAside()
  sent = undefined // another device may have removed some
  set({ ...about(place), status: 'ok' })
  await saveCopy()
}
