import { dayName } from './copy'
import { cleanLibrary, exportWithPictures, getImage, imageIds, type Backup, type Library } from './storage'

const DAY = 86_400_000

export async function downloadBackup() {
  const data = await exportWithPictures()
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `Paper Notes backup ${dayName(data.savedAt)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
export const readBackup = async (file: File): Promise<Backup> => cleanLibrary(await file.text())

/** How many pictures its notes mention that are neither in the file nor here. The automatic copy keeps them in separate files. */
export async function missingPictures(b: Backup) {
  const inside = new Set(b.images?.map((i) => i.id))
  const lost = await Promise.all([...imageIds(b.contents)].filter((id) => !inside.has(id)).map(async (id) => !(await getImage(id))))
  return lost.filter(Boolean).length
}

export const contains = (b: Library) => {
  const books = b.notebooks.filter((n) => !n.deleted)
  const ids = new Set(books.map((n) => n.id))
  return { notebooks: books.length, lectures: b.sections.filter((s) => !s.deleted && ids.has(s.notebook)).length }
}
/** Days without any second copy, or 0 when there's nothing to worry about. */
export function daysUnprotected(lib: Library, copied: boolean, lastBackup: number | undefined, firstUse: number) {
  if (copied || !lib.notebooks.some((n) => !n.deleted)) return 0
  const days = Math.floor((Date.now() - (lastBackup ?? firstUse)) / DAY)
  return days >= 7 ? days : 0
}
