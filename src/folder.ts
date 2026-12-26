import { dayName, Plain, usePlaceFromNowOn, type Place } from './copy'
import { getKey, setKey } from './storage'

/** Saving into a folder on the laptop. The rules about when to save are in copy.ts. */
const FILE = 'paper-notes.json'
const OLDER = 'Older copies'
const PICTURES = 'Pictures'
const DATED = /^paper-notes \d{4}-\d\d-\d\d\.json$/
const OWN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const KEEP = 30

type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>
  keys(): AsyncIterable<string>
}
export const folderSupported = 'showDirectoryPicker' in window
const missing = (e: unknown) => (e as DOMException)?.name === 'NotFoundError'

async function readFile(from: FileSystemDirectoryHandle, name: string) {
  try {
    return await (await from.getFileHandle(name)).getFile()
  } catch (e) {
    if (missing(e)) return null
    throw e
  }
}
async function writeFile(to: FileSystemDirectoryHandle, name: string, data: string | Blob) {
  // The browser writes to a temporary file and swaps it in on close, so a crash can't leave half a file.
  const out = await (await to.getFileHandle(name, { create: true })).createWritable()
  try {
    await out.write(data)
    await out.close()
  } catch (e) {
    await out.abort().catch(() => {})
    throw e
  }
}

function folderPlace(dir: Dir): Place {
  const sub = async (name: string) => (await dir.getDirectoryHandle(name, { create: true })) as Dir
  const names = async (d: Dir) => {
    const all: string[] = []
    for await (const n of d.keys()) all.push(n)
    return all
  }
  const read = async () => (await (await readFile(dir, FILE))?.text()) ?? ''
  return {
    kind: 'folder', name: dir.name, wait: 4000, read,
    allow: async () => (await dir.requestPermission({ mode: 'readwrite' })) === 'granted',
    async stamp() {
      const file = await readFile(dir, FILE)
      if (!file) return undefined
      // The stamp is at the very start, so there's no need to read everything.
      return /"stamp":"([^"]*)"/.exec(await file.slice(0, 200).text())?.[1] ?? 'unreadable'
    },
    async write(text) {
      try {
        await writeFile(dir, FILE, text)
      } catch (e) {
        throw missing(e) ? new Plain('The folder was moved or deleted.') : e
      }
    },
    async keepOlder() {
      const older = await sub(OLDER)
      const name = `paper-notes ${dayName(Date.now())}.json`
      if (await readFile(older, name)) return
      const current = await readFile(dir, FILE)
      if (current) await writeFile(older, name, current)
      const dated = (await names(older)).filter((n) => DATED.test(n)).sort()
      for (const n of dated.slice(0, -KEEP)) await older.removeEntry(n)
    },
    async setAside() {
      await writeFile(await sub(OLDER), `set aside ${dayName(Date.now())} ${Date.now()}.json`, await read())
      await dir.removeEntry(FILE)
    },
    async images() {
      const all = await sub(PICTURES)
      const found = new Map<string, number>()
      // Only the app's own files count, not something that was put there by hand.
      for (const n of (await names(all)).filter((x) => OWN.test(x))) found.set(n, (await readFile(all, n))?.lastModified ?? Date.now())
      return found
    },
    putImage: async (id, blob) => writeFile(await sub(PICTURES), id, blob),
    getImage: async (id) => (await readFile(await sub(PICTURES), id)) ?? undefined,
    dropImage: async (id) => (await sub(PICTURES)).removeEntry(id),
    async eachCopy(read) {
      const older = await sub(OLDER)
      for (const n of (await names(older)).filter((x) => x.endsWith('.json'))) read((await (await readFile(older, n))?.text()) ?? '')
    },
  }
}

export async function lastFolder() {
  const dir: Dir | undefined = await getKey('folder')
  return dir && { place: folderPlace(dir), ready: (await dir.queryPermission({ mode: 'readwrite' })) === 'granted' }
}

export async function chooseFolder() {
  let dir: Dir
  try {
    dir = await (window as any).showDirectoryPicker({ id: 'paper-notes', mode: 'readwrite', startIn: 'documents' })
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return // closed the window without choosing
    throw e
  }
  await setKey('drive', undefined)
  await setKey('folder', dir)
  await usePlaceFromNowOn(folderPlace(dir))
}
