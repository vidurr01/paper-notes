import { expect, test, type Page } from '@playwright/test'
import { library } from './fixtures'
import { editor, open, ready, SHOTS } from './helpers'

/**
 * A stand-in for Google, because a real account can't be automated. It answers the same requests
 * the real Drive does, for the parts drive.ts uses, and refuses anything else.
 */
type Stored = { id: string; name: string; trashed: boolean; appProperties: Record<string, string>; data: Buffer; type: string }
function fakeGoogle() {
  const files: Stored[] = []
  const g = { files, valid: 'token-1', offline: false, answer: 'ok', scope: 'https://www.googleapis.com/auth/drive.file', bad: [] as string[] }
  const role = (r: string) => files.filter((f) => f.appProperties.role === r && !f.trashed)
  const show = ({ data, type, ...f }: Stored) => f
  async function attach(p: Page) {
    await p.exposeFunction('googleAnswer', () => ({ type: g.answer, token: g.valid, scope: g.scope }))
    await p.route('https://accounts.google.com/gsi/client', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: `window.google={accounts:{oauth2:{initTokenClient:(c)=>({requestAccessToken:async()=>{window.lastSignIn=c;const a=await googleAnswer();a.type==='ok'?c.callback({access_token:a.token,expires_in:3599,scope:a.scope}):c.error_callback({type:a.type})}})}}}` }))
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
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })

test('Google Drive: saves by itself, keeps pictures and brings everything to another browser', async ({ page, browser }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await page.getByLabel('Picture file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: await page.screenshot() })
  await expect(page.locator('.photo img')).toBeVisible()
  await button(page, 'Settings').click()
  await page.screenshot({ path: `${SHOTS}/settings-drive.png` })
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('student@example.com')).toBeVisible()
  await expect(page.getByText('Last copy:')).toBeVisible()
  expect(g.role('main')).toHaveLength(1)
  expect(g.role('picture')).toHaveLength(1)
  await button(page, 'Close').click()
  await editor(page).locator('p').first().click()
  await page.keyboard.type('Precious words ')
  await expect.poll(g.text, { timeout: 15_000 }).toContain('Precious words')
  expect(g.role('main')).toHaveLength(1) // updated, not added again
  expect(g.role('picture')).toHaveLength(1)
  expect(g.role('older')).toHaveLength(1)

  const other = await (await browser.newContext()).newPage()
  await g.attach(other)
  await other.goto('/')
  await button(other, 'Save to Google Drive').click()
  await expect(other.getByRole('heading', { name: 'Your Google Drive already has notes' })).toBeVisible()
  expect(g.text()).toContain('Precious words') // an empty browser never overwrites it
  await button(other, 'Use the notes from Google Drive').click()
  await button(other, 'Open Circuits').click()
  await button(other, 'Capacitors').click()
  await ready(other)
  await expect(editor(other)).toContainText('Precious words')
  await expect.poll(() => other.locator('.photo img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  expect(g.bad).toEqual([])
  await other.context().close()
})

test('Google Drive: pauses when permission runs out, survives no internet, never overwrites another device', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  g.answer = 'popup_closed'
  await page.goto('/')
  await button(page, 'Save to Google Drive').click()
  await expect(page.locator('.setup')).toBeVisible() // closing Google's window changes nothing
  g.answer = 'popup_failed_to_open'
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Allow pop-ups')).toBeVisible()
  Object.assign(g, { answer: 'ok', scope: '' })
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('tick the box')).toBeVisible()

  g.scope = 'https://www.googleapis.com/auth/drive.file'
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()

  g.valid = 'token-2' // an hour later
  await editor(page).locator('p').first().click()
  await page.keyboard.type('After an hour ')
  await expect(page.getByText('Google Drive copy is paused')).toBeVisible({ timeout: 12_000 })
  await button(page, 'Google Drive copy is paused. Continue').click()
  await expect.poll(g.text).toContain('After an hour')
  expect(await page.evaluate(() => (window as any).lastSignIn.login_hint)).toBe('student@example.com')

  g.offline = true
  await page.keyboard.type('On the train ')
  await expect(page.getByText("Google Drive copy isn't working")).toBeVisible({ timeout: 12_000 })
  await expect(page.locator('.status')).toContainText('Saved') // the browser's own copy still works
  g.offline = false

  const theirs = { ...library(false), stamp: 'other-device' }
  theirs.notebooks[0].name = 'From the other device'
  const main = g.role('main')[0]
  main.data = Buffer.from(JSON.stringify(theirs))
  main.appProperties.stamp = 'other-device'
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your Google Drive already has notes' })).toBeVisible({ timeout: 9000 })
  expect(g.text()).toContain('From the other device')
  await button(page, "Keep this browser's notes").click()
  await expect.poll(g.text).toContain('On the train')
  expect(g.role('aside')[0].data.toString()).toContain('From the other device')
  expect(g.bad).toEqual([])
})

test('Google Drive: Ctrl+S copies at once and says honestly what happened', async ({ page }) => {
  const g = fakeGoogle()
  await g.attach(page)
  await open(page)
  await button(page, 'Settings').click()
  await button(page, 'Save to Google Drive').click()
  await expect(page.getByText('Last copy:')).toBeVisible()
  await button(page, 'Close').click()
  const write = async (words: string) => {
    await editor(page).locator('p').first().click()
    await page.keyboard.type(words)
    await page.keyboard.press('Control+s')
  }
  const toast = page.locator('.toast')
  await write('Right now ')
  await expect(toast).toContainText('Saved in this browser and in Google Drive')
  expect(g.text()).toContain('Right now') // well before the usual wait
  g.offline = true
  await write('While away ')
  await expect(toast).toContainText("Google Drive can't be reached")
  expect(g.text()).not.toContain('While away')
  g.offline = false
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(g.text).toContain('While away') // sent as soon as the internet is back
  g.valid = 'token-2'
  await write('Next hour ')
  await expect(toast).toContainText('The copy in Google Drive is paused')
  await button(page, 'Continue').last().click()
  await expect.poll(g.text).toContain('Next hour')
})
