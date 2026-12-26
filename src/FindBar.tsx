import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useEditorState, type Editor } from '@tiptap/react'
import { find, found, readNotes, replace, step, stopFinding, type NoteText } from './find'
import { Icon } from './ui'

/** `call` goes up each time Ctrl+H is pressed, to bring the cursor back here. */
export function FindBar({ editor, notes, setNotes, call, say, onClose }: {
  editor: Editor
  notes: NoteText[]
  setNotes: (texts: NoteText[]) => void
  call: number
  say: (text: string, action?: { label: string; run: () => void }) => void
  onClose: () => void
}) {
  const [words, setWords] = useState('')
  const [other, setOther] = useState('')
  const [exact, setExact] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const { count, at } = useEditorState({ editor, selector: ({ editor: e }) => found(e) })

  useEffect(() => {
    const { selection, doc } = editor.state
    const note = document.activeElement
    const picked = note instanceof HTMLTextAreaElement ? note.value.slice(note.selectionStart, note.selectionEnd)
      : selection.$from.sameParent(selection.$to) ? doc.textBetween(selection.from, selection.to) : ''
    box.current!.focus()
    // Done before the next key can arrive, or the first letters typed would be lost.
    queueMicrotask(() => {
      if (picked && picked.length <= 100) flushSync(() => setWords(picked))
      box.current?.select()
    })
  }, [call, editor])
  // In the order they are on the pages. Before the search below, so it knows them.
  const texts = JSON.stringify(notes.map(({ id, text, points }) => ({ id, text, points })))
  useEffect(() => readNotes(editor, JSON.parse(texts)), [editor, texts])
  useEffect(() => find(editor, words, exact), [editor, words, exact])
  useEffect(() => () => stopFinding(editor), [editor]) // also when another lecture opens

  const close = () => {
    // The cursor goes back before the bar disappears, so a quick Ctrl+Z isn't lost.
    stopFinding(editor)
    editor.view.focus()
    onClose()
  }
  const change = (all: boolean) => {
    const before = notes
    const done = replace(editor, other, all)
    if (all) box.current!.focus() // the button just used may switch off, and Esc should still work
    const after = editor.state.doc
    if (done.notes.length) setNotes(done.notes)
    const left = done.broken ? ` ${done.broken === 1 ? 'One was' : `${done.broken} were`} left alone, because this would break the formula.` : ''
    if (!done.count) return left && say(`Nothing was replaced.${left}`)
    if (!all && !done.notes.length) return
    say(`Replaced ${done.count} ${done.count === 1 ? 'match' : 'matches'}.${left}`, {
      label: 'Undo',
      run: () => {
        // Text written since then is never undone from here.
        const same = editor.state.doc.eq(after)
        if (done.inText && same) editor.commands.undo()
        setNotes(done.notes.map((n) => { const { id, text, points } = before.find((b) => b.id === n.id)!; return { id, text, points } }))
        if (done.inText && !same) say('The text has changed since then. Use Ctrl+Z in the text to go back.')
      },
    })
  }
  return (
    <div className="find-bar" role="search" aria-label="Find and replace" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
      <div>
        <input ref={box} value={words} placeholder="Find in this lecture" aria-label="Find" onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(editor, e.shiftKey ? -1 : 1) } }} />
        <span role="status">{words && (count ? `${at + 1} of ${count}` : 'None')}</span>
        <button title="Previous (Shift+Enter)" aria-label="Previous match" disabled={!count} onClick={() => step(editor, -1)}><Icon d="M4 10l4-4 4 4" /></button>
        <button title="Next (Enter)" aria-label="Next match" disabled={!count} onClick={() => step(editor, 1)}><Icon d="M4 6l4 4 4-4" /></button>
        <button title="Close (Esc)" aria-label="Close find and replace" onClick={close}><Icon d="M4 4l8 8M12 4l-8 8" /></button>
      </div>
      <div>
        <input value={other} placeholder="Replace with" aria-label="Replace with" onChange={(e) => setOther(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); change(false) } }} />
        <button disabled={!count} onClick={() => change(false)}>Replace</button>
        <button disabled={!count} onClick={() => change(true)}>Replace all</button>
      </div>
      <label><input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Match capital letters and accents</label>
    </div>
  )
}
