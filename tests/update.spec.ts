import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'allow' })

test('someone who was here a minute ago gets a new version at once', async ({ context }) => {
  // Like GitHub Pages, this server lets the browser keep every file for 10 minutes.
  let version = 'old'
  const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2' }
  const server = createServer((q, r) => {
    const name = q.url!.split('?')[0].replace(/^\/$/, '/index.html')
    const file = join('dist', name)
    if (name.includes('..') || !existsSync(file)) return void r.writeHead(404).end()
    let body: Buffer | string = readFileSync(file)
    if (name === '/index.html') body = body.toString().replace('<html', `<html data-version="${version}"`)
    r.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(body)
  })
  await new Promise<void>((ok) => server.listen(0, 'localhost', ok))
  const url = `http://localhost:${(server.address() as AddressInfo).port}/`
  try {
    const first = await context.newPage()
    await first.goto(url)
    await first.evaluate(() => navigator.serviceWorker.ready)
    await expect.poll(() => first.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await first.close()
    version = 'new'
    const next = await context.newPage()
    await next.goto(url)
    await expect(next.locator('html')).toHaveAttribute('data-version', 'new')
    await expect(next.getByRole('heading', { name: 'My notebooks' })).toBeVisible()
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
