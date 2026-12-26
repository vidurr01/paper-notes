import { Extension, getSchema, type JSONContent } from '@tiptap/core'
import { AllSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import HardBreak from '@tiptap/extension-hard-break'
import Highlight from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Align } from './align'
import { Answer } from './answers'
import { blocks } from './blocks'
import { Finder } from './find'
import { formats } from './format'
import { MathInline } from './mathInline'
import { Point } from './points'

export const extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false, blockquote: false, horizontalRule: false, hardBreak: false, link: false }),
  // Wrapped so CSS can give the new line a little width; see .soft-break in style.css.
  HardBreak.extend({ renderHTML: () => ['span', { class: 'soft-break' }, ['br']] }),
  Extension.create({
    name: 'enterKey',
    priority: 1000,
    addKeyboardShortcuts() {
      return {
        Enter: ({ editor }) => {
          const { selection } = editor.state
          // Without this, Enter does nothing after Ctrl+A.
          if (selection instanceof AllSelection) return editor.commands.deleteSelection()
          const { $from, $to } = selection
          const heading = $from.parent
          if (heading.type.name !== 'heading' || !$from.sameParent($to)) return false
          // Stay in the heading on the next line. Enter on an empty heading returns to normal text.
          if (!heading.content.size) return editor.commands.setParagraph()
          // At the very start, just push the heading down with a plain blank line above it.
          if (selection.empty && $from.parentOffset === 0) return false
          return editor.commands.command(({ tr, state }) => {
            const marks = state.storedMarks ?? $from.marks()
            tr.deleteSelection()
            tr.split(tr.selection.from, 1, [{ type: heading.type, attrs: heading.attrs }]).ensureMarks(marks).scrollIntoView()
            return true
          })
        },
      }
    },
  }),
  ...blocks,
  MathInline,
  Highlight,
  Answer,
  Point,
  Align,
  ...formats,
  Finder,
  TaskList,
  TaskItem.configure({ nested: true }).extend({
    addKeyboardShortcuts() {
      return {
        ...this.parent?.(),
        'Mod-Enter': () => {
          if (!this.editor.isActive('taskItem')) return false
          return this.editor.commands.updateAttributes('taskItem', { checked: !this.editor.getAttributes('taskItem').checked })
        },
      }
    },
  }),
]

const schema = getSchema(extensions)
/** Saved text with every detail filled in, or null when nothing is written. Older files leave newer details out. */
export function fullText(text: JSONContent | null): JSONContent | null {
  if (!text) return null
  try {
    const doc = schema.nodeFromJSON(text)
    return doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph' && !doc.firstChild!.childCount ? null : doc.toJSON()
  } catch {
    return text
  }
}
/** False when saved text can't be shown completely. It must not be opened then, or saving would lose the rest. */
export function canOpen(text: JSONContent | null) {
  if (!text) return true
  try {
    schema.nodeFromJSON(text).check()
    return true
  } catch (e) {
    console.error(e)
    return false
  }
}
