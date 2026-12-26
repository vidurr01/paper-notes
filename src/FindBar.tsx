import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useEditorState, type Editor } from '@tiptap/react'
import { plural } from './app-context'
import { find, found, replace, step, stopFinding } from './find'
import { Icon } from './ui'

/** `call` goes up each time Ctrl+H is pressed, to bring the cursor back here. */
export function FindBar({ editor, call, say, onClose }: { editor: Editor; call: number; say: (text: string) => void; onClose: () => void }) {
  const [words, setWords] = useState('')
  const [other, setOther] = useState('')
  const [exact, setExact] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const { count, at } = useEditorState({ editor, selector: ({ editor: e }) => found(e) })

  useEffect(() => {
    const { selection, doc } = editor.state
    const picked = selection.$from.sameParent(selection.$to) ? doc.textBetween(selection.from, selection.to) : ''
    box.current!.focus()
    // Done before the next key can arrive, or the first letters typed would be lost.
    queueMicrotask(() => {
      if (picked && picked.length <= 100) flushSync(() => setWords(picked))
      box.current?.select()
    })
  }, [call, editor])
  useEffect(() => find(editor, words, exact), [editor, words, exact])
  useEffect(() => () => stopFinding(editor), [editor]) // also when another lecture opens

  const close = () => {
    // The cursor goes back before the bar disappears, so a quick Ctrl+Z isn't lost.
    stopFinding(editor)
    editor.view.focus()
    onClose()
  }
  const all = () => {
    const n = replace(editor, other, true)
    if (n) say(`Replaced ${plural(n, 'match').replace('matchs', 'matches')}. Ctrl+Z in the text brings them back.`)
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
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replace(editor, other, false) } }} />
        <button disabled={!count} onClick={() => replace(editor, other, false)}>Replace</button>
        <button disabled={!count} onClick={all}>Replace all</button>
      </div>
      <label><input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Match capital letters and accents</label>
    </div>
  )
}
