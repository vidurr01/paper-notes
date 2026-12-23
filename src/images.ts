import { getImage, newId, putImages } from './storage'

const LONGEST = 1800 // sharp on the page and in print, without filling the disk
const LARGEST = 4_500_000 // bytes; Google Drive takes files of up to 5 MB in one piece

export type NewImage = { img: string; ratio: number; w: number }

/** Shrinks a picture if needed and stores it. Throws a message people can understand. */
export async function addImage(file: Blob): Promise<NewImage> {
  const url = URL.createObjectURL(file)
  const el = new Image()
  el.src = url
  try {
    await el.decode()
  } catch {
    throw new Error("This picture can't be read. Try a PNG or JPG.")
  } finally {
    URL.revokeObjectURL(url)
  }
  const width = el.naturalWidth || 600
  const height = el.naturalHeight || 400
  let blob = file
  const shrink = Math.min(1, LONGEST / Math.max(width, height))
  const plain = /^image\/(png|jpeg|webp|gif)$/.test(file.type)
  if (!plain || shrink < 1 || file.size > 600_000) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * shrink)
    canvas.height = Math.round(height * shrink)
    canvas.getContext('2d')!.drawImage(el, 0, 0, canvas.width, canvas.height)
    const smaller = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.9))
    if (smaller && (!plain || shrink < 1 || smaller.size < file.size)) blob = smaller
  }
  if (blob.size > LARGEST) throw new Error('This picture is too large. Make it smaller and try again.')
  const img = newId()
  await putImages([{ id: img, blob }])
  const ratio = height / width
  return { img, ratio, w: Math.round(Math.min(width, 460, 480 / ratio)) }
}

const urls = new Map<string, Promise<string | undefined>>()
export function imageUrl(id: string) {
  if (!urls.has(id)) {
    urls.set(id, getImage(id).then((b) => {
      if (!b) urls.delete(id) // it may arrive later with a restored backup
      return b && URL.createObjectURL(b)
    }))
  }
  return urls.get(id)!
}
