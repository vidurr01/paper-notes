import { useEffect, useMemo, useRef, useState } from 'react'
import { addNotes, tellAdded, type Added } from './add'
import { byOrder, plural, useApp } from './app-context'
import { contains, downloadBackup, missingPictures, readBackup } from './backup'
import { allowCopy, keepBoth, keepBrowserNotes, stopCopy, takeFoundNotes, useCopy } from './copy'
import { chooseDrive, driveReady } from './drive'
import { chooseFolder, folderSupported } from './folder'
import { LOOKS, type LookId } from './paper'
import { buildIndex, search } from './search'
import { BIN_DAYS, daysLeft, exportLibrary, getKey, importLibrary, type Backup } from './storage'
import { Modal } from './ui'

const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const summary = (b: Backup) => {
  const c = contains(b)
  return `${plural(c.notebooks, 'notebook')} with ${plural(c.lectures, 'lecture')}, saved ${when(b.savedAt)}`
}

export function SearchPanel({ onClose }: { onClose: () => void }) {
  const app = useApp()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState<Awaited<ReturnType<typeof buildIndex>> | null>(null)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => void buildIndex(app.lib).then(setIndex), [app.lib])
  const hits = useMemo(() => (index ? search(index, query) : []), [index, query])
  const openFirst = () => list.current?.querySelector('button')?.click()
  // Enter can come before the notes have been read. Then the first result opens as soon as they are.
  const early = useRef(false)
  useEffect(() => {
    if (index && early.current) openFirst()
    early.current = false
  }, [index])
  return (
    <Modal title="Search all notebooks" onClose={onClose} wide>
      <input
        className="search-box" type="search" data-start value={query} placeholder="Words in your notes or on sticky notes" aria-label="Search for"
        onChange={(e) => { early.current = false; setQuery(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { if (index) openFirst(); else early.current = true }
          if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector('button')?.focus() }
        }}
      />
      <ul className="hits" ref={list} onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...list.current!.querySelectorAll('button')]
        all[Math.min(Math.max(all.indexOf(document.activeElement as HTMLButtonElement) + step, 0), all.length - 1)]?.focus()
      }}>
        {hits.map((h, i) => (
          <li key={i}>
            <button onClick={() => { onClose(); app.jumpTo(h.notebook, h) }}>
              <span>{h.before}<mark>{h.match}</mark>{h.after}</span>
              <small>{h.where}{h.kind === 'note' && <em>Sticky note</em>}</small>
            </button>
          </li>
        ))}
      </ul>
      {query.trim() && index && !hits.length && <p>Nothing found for "{query.trim()}".</p>}
    </Modal>
  )
}

export function SettingsPanel({ choose, onClose }: { choose: boolean; onClose: () => void }) {
  const app = useApp()
  const copy = useCopy()
  const file = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')
  const [undo, setUndo] = useState<Backup | null>(null)
  const [chosen, setChosen] = useState<{ notes: Backup; lost: number } | null>(null)
  useEffect(() => void getKey('beforeRestore').then((b: Backup | undefined) => setUndo(b && b.notebooks.length ? b : null)), [app.lib])
  useEffect(() => { if (choose) file.current!.click() }, [])
  const attempt = (job: () => Promise<unknown>) => () => {
    setProblem('')
    job().catch((e) => { console.error(e); setProblem((e as Error).message) })
  }
  const here = contains(app.lib)
  const mine = `the ${plural(here.notebooks, 'notebook')} and ${plural(here.lectures, 'lecture')} here now`
  async function open(f: File) {
    const notes = await readBackup(f)
    const lost = await missingPictures(notes)
    if (here.notebooks || lost) setChosen({ notes, lost })
    else await restore(notes)
  }
  async function add(b: Backup) {
    await app.leave()
    const added = addNotes(await exportLibrary(), b)
    if (!added.notebooks && !added.lectures) {
      app.say('You already have everything in this file. Nothing was added.')
      return onClose()
    }
    await importLibrary(added.library)
    await app.reload()
    app.say(tellAdded(added))
    onClose()
  }
  async function undoLast(b: Backup) {
    if (here.notebooks && !(await app.ask({
      title: 'Undo the last restore or add?', yes: 'Replace my notes', danger: true,
      body: `This holds ${summary(b)}. It replaces ${mine}, with anything written since. You can undo this from Settings.`,
    }))) return
    await restore(b)
  }
  async function restore(b: Backup) {
    await app.leave()
    await importLibrary(b)
    await app.reload()
    app.say('Your notes are back on the shelf')
    onClose()
  }
  const busy = copy.status === 'saving'
  return (
    <Modal title="Settings and backup" onClose={onClose}>
      <section>
        <h3>Look</h3>
        <div className="look-choice" role="group" aria-label="Look">
          {Object.entries(LOOKS).map(([id, label]) => (
            <button key={id} data-look={id} aria-pressed={app.settings.look === id} onClick={() => app.setSettings({ look: id as LookId })}><i />{label}</button>
          ))}
        </div>
        <OpeningChoice />
      </section>
      <section>
        <h3>Automatic saving</h3>
        {copy.status === 'none' ? (
          <>
            <p>Choose a place once, and the app keeps a second copy there by itself, a few seconds behind your typing.</p>
            <CopyChoices attempt={(job) => attempt(job)()} />
          </>
        ) : (
          <>
            <p>
              {copy.status === 'ask' && (copy.kind === 'drive' ? <>Saving to Google Drive (<b>{copy.name}</b>) is paused until you continue. Google asks for this about once an hour.</> : <>The browser needs your OK to keep saving to <b>{copy.name}</b>.</>)}
              {copy.status === 'error' && <>{copy.message} Your notes are still safe in this browser.</>}
              {(copy.status === 'ok' || busy) && <>Saving to {copy.kind === 'drive' ? <>Google Drive (<b>{copy.name}</b>), in the Paper Notes folder</> : <><b>{copy.name}</b>, in the file paper-notes.json</>}.{copy.savedAt && ` Last copy: ${when(copy.savedAt)}.`}</>}
            </p>
            {copy.status === 'ask' && <button className="main" onClick={attempt(allowCopy)}>{copy.kind === 'drive' ? 'Continue' : 'Allow saving'}</button>}
            <button onClick={attempt(stopCopy)}>Stop saving there</button>
          </>
        )}
      </section>
      <section>
        <h3>Backup file (optional)</h3>
        <p>For an extra copy, or to move your notes to another device. You don't need this every time if automatic saving is set up above.</p>
        <p>{app.settings.lastBackup ? `Last backup: ${when(app.settings.lastBackup)}.` : 'No backup made yet.'}</p>
        <button onClick={attempt(async () => { await downloadBackup(); app.setSettings({ lastBackup: Date.now() }) })}>Back up everything</button>
        <button onClick={() => file.current!.click()}>Restore or add from a file</button>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Backup file" onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) attempt(() => open(f))()
        }} />
        {undo && <button onClick={attempt(() => undoLast(undo))}>Undo last restore or add</button>}
      </section>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {chosen && (
        <Modal title="Open this backup?" onClose={() => setChosen(null)}>
          <p>It holds {summary(chosen.notes)}.</p>
          {chosen.lost > 0 && <p><b>{plural(chosen.lost, 'picture')} can't be found in this file.</b> The file paper-notes.json keeps pictures separately. To bring them too, use "Back up everything" where the notes come from, and open that file instead.</p>}
          {here.notebooks > 0 && <>
            <p><b>Add</b> keeps your notes exactly as they are and brings in what you don't have. If a lecture differs from yours, you get both.</p>
            <p><b>Replace</b> swaps {mine} for the ones in the file.</p>
            <p className="hint">You can undo either one in Settings.</p>
          </>}
          <div className="answers">
            <button onClick={() => setChosen(null)}>Cancel</button>
            {here.notebooks > 0 && <button className="danger" onClick={() => { setChosen(null); attempt(() => restore(chosen.notes))() }}>Replace my notes</button>}
            {here.notebooks > 0
              ? <button data-start className="main" onClick={() => { setChosen(null); attempt(() => add(chosen.notes))() }}>Add to my notes</button>
              : <button data-start className="main" onClick={() => { setChosen(null); attempt(() => restore(chosen.notes))() }}>Bring these notes in</button>}
          </div>
        </Modal>
      )}
      <p className="hint"><a href="privacy.html" target="_blank" rel="noreferrer">Privacy</a></p>
    </Modal>
  )
}

/** The opening plays before the app has loaded (see index.html), so its switch is kept where that can read it. */
function OpeningChoice() {
  const [on, setOn] = useState(() => localStorage.getItem('paper-notes:opening') !== 'off')
  return (
    <label className="switch"><input type="checkbox" checked={on} onChange={(e) => {
      setOn(e.target.checked)
      if (e.target.checked) localStorage.removeItem('paper-notes:opening')
      else localStorage.setItem('paper-notes:opening', 'off')
    }} /> Play the opening when I come here</label>
  )
}

/** The places a copy can go. Used on the shelf and in Settings. */
export function CopyChoices({ attempt }: { attempt: (job: () => Promise<void>) => void }) {
  return (
    <>
      <button className="main" disabled={!driveReady} onClick={() => attempt(chooseDrive)}>Save to Google Drive</button>
      <button disabled={!folderSupported} onClick={() => attempt(chooseFolder)}>Save to a folder</button>
      <small className="choice-hint">
        {driveReady ? 'The app only sees the files it makes itself, not the rest of your Drive.' : "Google Drive isn't connected to this app yet. It needs a one-time setup by the app's owner."}
        {!folderSupported && " This browser can't save to folders. To use that, open this site in Microsoft Edge or Google Chrome on a computer."}
      </small>
    </>
  )
}

/** Shown when the chosen place holds notes this browser didn't write. Nothing is overwritten until the user decides. */
export function CopyQuestion() {
  const app = useApp()
  const copy = useCopy()
  const [busy, setBusy] = useState(false)
  const drive = copy.kind === 'drive'
  if (copy.status !== 'conflict') return null
  const here = contains(app.lib)
  const act = (job: () => Promise<void>) => async () => {
    setBusy(true)
    try {
      await job()
    } catch (e) {
      console.error(e)
      app.say("That didn't work, but no notes were lost. Please try again.")
    }
    setBusy(false)
  }
  const take = act(async () => { await app.leave(); await takeFoundNotes(); await app.reload(); app.say('Your notes are back on the shelf') })
  const both = act(async () => {
    await app.leave()
    let added: Added | undefined
    await keepBoth((mine, found) => (added = addNotes(mine, found, drive ? 'Google Drive' : 'the folder')).library)
    await app.reload()
    if (added) app.say(added.notebooks || added.lectures ? tellAdded(added) : 'Your notes here already held everything')
  })
  const canMix = !!copy.found && here.notebooks > 0
  return (
    <Modal title={`${drive ? 'Your Google Drive' : 'This folder'} already has notes`} onClose={act(stopCopy)}>
      <p>{copy.found ? <>In <b>{copy.name}</b>: {summary(copy.found)}.</> : <>The notes file in <b>{copy.name}</b> can't be read. {copy.message}</>}</p>
      <p>In this browser: {here.notebooks ? `${plural(here.notebooks, 'notebook')} with ${plural(here.lectures, 'lecture')}` : 'nothing yet'}.</p>
      {canMix && <p>With <b>Keep both</b>, nothing is lost: if a lecture is different in the two places, you get both versions.</p>}
      {canMix && <button className="main" disabled={busy} onClick={both}>Keep both</button>}
      {copy.found && <button className={here.notebooks ? '' : 'main'} disabled={busy} onClick={take}>Use the {drive ? 'notes from Google Drive' : "folder's notes"}</button>}
      {(here.notebooks > 0 || !copy.found) && <button disabled={busy} onClick={act(keepBrowserNotes)}>Keep this browser's notes</button>}
      <button disabled={busy} onClick={act(stopCopy)}>Decide later</button>
      <p className="hint">Whichever you choose, the other set is kept: {drive ? 'the Google Drive file is renamed' : 'the folder\'s file goes into "Older copies"'}, and this browser's notes can be brought back in Settings.</p>
    </Modal>
  )
}

export function BinPanel({ onClose }: { onClose: () => void }) {
  const app = useApp()
  const { notebooks, sections } = app.lib
  const books = notebooks.filter((n) => n.deleted).map((n) => ({ kind: 'Notebook', id: n.id, name: n.name, deleted: n.deleted!, lectures: sections.filter((s) => s.notebook === n.id).map((s) => s.id) }))
  const pages = sections.filter((s) => s.deleted).map((s) => ({ kind: 'Lecture', id: s.id, name: s.title, deleted: s.deleted!, from: notebooks.find((n) => n.id === s.notebook)?.name }))
  const items = [...books, ...pages].sort((a, b) => b.deleted - a.deleted)
  const erase = (list: typeof items) => app.erase(list.filter((i) => 'lectures' in i).map((i) => i.id), list.flatMap((i) => ('lectures' in i ? i.lectures : [i.id])))
  function restore(i: (typeof items)[number]) {
    if ('lectures' in i) {
      const n = notebooks.find((x) => x.id === i.id)!
      app.put({ notebooks: [{ ...n, deleted: undefined, order: notebooks.length }] })
    } else {
      const s = sections.find((x) => x.id === i.id)!
      const n = notebooks.find((x) => x.id === s.notebook)!
      const last = Math.max(-1, ...sections.filter((x) => x.notebook === n.id && !x.deleted).sort(byOrder).map((x) => x.order))
      // Put it back where it was if possible, and bring back its notebook when that is deleted too.
      app.put({ sections: [{ ...s, deleted: undefined, order: Math.min(s.order, last + 1) }], notebooks: n.deleted ? [{ ...n, deleted: undefined }] : [] })
    }
    app.say(`"${i.name}" is back`)
  }
  return (
    <Modal title="Bin" onClose={onClose}>
      <p>{items.length ? `Things here are deleted forever after ${BIN_DAYS} days.` : 'The bin is empty.'}</p>
      <ul className="bin">
        {items.map((i) => (
          <li key={i.id}>
            <span><b>{i.name}</b><small>{i.kind}{'from' in i && i.from ? ` from ${i.from}` : ''}, deleted {when(i.deleted)}. {daysLeft(i.deleted) > 1 ? `${daysLeft(i.deleted)} days left` : 'Last day'}</small></span>
            <button onClick={() => restore(i)} aria-label={`Restore ${i.name}`}>Restore</button>
            <button className="danger" aria-label={`Delete ${i.name} forever`} onClick={async () => {
              if (await app.ask({ title: `Delete "${i.name}" forever?`, body: "This can't be undone.", yes: 'Delete forever', danger: true })) erase([i])
            }}>Delete forever</button>
          </li>
        ))}
      </ul>
      {items.length > 1 && (
        <button className="danger" onClick={async () => {
          if (await app.ask({ title: 'Empty the bin?', body: `${plural(items.length, 'item')} will be deleted forever. This can't be undone.`, yes: 'Empty the bin', danger: true })) erase(items)
        }}>Empty the bin</button>
      )}
    </Modal>
  )
}
