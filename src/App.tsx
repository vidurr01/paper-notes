import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AppContext, byOrder, type App as Api, type Ask } from './app-context'
import { allowCopy, renewCopy, saveCopyNow, startCopy, useCopy } from './copy'
import { lastDrive } from './drive'
import { lastFolder } from './folder'
import { downloadBackup } from './backup'
import { Notebook } from './Notebook'
import { BinPanel, CopyQuestion, SearchPanel, SettingsPanel } from './Panels'
import type { Jump } from './search'
import { Shelf } from './Shelf'
import { allWritten, eraseItems, expired, openLibrary, putItems, setKey, type Library, type Settings } from './storage'
import { Modal } from './ui'

/**
 * Only one window may write at a time, otherwise two open tabs would overwrite each other.
 * A second window waits, and can take over.
 */
function useOnlyWindow() {
  const [state, setState] = useState<'wait' | 'mine' | 'elsewhere'>('wait')
  const claim = useCallback((steal: boolean) => {
    const hold = () => {
      setState('mine')
      return new Promise<never>(() => {}) // keep it until this window closes
    }
    const lost = () => {
      // Another window took over: save what's pending, then stop.
      dispatchEvent(new Event('paper-notes:flush'))
      setState('elsewhere')
    }
    if (steal) return void navigator.locks.request('paper-notes', { steal: true }, () => new Promise((r) => setTimeout(r, 400)).then(hold)).catch(lost)
    // After a reload the old page may need a moment to let go.
    const patience = new AbortController()
    const t = setTimeout(() => patience.abort(), 1200)
    navigator.locks.request('paper-notes', { signal: patience.signal }, () => { clearTimeout(t); return hold() }).catch(lost)
  }, [])
  useEffect(() => claim(false), [claim])
  return { state, takeOver: () => { setState('wait'); claim(true) } }
}

export function App() {
  const only = useOnlyWindow()
  if (only.state === 'elsewhere')
    return (
      <div className="fatal">
        <p>Your notebooks are already open in another tab or window. Using two at once could mix up your notes.</p>
        <button className="main" onClick={only.takeOver}>Use this window instead</button>
      </div>
    )
  return only.state === 'mine' ? <Loader /> : null
}

type Loaded = Library & { settings: Settings }

function Loader() {
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    openLibrary().then(
      async (d) => {
        setData(d)
        const last = await Promise.resolve(lastDrive()).then((d) => d ?? lastFolder()).catch(console.error)
        await startCopy(last?.place, last?.ready ?? false)
      },
      (e) => { console.error(e); setError(String(e?.message ?? e)) },
    )
  }, [])
  if (error) return <p className="fatal" role="alert">Your notes couldn't be opened, so nothing was changed. Reload to try again. ({error})</p>
  return data && <Desk initial={data} />
}

/** Everything saves by itself. Ctrl+S does it at once and says where the notes are. */
async function saveNow(say: Api['say']) {
  dispatchEvent(new Event('paper-notes:flush'))
  await allWritten()
  // The status in the corner shows when the browser couldn't store something. Give it a moment to appear.
  await new Promise((r) => setTimeout(r, 60))
  if (document.querySelector('.status.failed')) return
  say('Saved in this browser')
  let copy = await saveCopyNow()
  if (copy.status === 'ask') {
    await renewCopy()
    copy = await saveCopyNow()
  }
  const where = copy.kind === 'drive' ? 'Google Drive' : 'your folder'
  if (copy.status === 'ok') say(`Saved in this browser and in ${where}`)
  else if (copy.status === 'ask') say(`Saved in this browser. The copy in ${where} is paused.`, { label: 'Continue', run: () => void allowCopy().catch((e) => say(e.message)) })
  else if (copy.status === 'error') say(`Saved in this browser. ${copy.message}`)
}

const readRoute = () => {
  const [, notebook, section] = location.hash.split('/')
  return { notebook, section }
}

function Desk({ initial }: { initial: Loaded }) {
  const [lib, setLib] = useState<Library>({ notebooks: initial.notebooks, sections: initial.sections })
  const [settings, setSettingsState] = useState(initial.settings)
  const [route, setRoute] = useState<{ notebook?: string; section?: string }>(readRoute)
  const [jump, setJump] = useState<(Jump & { key: number }) | null>(null)
  const [panel, setPanel] = useState<'search' | 'settings' | 'file' | 'bin' | null>(null)
  const [question, setQuestion] = useState<(Ask & { answer: (yes: boolean) => void }) | null>(null)
  const [toast, setToast] = useState<{ text: string; action?: { label: string; run: () => void }; key: number; stay?: boolean } | null>(null)
  const latest = useRef(settings)

  useLayoutEffect(() => void (document.documentElement.dataset.look = settings.look), [settings.look])
  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (!toast || toast.stay) return
    const t = setTimeout(() => setToast(null), 9000)
    return () => clearTimeout(t)
  }, [toast])

  const api = useMemo<Api>(() => {
    const say: Api['say'] = (text, action) => setToast({ text, action, key: Date.now() })
    const failed = (e: unknown) => {
      console.error(e)
      say("That change couldn't be saved. Reload the page to see what is safely stored.")
    }
    const go: Api['go'] = (notebook, section) => {
      setJump(null)
      setToast(null) // an Undo from the last page would no longer work
      setRoute({ notebook, section })
      const hash = notebook ? `#/${notebook}${section ? `/${section}` : ''}` : '#/'
      if (location.hash !== hash) history.pushState(null, '', hash)
    }
    const setSettings: Api['setSettings'] = (s) => {
      latest.current = { ...latest.current, ...s }
      setSettingsState(latest.current)
      setKey('settings', latest.current).catch(failed)
    }
    const merge = <T extends { id: string }>(old: T[], next: T[] = []) => {
      const m = new Map(old.map((x) => [x.id, x]))
      next.forEach((x) => m.set(x.id, x))
      return [...m.values()]
    }
    return {
      lib, settings, say, go, setSettings,
      setStyle: (style) => setSettings({ style }),
      put: (items) => {
        setLib((l) => ({ notebooks: merge(l.notebooks, items.notebooks), sections: merge(l.sections, items.sections) }))
        putItems(items).catch(failed)
      },
      erase: (notebooks, sections) => {
        setLib((l) => ({ notebooks: l.notebooks.filter((n) => !notebooks.includes(n.id)), sections: l.sections.filter((s) => !sections.includes(s.id)) }))
        eraseItems(notebooks, sections).catch(failed)
      },
      ask: (a) => new Promise((answer) => setQuestion({ ...a, answer })),
      leave: async () => {
        flushSync(() => go())
        await allWritten()
      },
      jumpTo: (notebook, j) => {
        go(notebook, j.section)
        setJump({ ...j, key: Date.now() })
      },
      openSearch: () => {
        dispatchEvent(new Event('paper-notes:flush'))
        setPanel('search')
      },
      openSettings: () => setPanel('settings'),
      openBackup: () => setPanel('file'),
      openBin: () => setPanel('bin'),
      reload: async () => {
        const d = await openLibrary()
        latest.current = d.settings
        setLib({ notebooks: d.notebooks, sections: d.sections })
        setSettingsState(d.settings)
      },
    }
  }, [lib, settings])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (e.shiftKey && e.code === 'KeyF') {
        e.preventDefault()
        if (!document.querySelector('dialog[open]')) api.openSearch()
      } else if (!e.shiftKey && e.code === 'KeyS') {
        e.preventDefault() // the browser would save the web page
        if (!e.repeat) void saveNow(api.say)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [api])

  // What has been in the bin for 30 days goes, like in Google Drive. Checked now and then, for a tab that stays open.
  const libNow = useRef(lib)
  libNow.current = lib
  useEffect(() => {
    const clear = () => {
      const [notebooks, sections] = expired(libNow.current)
      if (notebooks.length || sections.length) api.erase(notebooks, sections)
    }
    clear()
    const timer = setInterval(clear, 3_600_000)
    return () => clearInterval(timer)
  }, [])

  // Without internet, Google Drive can't be reached. Offer a file when no folder on the laptop is getting a copy.
  const copy = useCopy()
  const unsafe = useRef(false)
  unsafe.current = !(copy.kind === 'folder' && copy.status !== 'ask' && copy.status !== 'error') && lib.notebooks.some((n) => !n.deleted)
  const drive = useRef(false)
  drive.current = copy.kind === 'drive'
  useEffect(() => {
    let timer = 0
    const off = () => {
      clearTimeout(timer)
      // Wait a little: short dropouts aren't worth a message.
      timer = window.setTimeout(() => {
        if (!unsafe.current) return
        setToast({
          key: Date.now(), stay: true,
          text: `No internet. Your notes are safe in this browser, but ${drive.current ? 'not in Google Drive yet' : 'there is no second copy'}. For extra safety, keep a backup file.`,
          action: { label: 'Save backup file', run: () => void downloadBackup().then(() => setSettingsRef.current({ lastBackup: Date.now() }), (e) => { console.error(e); setToast({ text: "The backup file couldn't be made. Please try again in Settings.", key: Date.now() }) }) },
        })
      }, 3000)
    }
    const on = () => {
      clearTimeout(timer)
      setToast((t) => (t?.stay ? null : t))
    }
    if (!navigator.onLine) off()
    addEventListener('offline', off)
    addEventListener('online', on)
    return () => {
      clearTimeout(timer)
      removeEventListener('offline', off)
      removeEventListener('online', on)
    }
  }, [])
  const setSettingsRef = useRef(api.setSettings)
  setSettingsRef.current = api.setSettings

  // Only on clicks after which nobody is typing yet, because Google's window may show for a moment.
  useEffect(() => {
    const onClick = (e: MouseEvent) => { if ((e.target as HTMLElement).closest?.('[data-renew]')) void renewCopy() }
    addEventListener('click', onClick)
    return () => removeEventListener('click', onClick)
  }, [])

  const book = lib.notebooks.find((n) => n.id === route.notebook && !n.deleted)
  const lectures = book ? lib.sections.filter((s) => s.notebook === book.id && !s.deleted).sort(byOrder) : []
  // Opening a notebook goes to the lecture you were last on, or the newest one.
  const last = book && localStorage.getItem(`last:${book.id}`)
  const section = lectures.find((s) => s.id === route.section) ?? lectures.find((s) => s.id === last) ?? lectures.at(-1)
  useEffect(() => {
    if (book && section) {
      localStorage.setItem(`last:${book.id}`, section.id)
      document.title = `${section.title}, ${book.name}`
    } else document.title = 'Paper Notes'
  }, [book, section])

  const answer = (yes: boolean) => {
    question?.answer(yes)
    setQuestion(null)
  }
  return (
    <AppContext.Provider value={api}>
      {book ? <Notebook book={book} section={section} jump={jump} /> : <Shelf />}
      {panel === 'search' && <SearchPanel onClose={() => setPanel(null)} />}
      {(panel === 'settings' || panel === 'file') && <SettingsPanel choose={panel === 'file'} onClose={() => setPanel(null)} />}
      {panel === 'bin' && <BinPanel onClose={() => setPanel(null)} />}
      <CopyQuestion />
      {question && (
        <Modal title={question.title} onClose={() => answer(false)}>
          <p>{question.body}</p>
          <div className="answers">
            <button data-start onClick={() => answer(false)}>Cancel</button>
            <button className={question.danger ? 'main danger' : 'main'} onClick={() => answer(true)}>{question.yes}</button>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="alert" key={toast.key} popover="manual" ref={(el) => { if (el && !el.matches(':popover-open')) el.showPopover() }}>
          {toast.text}
          {toast.action && <button onClick={() => { toast.action!.run(); setToast(null) }}>{toast.action.label}</button>}
          <button onClick={() => setToast(null)}>Close</button>
        </div>
      )}
    </AppContext.Provider>
  )
}
