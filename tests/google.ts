import type { Page } from '@playwright/test'

/**
 * A stand-in for Google, because a real account can't be automated. It answers the same requests
 * the real Drive does, for the parts drive.ts uses, and refuses anything else.
 */
type Stored = { id: string; name: string; trashed: boolean; createdTime?: string; appProperties: Record<string, string>; data: Buffer; type: string }
export function fakeGoogle() {
  const files: Stored[] = []
  const g = { files, valid: 'token-1', offline: false, answer: 'ok', scope: 'https://www.googleapis.com/auth/drive.file', bad: [] as string[] }
  const role = (r: string) => files.filter((f) => f.appProperties.role === r && !f.trashed)
  const show = ({ data, type, ...f }: Stored) => f
  async function attach(p: Page) {
    await p.exposeFunction('googleAnswer', () => ({ type: g.answer, token: g.valid, scope: g.scope }))
    await p.route('https://accounts.google.com/gsi/client', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: `window.google={accounts:{oauth2:{initTokenClient:(c)=>({requestAccessToken:async()=>{window.lastSignIn=c;const a=await googleAnswer();window.signIns=(window.signIns??0)+1;a.type==='no'?c.callback({error:'interaction_required'}):a.type==='ok'?c.callback({access_token:a.token,expires_in:3599,scope:a.scope}):c.error_callback({type:a.type})}})}}}` }))
    await p.route('https://www.googleapis.com/**', async (r) => {
      const q = r.request()
      const url = new URL(q.url())
      const cors = { 'Access-Control-Allow-Origin': '*' }
      const reply = (status: number, body: unknown) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) })
      if (g.offline) return r.abort()
      if (q.headers().authorization !== `Bearer ${g.valid}`) return reply(401, {})
      const [, upload, id, copy] = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?(\/copy)?$/.exec(url.pathname) ?? []
      if (url.pathname === '/drive/v3/about') return reply(200, { user: { emailAddress: 'student@example.com' } })
      const file = files.find((f) => f.id === id)
      if (id && !file) return reply(404, {})
      const patch = (f: Stored, info: any) => Object.assign(f, info, { appProperties: { ...f.appProperties, ...info.appProperties } })
      const create = (info: any) => { const f = patch({ id: `f${files.length + 1}`, name: '', trashed: false, appProperties: {}, data: Buffer.alloc(0), type: '' }, info); files.push(f); return f }
      if (upload && url.searchParams.get('uploadType') === 'multipart') {
        const body = q.postDataBuffer()!
        const edge = `--${/boundary=(.+)$/.exec(q.headers()['content-type'])![1]}`
        const [head, start] = [body.indexOf('\r\n\r\n') + 4, body.indexOf(`\r\n${edge}`)]
        const second = body.indexOf('\r\n\r\n', start) + 4
        const f = file ? patch(file, JSON.parse(body.subarray(head, start).toString())) : create(JSON.parse(body.subarray(head, start).toString()))
        f.data = body.subarray(second, body.lastIndexOf(`\r\n${edge}--`))
        f.type = /Content-Type: (.+)/.exec(body.subarray(start + edge.length, second).toString())![1].trim()
        return reply(200, show(f))
      }
      if (q.method() === 'GET' && !id) {
        const m = /^appProperties has \{ key='role' and value='(\w+)' \} and trashed = false$/.exec(url.searchParams.get('q') ?? '')
        if (m) return reply(200, { files: role(m[1]).map(show).reverse() })
      }
      if (q.method() === 'GET' && file) return url.searchParams.get('alt') === 'media' ? r.fulfill({ headers: cors, contentType: file.type, body: file.data }) : reply(200, show(file))
      if (q.method() === 'POST' && copy) return reply(200, show(create({ data: file!.data, type: file!.type, ...q.postDataJSON() })))
      if (q.method() === 'POST' && !id && !upload) return reply(200, show(create(q.postDataJSON())))
      if (q.method() === 'PATCH' && file && !upload) return reply(200, show(patch(file, q.postDataJSON())))
      g.bad.push(`${q.method()} ${q.url()}`)
      return reply(400, {})
    })
  }
  return Object.assign(g, { role, attach, text: () => role('main')[0]?.data.toString() ?? '' })
}
