import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { setSide, sideOf, type Side } from './align'
import { useApp } from './app-context'
import { downloadBackup } from './backup'
import { clearFormatting } from './format'
import { FONTS, LOOKS, PAPERS, SIZES, type FontId, type LookId, type PaperId, type SizeId } from './paper'
import { Icon, Menu, type MenuItem } from './ui'

/**
 * The bar over the page, laid out like Google Docs: a row of menus that hold everything, and under
 * it a row with what is used most. A new action belongs in a menu first.
 */
export type Frame = {
  book: string
  lecture: string
  listOpen: boolean
  toggleList: () => void
  newLecture: () => void
  rename: () => void
}
type Coded = MenuItem & { code: string; run: () => void }

const DOWN = 'M4.5 6.5 8 10l3.5-3.5'
const UP = 'M4.5 9.5 8 6l3.5 3.5'
const ICONS = {
  back: 'M10 3 5 8l5 5', search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.5 10.5 14 14', settings: 'M2.5 5h6M12 5h1.5M2.5 11H4M7.5 11h6M10 3.2v3.6M5.8 9.2v3.6',
  undo: 'M5.5 3l-3 3 3 3M2.8 6h6.7a3.5 3.5 0 0 1 0 7H6', redo: 'M10.5 3l3 3-3 3M13.2 6H6.500a3.500 3.500 0 0 0 0 7H10', print: 'M4.5 6V2.5h7V6M4.5 11.5h-2V6h11v5.5h-2M4.5 9.5h7v4h-7z',
  mark: 'M9.5 2.5l4 4L8 12H5l-1-1V8zM2.5 14h11', link: 'M6.800 9.200a2.500 2.500 0 0 0 3.500 0l2.300-2.300a2.500 2.500 0 0 0-3.500-3.500l-.8.8M9.200 6.800a2.500 2.500 0 0 0-3.500 0L3.400 9.100a2.500 2.500 0 0 0 3.500 3.500l.8-.8',
  picture: 'M2.5 3h11v10h-11zM2.500 11L6 7.500l2.500 2.500 2-2 3 3M10.500 5.800v.01', checks: 'M2.500 4.500l1.200 1.200L6 3.200M8.500 4.500h5M2.500 11l1.200 1.200L6 9.700M8.500 11h5',
  bullets: 'M3.200 4v.01M3.200 8v.01M3.200 12v.01M6.500 4h7M6.500 8h7M6.500 12h7', numbers: 'M2.800 3l.8-.4V6M2.400 10.200c.3-.8 1.700-.7 1.600.2-.1.600-1.600 1.300-1.600 2.100h1.700M7 4.300h6.500M7 11.300h6.500',
  clear: 'M4 3.500h8M8 3.500L6.700 9M4.500 13h4M10.500 9.500L14 13M14 9.500L10.500 13', note: 'M3 2.500h10v7l-3.500 4H3zM13 9.500H9.500v4', pen: 'M3 13l.8-3L11 2.800 13.200 5 6 12.200zM9.600 4.200l2.200 2.200',
}
const SIDES: Record<Side, [name: string, keys: string, icon: string]> = {
  left: ['Left', 'Ctrl+Shift+L', 'M2.5 4h11M2.5 8h7M2.5 12h9'],
  center: ['Center', 'Ctrl+Shift+E', 'M2.5 4h11M4.5 8h7M3.5 12h9'],
  right: ['Right', 'Ctrl+Shift+R', 'M2.5 4h11M6.5 8h7M4.5 12h9'],
}
const STYLES = ['Normal text', 'Big heading', 'Heading', 'Small heading']
const sizeName = (s: string) => s[0].toUpperCase() + s.slice(1)

/** The first row. While a lecture loads it stands alone, over an empty second row. */
function Top({ frame, menus, status }: { frame: Frame; menus?: ReactNode; status?: ReactNode }) {
  const app = useApp()
  return (
    <div className="bar-top">
      <button data-renew onClick={() => app.go()} title="Back to the shelf" aria-label="Shelf"><Icon d={ICONS.back} /> <span className="top-word">Shelf</span></button>
      <button className="bar-name" aria-label="Contents" aria-pressed={frame.listOpen} title="Show or hide the list of lectures" onClick={frame.toggleList}><b>{frame.book}</b><span>{frame.lecture}</span></button>
      {menus}
      <div className="bar-right">
        {status}
        <button onClick={app.openSearch} title="Search all notebooks (Ctrl+Shift+F)" aria-label="Search"><Icon d={ICONS.search} /> <span className="top-word">Search</span></button>
        <button onClick={app.openSettings} title="Settings" aria-label="Settings"><Icon d={ICONS.settings} /> <span className="top-word">Settings</span></button>
      </div>
    </div>
  )
}
export function EmptyBar({ frame }: { frame: Frame }) {
  const { menusHidden } = useApp().settings
  return <nav className={`toolbar${menusHidden ? ' low' : ''}`} aria-label="Writing tools">{!menusHidden && <Top frame={frame} />}<div className="tray" /></nav>
}

/** Where the cursor was before a menu took it: in the text, or on a sticky note. */
type Before = { current: HTMLTextAreaElement | null }

export function Bar({ editor, frame, status, font, size, setFont, setSize, paper, setPaper, inserts, tools, paste, showKeys }: {
  editor: Editor; frame: Frame; status: ReactNode
  font: FontId; setFont: (f: FontId) => void
  size: SizeId; setSize: (s: SizeId) => void
  paper: PaperId; setPaper: (p: PaperId) => void
  inserts: Coded[]; tools: Coded[]
  paste: (plain: boolean) => Promise<void>
  showKeys: () => void
}) {
  const app = useApp()
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      level: e.isActive('heading') ? (e.getAttributes('heading').level as number) : 0,
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), highlight: e.isActive('highlight'),
      strike: e.isActive('strike'), raised: e.isActive('superscript'), lowered: e.isActive('subscript'),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), table: e.isActive('table'),
      side: sideOf(e), some: !e.state.selection.empty,
      undo: e.can().undo(), redo: e.can().redo(),
    }),
  })
  const bar = useRef<HTMLElement>(null)
  const names = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ name: string; from: HTMLElement } | null>(null)
  const note: Before = useRef<HTMLTextAreaElement>(null)

  // The list of lectures and the find window sit just below the bar, which can wrap in a small window.
  useEffect(() => {
    const watch = new ResizeObserver(() => document.documentElement.style.setProperty('--bar-h', `${bar.current!.offsetHeight}px`))
    watch.observe(bar.current!)
    return () => watch.disconnect()
  }, [])

  const run = () => editor.chain().focus()
  const tool = (list: Coded[], code: string) => list.find((i) => i.code === code)!
  const level = (n: number) => (n ? run().setHeading({ level: n as 1 | 2 | 3 }).run() : run().setParagraph().run())
  /** Works on the sticky note being written on, or else on the text. */
  const edit = (command: 'cut' | 'copy' | 'undo' | 'redo' | 'selectAll', inText?: () => void) => () => {
    if (!note.current && inText) return inText()
    ;(note.current ?? editor.view).focus()
    if (!document.execCommand(command)) app.say(`That didn't work. Press Ctrl+${command === 'cut' ? 'X' : 'C'} instead.`)
  }
  const pasteHere = (plain: boolean) => async () => {
    if (!note.current) return paste(plain)
    note.current.focus()
    try {
      document.execCommand('insertText', false, await navigator.clipboard.readText())
    } catch {
      app.say("The browser didn't allow pasting from here. Press Ctrl+V instead.")
    }
  }
  const backUp = () => void downloadBackup().then(
    () => app.setSettings({ lastBackup: Date.now() }),
    (e) => { console.error(e); app.say("The backup file couldn't be made. Please try again.") },
  )

  const styles = STYLES.map((label, n): MenuItem => ({ label, keys: `Ctrl+Alt+${n}`, on: on.level === n, run: () => level(n) }))
  const sides = (Object.keys(SIDES) as Side[]).map((s): MenuItem => ({ label: SIDES[s][0], keys: SIDES[s][1], on: on.side === s, run: () => setSide(editor, s) }))
  const table: MenuItem[] = [
    { label: 'Add row below', keys: 'Tab in last cell', run: () => run().addRowAfter().run() },
    { label: 'Add column to the right', run: () => run().addColumnAfter().run() },
    { label: 'Delete this row', run: () => run().deleteRow().run() },
    { label: 'Delete this column', run: () => run().deleteColumn().run() },
    { label: 'Delete table', danger: true, run: () => run().deleteTable().run() },
  ]
  const hidden = !!app.settings.menusHidden
  const hide = (menusHidden: boolean) => app.setSettings({ menusHidden })
  const canCopy = on.some || !!note.current
  const menus: Record<string, MenuItem[]> = {
    File: [
      { label: 'New lecture', run: frame.newLecture },
      { label: 'Rename lecture', run: frame.rename },
      { ...tool(tools, 'PDF'), gap: true },
      { label: 'Back up everything', gap: true, run: backUp },
      { label: 'Restore or add from a file', run: app.openBackup },
      { label: 'Bin', gap: true, run: app.openBin },
    ],
    Edit: [
      { label: 'Undo', keys: 'Ctrl+Z', disabled: !on.undo && !note.current, run: edit('undo', () => run().undo().run()) },
      { label: 'Redo', keys: 'Ctrl+Y', disabled: !on.redo && !note.current, run: edit('redo', () => run().redo().run()) },
      { label: 'Cut', keys: 'Ctrl+X', gap: true, disabled: !canCopy, run: edit('cut') },
      { label: 'Copy', keys: 'Ctrl+C', disabled: !canCopy, run: edit('copy') },
      { label: 'Paste', keys: 'Ctrl+V', run: () => void pasteHere(false)() },
      { label: 'Paste without formatting', keys: 'Ctrl+Shift+V', run: () => void pasteHere(true)() },
      { label: 'Select all', keys: 'Ctrl+A', gap: true, run: edit('selectAll', () => run().selectAll().run()) },
      tool(tools, 'Find'),
    ],
    View: [
      { label: 'Contents list', on: frame.listOpen, run: frame.toggleList },
      { label: 'Hide the menu row', run: () => hide(true) },
      { label: 'Paper', gap: true, items: Object.entries(PAPERS).map(([id, label]) => ({ label, on: paper === id, run: () => setPaper(id as PaperId) })) },
      { label: 'Look', items: Object.entries(LOOKS).map(([id, label]) => ({ label, on: app.settings.look === id, run: () => app.setSettings({ look: id as LookId }) })) },
    ],
    Insert: inserts,
    Format: [
      { label: 'Paragraph style', items: styles },
      { label: 'Bold', keys: 'Ctrl+B', gap: true, on: on.bold, run: () => run().toggleBold().run() },
      { label: 'Italic', keys: 'Ctrl+I', on: on.italic, run: () => run().toggleItalic().run() },
      { label: 'Underline', keys: 'Ctrl+U', on: on.underline, run: () => run().toggleUnderline().run() },
      { label: 'Strike through', keys: 'Alt+Shift+5', on: on.strike, run: () => run().toggleStrike().run() },
      { label: 'Highlight', keys: 'Ctrl+Shift+H', on: on.highlight, run: () => run().toggleHighlight().run() },
      { label: 'Raised letters, like x²', keys: 'Ctrl+.', on: on.raised, run: () => run().toggleMark('superscript').run() },
      { label: 'Lowered letters, like H₂O', keys: 'Ctrl+,', on: on.lowered, run: () => run().toggleMark('subscript').run() },
      { label: 'Align', gap: true, disabled: !on.side, items: sides },
      { label: 'Bullets and numbering', items: [
        { label: 'Bullets', keys: 'Ctrl+Shift+8', on: on.bullet, run: () => run().toggleBulletList().run() },
        { label: 'Numbered list', keys: 'Ctrl+Shift+7', on: on.ordered, run: () => run().toggleOrderedList().run() },
        { label: 'Checkboxes', keys: 'Ctrl+Shift+9', on: on.task, run: () => run().toggleTaskList().run() },
      ] },
      { label: 'Font and size', items: [
        ...Object.entries(FONTS).map(([id, f]) => ({ label: f.label, on: font === id, run: () => setFont(id as FontId) })),
        ...Object.keys(SIZES).map((s, i) => ({ label: sizeName(s), gap: !i, on: size === s, run: () => setSize(s as SizeId) })),
      ] },
      { label: 'Clear formatting', keys: 'Ctrl+\\', gap: true, run: () => clearFormatting(editor) },
    ],
    Tools: [
      ...tools.filter((t) => !['PDF', 'Find'].includes(t.code)),
      { label: 'Search all notebooks', keys: 'Ctrl+Shift+F', gap: true, run: app.openSearch },
    ],
    Help: [
      { label: 'Keyboard shortcuts', keys: 'Ctrl+/', run: showKeys },
      { label: 'Privacy', run: () => void window.open('privacy.html', '_blank', 'noopener') },
    ],
  }
  const row = Object.keys(menus)
  const lists: Record<string, MenuItem[]> = { ...menus, style: styles, side: sides, table }
  const open = (name: string, from: HTMLElement) => {
    const at = document.activeElement
    // Going from one menu to the next, the first one's answer still holds.
    if (!menu) note.current = at instanceof HTMLTextAreaElement && at.closest('.note') ? at : null
    setMenu({ name, from })
  }
  const close = () => {
    setMenu(null)
    ;(note.current ?? editor.view).focus()
  }
  const turn = (by: number) => {
    const next = row[(row.indexOf(menu!.name) + by + row.length) % row.length]
    open(next, names.current!.children[row.indexOf(next)] as HTMLElement)
  }
  /** A button that opens a menu. A second click closes it. */
  const opener = (name: string) => ({
    'aria-haspopup': 'menu' as const,
    'aria-expanded': menu?.name === name,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onClick: (e: React.MouseEvent<HTMLElement>) => (menu?.name === name ? close() : open(name, e.currentTarget)),
  })
  const B = (inside: ReactNode, title: string, active: boolean, action: () => void, disabled = false) => (
    <button title={title} aria-label={title} aria-pressed={active} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={action}>{inside}</button>
  )
  const icon = (name: keyof typeof ICONS) => <Icon d={ICONS[name]} size={17} />
  const down = <Icon d={DOWN} size={11} />
  const side = SIDES[on.side ?? 'left']

  return (
    <nav className={`toolbar${hidden ? ' low' : ''}`} aria-label="Writing tools" ref={bar}>
      {/* With the row hidden, the saved message moves to the corner, because it must never be missed. */}
      {hidden ? status : <Top frame={frame} status={status} menus={
        <div className="bar-menus" role="menubar" ref={names}>
          {row.map((name) => (
            <button key={name} {...opener(name)} onPointerEnter={(e) => { if (menu && row.includes(menu.name) && menu.name !== name) open(name, e.currentTarget) }}>{name}</button>
          ))}
        </div>
      } />}
      <div className="tray">
        {B(icon('undo'), 'Undo (Ctrl+Z)', false, () => run().undo().run(), !on.undo)}
        {B(icon('redo'), 'Redo (Ctrl+Y)', false, () => run().redo().run(), !on.redo)}
        {B(icon('print'), 'Print or save as PDF (Ctrl+P)', false, tool(tools, 'PDF').run)}
        <i />
        <button className="drop" title="Heading or normal text" aria-label={`Style: ${STYLES[on.level]}`} {...opener('style')}><span>{STYLES[on.level]}</span>{down}</button>
        <i />
        <span className="pick"><select aria-label="Font" value={font} onChange={(e) => setFont(e.target.value as FontId)}>
          {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
        </select>{down}</span>
        <i />
        <span className="pick"><select aria-label="Text size" value={size} onChange={(e) => setSize(e.target.value as SizeId)}>
          {Object.keys(SIZES).map((s) => <option key={s} value={s}>{sizeName(s)}</option>)}
        </select>{down}</span>
        <i />
        {B(<b>B</b>, 'Bold (Ctrl+B)', on.bold, () => run().toggleBold().run())}
        {B(<em>I</em>, 'Italic (Ctrl+I)', on.italic, () => run().toggleItalic().run())}
        {B(<u>U</u>, 'Underline (Ctrl+U)', on.underline, () => run().toggleUnderline().run())}
        {B(icon('mark'), 'Highlighter (Ctrl+Shift+H)', on.highlight, () => run().toggleHighlight().run())}
        <i />
        {B(icon('link'), 'Link (Ctrl+K)', false, tool(inserts, 'Link').run)}
        {B(icon('picture'), 'Picture (Alt+I)', false, tool(inserts, 'KeyI').run)}
        <i />
        <button title="Align the text" aria-label={`Align: ${side[0]}`} disabled={!on.side} {...opener('side')}><Icon d={side[2]} size={17} />{down}</button>
        {B(icon('checks'), 'Checkboxes (Ctrl+Shift+9)', on.task, () => run().toggleTaskList().run())}
        {B(icon('bullets'), 'Bullets (Ctrl+Shift+8)', on.bullet, () => run().toggleBulletList().run())}
        {B(icon('numbers'), 'Numbered list (Ctrl+Shift+7)', on.ordered, () => run().toggleOrderedList().run())}
        {B(icon('clear'), 'Clear formatting (Ctrl+\\)', false, () => clearFormatting(editor))}
        <i />
        {on.table && <><button {...opener('table')}>Table {down}</button><i /></>}
        {B(<>{icon('note')}<span className="word">Note</span></>, 'New sticky note (Alt+N)', false, tool(inserts, 'KeyN').run)}
        {B(<><span className="root">√x</span><span className="word">Formula</span></>, 'Formula (Alt+M)', false, tool(inserts, 'KeyM').run)}
        {B(<>{icon('pen')}<span className="word">Pen</span></>, 'Pen (Alt+P)', !!tool(tools, 'KeyP').on, tool(tools, 'KeyP').run)}
        <i />
        {B(<Icon d={hidden ? DOWN : UP} size={17} />, hidden ? 'Show the menu row' : 'Hide the menu row', false, () => hide(!hidden))}
      </div>
      {menu && (
        <Menu
          key={menu.name} at={menu.from.getBoundingClientRect()} items={lists[menu.name]} onClose={close}
          keep={(row.includes(menu.name) ? names : { current: menu.from }) as RefObject<HTMLElement | null>} onTurn={row.includes(menu.name) ? turn : undefined}
        />
      )}
    </nav>
  )
}
