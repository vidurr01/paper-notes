import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

/**
 * Lets the site open without internet. After a build it writes sw.js, a small script the browser
 * keeps, holding the list of the app's files. Notes are not involved: they live in IndexedDB.
 *
 * The page itself comes from the internet whenever that answers, so updates show at once.
 * File names change with their content, so a kept file is never out of date.
 */
export function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') return this.error('offline: index.html is missing from the build')
        // Every browser with service workers reads .woff2, so the older .woff copies aren't needed.
        const files = Object.keys(bundle).filter((f) => f !== 'index.html' && !/\.(woff|map)$/.test(f)).sort()
        const version = createHash('sha256').update(files.join()).update(page.source).digest('hex').slice(0, 12)
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: `;(${worker})('${version}', ${JSON.stringify(files)});\n` })
      },
    },
  }
}

/** Runs in the browser, not here. It is copied as text, so it can't use anything from outside. */
function worker(version: string, files: string[]) {
  const sw = self as any
  const PREFIX = 'paper-notes-app-'
  const name = PREFIX + version
  const home = new URL('./', sw.location.href).href

  sw.addEventListener('install', (e: any) => {
    e.waitUntil((async () => {
      const cache = await caches.open(name)
      // The version in the address gets past older copies on the way here.
      const page = await fetch(`${home}?v=${version}`, { cache: 'reload' })
      if (!page.ok) throw new Error('The page could not be kept')
      await cache.addAll(files.map((f) => home + f))
      await cache.put(home, page)
      await sw.skipWaiting()
    })())
  })
  sw.addEventListener('activate', (e: any) => {
    e.waitUntil((async () => {
      // The version before this one stays, because an open tab may still need its files.
      const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== name)
      await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)))
      await sw.clients.claim()
    })())
  })
  sw.addEventListener('fetch', (e: any) => {
    const { request } = e
    if (request.method !== 'GET' || !request.url.startsWith(home)) return // Google and others are left alone
    if (request.mode !== 'navigate') return e.respondWith(caches.match(request, { ignoreVary: true }).then((kept) => kept ?? fetch(request)))
    const url = new URL(request.url)
    if (url.origin + url.pathname !== home && url.pathname !== `${new URL(home).pathname}index.html`) return
    const kept = async () => (await (await caches.open(name)).match(home)) ?? Response.error()
    const patience = new AbortController()
    const timer = setTimeout(() => patience.abort(), 4000)
    // 'no-cache' asks the site whether the page changed. Without it the browser may hand back one it
    // kept, up to 10 minutes old on GitHub Pages, and a new version seems not to arrive.
    e.respondWith(fetch(request, { signal: patience.signal, cache: 'no-cache' }).then((r) => (r.ok ? r : kept()), kept).finally(() => clearTimeout(timer)))
  })
}
