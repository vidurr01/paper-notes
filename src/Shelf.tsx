import { useEffect, useRef, useState } from 'react'
import { byOrder, COVERS, moved, plural, useApp } from './app-context'
import { daysUnprotected, downloadBackup } from './backup'
import { allowCopy, Plain, useCopy } from './copy'
import { CopyChoices } from './Panels'
import { newId, putItems, type Notebook, type Section } from './storage'
import { DOTS, Icon, Menu, Modal } from './ui'

const CELL = 208
const FONT = '18px "Patrick Hand"'
const LABEL = 87 // room for one line on the label, see .book-label
const pen = document.createElement('canvas').getContext('2d')!
/** Long words get smaller letters, measured so that they don't break in the middle. */
function BookName({ name }: { name: string }) {
  const [loaded, setLoaded] = useState(() => document.fonts.check(FONT))
  useEffect(() => { if (!loaded) void document.fonts.load(FONT).finally(() => setLoaded(true)) }, [loaded])
  pen.font = FONT
  const widest = Math.max(...name.split(/\s+|(?<=-)/).map((w) => pen.measureText(w).width))
  return <b style={{ fontSize: Math.max(10.5, Math.min(18, Math.floor((36 * LABEL) / widest) / 2)) }}>{name}</b>
}

export function Shelf() {
  const app = useApp()
  const copy = useCopy()
  const [editing, setEditing] = useState<Notebook | 'new' | null>(null)
  const [menu, setMenu] = useState<{ book: Notebook; at: DOMRect } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [cols, setCols] = useState(5)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const o = new ResizeObserver(([e]) => setCols(Math.max(2, Math.floor(e.contentRect.width / CELL))))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])

  const books = app.lib.notebooks.filter((n) => !n.deleted).sort(byOrder)
  const deleted = app.lib.notebooks.some((n) => n.deleted) || app.lib.sections.some((s) => s.deleted)
  const lectures = (id: string) => app.lib.sections.filter((s) => s.notebook === id && !s.deleted).length
  const move = (from: number, to: number) => from !== to && to >= 0 && to < books.length && app.put({ notebooks: moved(books, from, to) })
  const days = daysUnprotected(app.lib, copy.status !== 'none' && copy.status !== 'error', app.settings.lastBackup, app.settings.firstUse)

  const pick = (job: () => Promise<void>) =>
    void job().catch((e) => { console.error(e); app.say(e instanceof Plain ? e.message : "That folder couldn't be used. Try a new folder inside Documents.") })

  async function save(name: string, cover: number) {
    if (editing !== 'new') {
      app.put({ notebooks: [{ ...editing!, name, cover }] })
      return setEditing(null)
    }
    const now = Date.now()
    const notebook: Notebook = { id: newId(), name, cover, order: books.length, created: now }
    const section: Section = { id: newId(), notebook: notebook.id, title: 'Lecture 1', order: 0, created: now }
    setEditing(null)
    await putItems({ contents: [{ ...app.settings.style, id: section.id, text: null, notes: [], updated: now }] })
    app.put({ notebooks: [notebook], sections: [section] })
    void navigator.storage?.persist?.() // asks the browser not to clear these notes to save space
    app.go(notebook.id, section.id)
  }
  async function remove(n: Notebook) {
    const count = lectures(n.id)
    if (!(await app.ask({ title: `Delete "${n.name}"?`, body: `The notebook and its ${plural(count, 'lecture')} go to the bin. You can bring them back from there for 30 days.`, yes: 'Delete notebook', danger: true }))) return
    app.put({ notebooks: [{ ...n, deleted: Date.now() }] })
    app.say(`"${n.name}" is in the bin`, { label: 'Undo', run: () => app.put({ notebooks: [n] }) })
  }

  const cells: (Notebook | 'new')[] = [...books, 'new']
  const rows = Array.from({ length: Math.max(2, Math.ceil(cells.length / cols)) }, (_, r) => cells.slice(r * cols, (r + 1) * cols))

  return (
    <div className="room">
      <header className="room-top">
        <h1>My notebooks</h1>
        <button onClick={app.openSearch}><Icon d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.5 10.5 14 14" /> Search</button>
        {deleted && <button onClick={app.openBin}><Icon d="M3 4.5h10M6.5 4.5V3h3v1.5M4.2 4.5l.7 8.5h6.2l.7-8.5" /> Bin</button>}
        <button onClick={app.openSettings}><Icon d="M2.5 5h6M12 5h1.5M2.5 11H4M7.5 11h6M10 3.2v3.6M5.8 9.2v3.6" /> Settings and backup</button>
      </header>
      {copy.status === 'none' && !app.settings.folderLater && days === 0 && (
        <div className="reminder setup" role="note">
          <div className="note-shadow" />
          <div className="note-paper" />
          <div className="note-fix tape" />
          <b>Keep a safe copy of your notes</b>
          <p>Right now they are only inside this browser. Choose a place once, and from then on every change is saved there by itself.</p>
          <CopyChoices attempt={pick} />
          <button className="later" onClick={() => app.setSettings({ folderLater: true })}>Not now</button>
        </div>
      )}
      {(copy.status === 'ask' || copy.status === 'error') && (
        <p className="reminder" role="note">
          {copy.status === 'error' ? `${copy.message} Your notes are still safe in this browser.` : copy.kind === 'drive' ? "Saving to Google Drive is waiting for Google's permission, which ends after an hour. Opening a notebook usually renews it." : `The browser needs your OK to keep saving to "${copy.name}".`}
          {copy.status === 'ask' ? <button onClick={() => pick(allowCopy)}>{copy.kind === 'drive' ? 'Continue' : 'Allow saving'}</button> : <button onClick={app.openSettings}>Fix it in Settings</button>}
        </p>
      )}
      {days > 0 && (
        <p className="reminder" role="note">
          {app.settings.lastBackup ? `Your last backup was ${days} days ago.` : 'Your notes have never been backed up.'} If this browser loses its data, newer notes would be gone.
          <button onClick={() => void downloadBackup().then(() => app.setSettings({ lastBackup: Date.now() }))}>Back up now</button>
          <button onClick={app.openSettings}>Set up automatic saving</button>
        </p>
      )}
      <div className="shelves" ref={box}>
        {rows.map((row, r) => (
          <div className="shelf" key={r}>
            {row.map((b, c) => {
              if (b === 'new')
                return (
                  <div className="cell" key="new">
                    <button className="book-new" onClick={() => setEditing('new')}><Icon d="M8 3v10M3 8h10" size={26} />New notebook</button>
                  </div>
                )
              const i = r * cols + c
              return (
                <div
                  className={`cell${over === b.id && drag !== b.id ? ' over' : ''}${drag === b.id ? ' dragging' : ''}`} key={b.id} data-book={b.name}
                  draggable
                  onDragStart={(e) => { setDrag(b.id); e.dataTransfer.effectAllowed = 'move' }}
                  onDragEnd={() => { setDrag(null); setOver(null) }}
                  onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(b.id) } }}
                  onDrop={(e) => { e.preventDefault(); if (drag) move(books.findIndex((x) => x.id === drag), i) }}
                >
                  <button className="book" data-renew style={{ ['--cover' as string]: COVERS[b.cover % COVERS.length] }} onClick={() => app.go(b.id)} aria-label={`Open ${b.name}`}>
                    <span className="book-label"><BookName name={b.name} /><small>{plural(lectures(b.id), 'lecture')}</small></span>
                  </button>
                  <button className="book-more" aria-label={`Options for ${b.name}`} title="Options" onClick={(e) => setMenu({ book: b, at: e.currentTarget.getBoundingClientRect() })}><Icon d={DOTS} /></button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {!books.length && (
        <p className="empty">Your shelf is empty. Make a notebook for your first course, or <button onClick={app.openSettings}>bring notes back from Google Drive, a folder or a backup</button>.</p>
      )}
      {editing && <BookForm book={editing === 'new' ? null : editing} next={books.length % COVERS.length} onSave={save} onClose={() => setEditing(null)} />}
      {menu && (
        <Menu at={menu.at} onClose={() => setMenu(null)} items={[
          { label: 'Rename or change cover', run: () => setEditing(menu.book) },
          { label: 'Move left', disabled: books[0].id === menu.book.id, run: () => { const i = books.findIndex((x) => x.id === menu.book.id); move(i, i - 1) } },
          { label: 'Move right', disabled: books.at(-1)!.id === menu.book.id, run: () => { const i = books.findIndex((x) => x.id === menu.book.id); move(i, i + 1) } },
          { label: 'Delete', danger: true, run: () => void remove(menu.book) },
        ]} />
      )}
    </div>
  )
}

function BookForm({ book, next, onSave, onClose }: { book: Notebook | null; next: number; onSave: (name: string, cover: number) => void; onClose: () => void }) {
  const [name, setName] = useState(book?.name ?? '')
  const [cover, setCover] = useState(book?.cover ?? next)
  return (
    <Modal title={book ? 'Edit notebook' : 'New notebook'} onClose={onClose}>
      <form className="book-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim(), cover) }}>
        <div className="book" style={{ ['--cover' as string]: COVERS[cover] }} aria-hidden><span className="book-label"><BookName name={name || 'Course name'} /></span></div>
        <div>
          <label>Name<input data-start value={name} maxLength={60} placeholder="Course name" onChange={(e) => setName(e.target.value)} /></label>
          <fieldset>
            <legend>Cover</legend>
            {COVERS.map((c, i) => (
              <label key={c} className="swatch" style={{ background: c }}>
                <input type="radio" name="cover" checked={cover === i} onChange={() => setCover(i)} aria-label={`Cover color ${i + 1}`} />
              </label>
            ))}
          </fieldset>
          <button className="main" disabled={!name.trim()}>{book ? 'Save' : 'Make notebook'}</button>
        </div>
      </form>
    </Modal>
  )
}
