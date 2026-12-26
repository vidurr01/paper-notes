import { Extension, Mark, type Editor } from '@tiptap/core'
import TiptapLink from '@tiptap/extension-link'

/** Raised and lowered letters. A letter can't be both. */
const small = (name: string, tag: string, key: string) =>
  Mark.create({
    name,
    excludes: 'superscript subscript',
    parseHTML: () => [{ tag }],
    renderHTML: () => [tag, 0],
    addKeyboardShortcuts: () => ({ [key]: ({ editor }) => editor.commands.toggleMark(name) }),
  })

const PLAIN = ['bold', 'italic', 'underline', 'strike', 'highlight', 'superscript', 'subscript', 'code']
/** Links and answers stay, because they are more than looks. Headings stay too, as in Google Docs. */
export function clearFormatting(editor: Editor) {
  const chain = editor.chain().focus()
  for (const mark of PLAIN) chain.unsetMark(mark)
  for (const type of ['paragraph', 'heading']) chain.updateAttributes(type, { align: null })
  return chain.run()
}

const Link = TiptapLink.extend({
  inclusive: () => false, // words typed after a link aren't part of it
  addAttributes() {
    return { ...this.parent?.(), title: { default: null, parseHTML: () => null } }
  },
  renderHTML(props) {
    const [tag, attrs, inside] = this.parent!(props) as [string, Record<string, unknown>, 0]
    return [tag, { ...attrs, title: `${attrs.href}\nCtrl+click to open` }, inside]
  },
}).configure({ openOnClick: false, defaultProtocol: 'https' })

export const formats = [
  small('superscript', 'sup', 'Mod-.'),
  small('subscript', 'sub', 'Mod-,'),
  Link,
  Extension.create({
    name: 'formatKeys',
    addKeyboardShortcuts: () => ({
      'Mod-\\': ({ editor }) => clearFormatting(editor),
      'Alt-Shift-5': ({ editor }) => editor.commands.toggleStrike(), // Google Docs; Ctrl+Shift+S also works
    }),
  }),
]

/** Turns what someone typed into a full web address, or null when it isn't one. */
export function toAddress(typed: string): string | null {
  const text = typed.trim()
  if (!text || /\s/.test(text)) return null
  if (/^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(text)) return `mailto:${text}`
  const full = /^(https?:\/\/|mailto:|tel:)/i.test(text) ? text : `https://${text}`
  try {
    const url = new URL(full)
    if (!url.protocol.startsWith('http')) return full
    return /^localhost$|\.[^.]+$|^\[/.test(url.hostname) && !url.username ? full : null
  } catch {
    return null
  }
}
export const openLink = (href: string) => void window.open(href, '_blank', 'noopener,noreferrer')
