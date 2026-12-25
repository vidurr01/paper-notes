import { Extension, type Editor } from '@tiptap/core'
import { Slice } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'

/** Left, center or right, kept on each paragraph and heading. Left is the normal state and isn't saved. */
export type Side = 'left' | 'center' | 'right'
const TYPES = ['paragraph', 'heading']

/** The side of the first selected paragraph, or null when there is nothing to align. */
export function sideOf(editor: Editor): Side | null {
  const { doc, selection } = editor.state
  let side: Side | null = null
  doc.nodesBetween(selection.from, selection.to, (n) => {
    if (!side && TYPES.includes(n.type.name)) side = n.attrs.align ?? 'left'
    return !side
  })
  return side
}
export function setSide(editor: Editor, side: Side) {
  const align = side === 'left' ? null : side
  return TYPES.reduce((chain, type) => chain.updateAttributes(type, { align }), editor.chain().focus()).run()
}

export const Align = Extension.create({
  name: 'align',
  addGlobalAttributes: () => [{
    types: TYPES,
    attributes: {
      align: {
        default: null,
        // Word writes align="center", other places use a style.
        parseHTML: (e) => [e.style.textAlign, e.getAttribute('align')].find((a) => a === 'center' || a === 'right') ?? null,
        renderHTML: (a) => (a.align === 'center' || a.align === 'right' ? { style: `text-align: ${a.align}` } : {}),
      },
    },
  }],
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        // Pasted on an empty line, the first paragraph would only give its words. This brings its alignment too.
        transformPasted: (slice, view) => {
          const { parent } = view.state.selection.$from
          const { content, openStart, openEnd } = slice
          if (parent.type.name !== 'paragraph' || parent.content.size || openStart !== 1 || !content.firstChild?.attrs.align) return slice
          return new Slice(content, 0, content.childCount > 1 ? openEnd : 0)
        },
      },
    }),
  ],
  // The same keys as Google Docs
  addKeyboardShortcuts: () => ({
    'Mod-Shift-l': ({ editor }) => setSide(editor, 'left'),
    'Mod-Shift-e': ({ editor }) => setSide(editor, 'center'),
    'Mod-Shift-r': ({ editor }) => setSide(editor, 'right'),
  }),
})
