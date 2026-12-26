import { useState } from 'react'
import { getMarkRange, type Editor } from '@tiptap/core'
import { toAddress } from './format'
import { Modal } from './ui'

/** What Ctrl+K works on: the link at the cursor, the selected words, or a new link. */
function target(editor: Editor) {
  const { selection, schema } = editor.state
  const { from, to, empty, $from } = selection
  const link = empty ? getMarkRange($from, schema.marks.link) : undefined
  const href: string = editor.getAttributes('link').href ?? ''
  return { from: link?.from ?? from, to: link?.to ?? to, href, fresh: empty && !link }
}
/** Code can't hold links, and a formula or picture on its own can't be one. */
export const canLink = (editor: Editor) => {
  const { selection, schema, doc } = editor.state
  if (selection.empty) return selection.$from.parent.inlineContent && selection.$from.parent.type.allowsMarkType(schema.marks.link)
  let words = false
  doc.nodesBetween(selection.from, selection.to, (n, _pos, parent) => void (words ||= n.isText && !!parent?.type.allowsMarkType(schema.marks.link)))
  return words
}
export function removeLink(editor: Editor) {
  const { from, to } = target(editor)
  editor.chain().focus().command(({ tr, state }) => { tr.removeMark(from, to, state.schema.marks.link); return true }).run()
}

export function LinkPanel({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [at] = useState(() => target(editor))
  const [href, setHref] = useState(at.href)
  const [words, setWords] = useState('')
  const [problem, setProblem] = useState('')
  const save = () => {
    const address = toAddress(href)
    if (!address) return setProblem("That doesn't look like a web address. Try one like example.com.")
    onClose()
    // Wait for the window to close, because it hands the cursor back as it goes.
    setTimeout(() => {
      const { state } = editor
      const link = state.schema.marks.link.create({ href: address })
      const tr = state.tr.setMeta('preventAutolink', true)
      if (at.fresh) tr.replaceWith(at.from, at.to, state.schema.text(words.trim() || href.trim(), [...(state.storedMarks ?? state.selection.$from.marks()).filter((m) => m.type !== link.type), link]))
      else tr.addMark(at.from, at.to, link)
      editor.view.dispatch(tr)
      editor.view.focus()
    }, 30)
  }
  return (
    <Modal title={at.href ? 'Edit link' : 'Add a link'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save() }}>
        {at.fresh && <label>Words to show (optional)<input value={words} onChange={(e) => setWords(e.target.value)} /></label>}
        <label className="next">Web address<input data-start value={href} placeholder="example.com" spellCheck={false} onChange={(e) => { setHref(e.target.value); setProblem('') }} /></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="answers">
          {at.href && <button type="button" className="danger" onClick={() => { onClose(); setTimeout(() => removeLink(editor), 30) }}>Remove link</button>}
          <button type="submit" className="main">{at.href ? 'Save' : 'Add link'}</button>
        </div>
      </form>
    </Modal>
  )
}
