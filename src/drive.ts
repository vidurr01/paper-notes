import { dayName, NeedsUser, Plain, usePlaceFromNowOn, type Place } from './copy'
import { getKey, setKey } from './storage'

/**
 * Saving into the user's own Google Drive, straight from the browser. The app asks only for
 * `drive.file`, which lets it see files it made itself and nothing else in the Drive.
 * Google gives permission for about an hour at a time, and only a server could get more. Renewing it
 * needs a click, so it rides along with clicks the user makes anyway (see renewCopy in copy.ts).
 */

/** From console.cloud.google.com. It names the app and is not a secret, so it may be public. */
const CLIENT_ID = '317686808549-heu6pd3jb2e92vr8atrers51a12lufp8.apps.googleusercontent.com'

const clientId: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || CLIENT_ID
export const driveReady = clientId !== ''
const SCOPE = 'https://www.googleapis.com/auth/drive.file'
const API = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const KEEP = 30
const SMALL = 5_000_000 // Google's limit for sending a file in one piece

// ---- Permission ----
const TOKEN = 'paper-notes:google'
type Token = { value: string; until: number }
function token(): string {
  const t: Token | null = JSON.parse(localStorage.getItem(TOKEN) ?? 'null')
  if (!t || t.until < Date.now() + 60_000) throw new NeedsUser()
  return t.value
}
const signedIn = () => {
  try {
    return !!token()
  } catch {
    return false
  }
}

const EARLY = 20 * 60_000 // renew this long before the end, so saving seldom has to stop
let renewing = false
let refused = false // then only the user's own click on Continue helps
async function renew(email: string): Promise<boolean> {
  const t: Token | null = JSON.parse(localStorage.getItem(TOKEN) ?? 'null')
  if (renewing || refused || !navigator.onLine || (t && t.until - Date.now() > EARLY)) return false
  renewing = true
  try {
    const done = await signIn(email, true)
    refused = !done
    return done
  } catch (e) {
    console.warn('Google did not renew the permission by itself', e)
    refused = true
    return false
  } finally {
    renewing = false
  }
}

let script: Promise<void> | undefined
/** Google's sign-in code is only loaded once someone chooses to use Drive. */
const loadGoogle = () =>
  (script ??= new Promise<void>((ok, fail) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.onload = () => ok()
    s.onerror = () => {
      script = undefined
      s.remove()
      fail(new Plain("Google's sign-in couldn't load. Check your internet. In Brave, allow Google sign-in for this site or turn Shields off for it, then try again."))
    }
    document.head.append(s)
  }))

/**
 * Returns false when the user closes Google's window. Call it from a click, or the window gets blocked.
 * `quiet` never shows a question: Google either renews the permission or says no.
 */
async function signIn(email?: string, quiet = false): Promise<boolean> {
  await loadGoogle()
  return new Promise((ok, fail) => {
    ;(window as any).google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      ...(email ? { login_hint: email, prompt: quiet ? 'none' : '' } : { prompt: 'select_account' }),
      callback(r: any) {
        if (r.error === 'access_denied') return ok(false)
        if (r.error) return fail(new Plain(`Google didn't allow this (${r.error}).`))
        if (!String(r.scope ?? '').split(' ').includes(SCOPE)) return fail(new Plain('Google Drive access was left unticked. Try again and tick the box about files used with this app.'))
        localStorage.setItem(TOKEN, JSON.stringify({ value: r.access_token, until: Date.now() + Number(r.expires_in) * 1000 } satisfies Token))
        ok(true)
      },
      error_callback(e: any) {
        if (e.type === 'popup_closed') return ok(false)
        fail(new Plain(e.type === 'popup_failed_to_open' ? "The browser blocked Google's window. Allow pop-ups for this site, then try again." : "Google's sign-in didn't work. Please try again."))
      },
    }).requestAccessToken()
  })
}

// ---- Talking to Drive ----
async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token()}`)
  let r: Response
  try {
    r = await fetch(url, { ...init, headers })
  } catch {
    throw new Plain("Google Drive can't be reached. The app keeps trying.")
  }
  if (r.status === 401) {
    localStorage.removeItem(TOKEN)
    throw new NeedsUser()
  }
  if (!r.ok) {
    const why = await r.text()
    console.error('Google Drive', r.status, why)
    if (why.includes('storageQuotaExceeded')) throw new Plain('Your Google Drive is full.')
    throw Object.assign(new Plain("Google Drive didn't accept the copy. The app keeps trying."), { status: r.status })
  }
  return r
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

type File = { id: string; name: string; trashed?: boolean; createdTime?: string; appProperties?: Record<string, string> }
const FIELDS = 'id,name,trashed,createdTime,appProperties'

/** Finds this app's files by the label it put on them, so renaming or moving them in Drive is fine. */
async function find(role: string): Promise<File[]> {
  const files: File[] = []
  let page = ''
  do {
    const q = new URLSearchParams({
      q: `appProperties has { key='role' and value='${role}' } and trashed = false`,
      fields: `nextPageToken,files(${FIELDS})`, orderBy: 'modifiedTime desc', pageSize: '1000', ...(page && { pageToken: page }),
    })
    const r = await (await call(`${API}?${q}`)).json()
    files.push(...r.files)
    page = r.nextPageToken ?? ''
  } while (page)
  return files
}

async function send(id: string | undefined, info: object, data: Blob): Promise<File> {
  const method = id ? 'PATCH' : 'POST'
  const url = `${UPLOAD}${id ? `/${id}` : ''}?fields=${FIELDS}&uploadType=`
  if (data.size < SMALL) {
    const edge = `paper-notes-${crypto.randomUUID()}`
    const body = new Blob([`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(info)}\r\n--${edge}\r\nContent-Type: ${data.type}\r\n\r\n`, data, `\r\n--${edge}--`])
    return (await call(`${url}multipart`, { method, headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, body })).json()
  }
  const start = await call(`${url}resumable`, json(method, info))
  const to = start.headers.get('Location')
  if (!to) throw new Plain('These notes are too large for Google Drive to accept from the browser. Save to a folder instead.')
  return (await call(to, { method: 'PUT', body: data })).json()
}

function drivePlace(email: string): Place {
  let folder: string | undefined
  let main: File | undefined
  let olderDay = ''
  const pictures = new Map<string, string>()

  async function getFolder() {
    if (folder) return folder
    const [found] = await find('folder')
    const made = found ?? (await (await call(`${API}?fields=id`, json('POST', { name: 'Paper Notes', mimeType: 'application/vnd.google-apps.folder', appProperties: { role: 'folder' } }))).json())
    return (folder = made.id as string)
  }
  /** Looks again each time, because another device may have saved. */
  async function getMain() {
    if (main) {
      try {
        const now: File = await (await call(`${API}/${main.id}?fields=${FIELDS}`)).json()
        if (!now.trashed) return (main = now)
      } catch (e) {
        if ((e as any).status !== 404) throw e
      }
      folder = undefined // it may have been deleted along with the notes
      main = undefined
    }
    return (main = (await find('main'))[0])
  }
  return {
    kind: 'drive', name: email, wait: 8000,
    async allow() {
      const done = await signIn(email)
      if (done) refused = false
      return done
    },
    renew: () => renew(email),
    async stamp() {
      const f = await getMain()
      return f && (f.appProperties?.stamp ?? 'unreadable')
    },
    read: async () => (await call(`${API}/${main!.id}?alt=media`)).text(),
    async write(text, stamp) {
      const data = new Blob([text], { type: 'application/json' })
      const info = { appProperties: { role: 'main', stamp } }
      main = main ? await send(main.id, info, data) : await send(undefined, { ...info, name: 'paper-notes.json', parents: [await getFolder()] }, data)
    },
    async keepOlder() {
      const day = dayName(Date.now())
      if (olderDay === day || !main) return
      const older = await find('older')
      if (!older.some((f) => f.appProperties?.day === day))
        await call(`${API}/${main.id}/copy`, json('POST', { name: `Older copy ${day}.json`, appProperties: { role: 'older', day, stamp: '' } }))
      const dated = older.sort((a, b) => (a.appProperties?.day ?? '').localeCompare(b.appProperties?.day ?? ''))
      for (const f of dated.slice(0, -KEEP)) await call(`${API}/${f.id}`, json('PATCH', { trashed: true }))
      olderDay = day
    },
    async setAside() {
      if (main) await call(`${API}/${main.id}`, json('PATCH', { name: `Set aside ${dayName(Date.now())}.json`, appProperties: { role: 'aside' } }))
      main = undefined
    },
    async images() {
      pictures.clear()
      const added = new Map<string, number>()
      for (const f of await find('picture')) {
        pictures.set(f.appProperties!.picture, f.id)
        added.set(f.appProperties!.picture, Date.parse(f.createdTime ?? '') || Date.now())
      }
      return added
    },
    async putImage(id, blob) {
      const f = await send(undefined, { name: `Picture ${id}`, parents: [await getFolder()], appProperties: { role: 'picture', picture: id } }, blob)
      pictures.set(id, f.id)
    },
    async getImage(id) {
      if (!pictures.size) await this.images()
      const f = pictures.get(id)
      return f ? (await call(`${API}/${f}?alt=media`)).blob() : undefined
    },
    async dropImage(id) {
      // To Google Drive's own bin, which keeps it for another 30 days.
      await call(`${API}/${pictures.get(id)}`, json('PATCH', { trashed: true }))
      pictures.delete(id)
    },
    async eachCopy(read) {
      for (const role of ['main', 'older', 'aside']) for (const f of await find(role)) read(await (await call(`${API}/${f.id}?alt=media`)).text())
    },
  }
}

export async function lastDrive() {
  const saved: { email: string } | undefined = await getKey('drive')
  if (saved) void loadGoogle().catch(() => {}) // ready in time for the first click, see renew
  return saved && { place: drivePlace(saved.email), ready: signedIn() }
}

export async function chooseDrive() {
  if (!(await signIn())) return
  const { user } = await (await call('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json()
  await setKey('folder', undefined)
  await setKey('drive', { email: user.emailAddress })
  await usePlaceFromNowOn(drivePlace(user.emailAddress))
}
