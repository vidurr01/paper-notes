import { Modal, type MenuItem } from './ui'

type Keys = [what: string, keys: string]
const TEXT: Keys[] = [
  ['Bold', 'Ctrl+B'], ['Italic', 'Ctrl+I'], ['Underline', 'Ctrl+U'], ['Strike through', 'Alt+Shift+5'], ['Highlight', 'Ctrl+Shift+H'],
  ['Raised letters, like x²', 'Ctrl+.'], ['Lowered letters, like H₂O', 'Ctrl+,'], ['Clear formatting', 'Ctrl+\\'],
  ['Big, medium, small heading', 'Ctrl+Alt+1, 2, 3'], ['Back to normal text', 'Ctrl+Alt+0'],
  ['Align left, center, right', 'Ctrl+Shift+L, E, R'],
  ['Numbered list', 'Ctrl+Shift+7'], ['Bullets', 'Ctrl+Shift+8'], ['Checkboxes', 'Ctrl+Shift+9'], ['Tick a checkbox', 'Ctrl+Enter'],
]
const EDIT: Keys[] = [
  ['Undo', 'Ctrl+Z'], ['Redo', 'Ctrl+Y'], ['Cut, copy, paste', 'Ctrl+X, C, V'], ['Paste without formatting', 'Ctrl+Shift+V'],
  ['Save now (it also saves by itself)', 'Ctrl+S'], ['Open a link', 'Ctrl+click'],
  ['Search all notebooks', 'Ctrl+Shift+F'], ['Remove an empty box, or leave a full one', 'Esc'], ['Show these shortcuts', 'Ctrl+/'],
]
const TYPED: Keys[] = [['Heading', '# and a space'], ['Bullets', '- and a space'], ['Numbered list', '1. and a space'], ['Checkbox', '[ ] and a space']]
// The names in a note's own menu change with the note, so they are written out here. A test checks that none is missing.
const NOTES: Keys[] = [
  ['Attach to text', 'Alt+A'], ['Tape, pin or neither', 'Alt+T'], ['Straighten or tilt', 'Alt+S'], ['Change color', 'Alt+C'], ['Lift to read underneath', 'Alt+L'],
  ['Duplicate', 'Alt+U'], ['Put on top', 'Alt+↑'], ['Slide under', 'Alt+↓'], ['Delete', 'Alt+Del'],
]
const MATH: Keys[] = [['New line', 'Shift+Enter'], ['Words, like its name', '"'], ['Leave a fraction or power', 'Space'], ['Finish', 'Enter']]
const PEN: Keys[] = [['Straight line, square or circle', 'Hold Shift'], ['Undo the last drawing', 'Ctrl+Z'], ['Put the pen away', 'Esc']]

/** Every shortcut in one place. The Insert and Tools shortcuts come from the menus themselves. */
export function Shortcuts({ inserts, tools, onClose }: { inserts: MenuItem[]; tools: MenuItem[]; onClose: () => void }) {
  const fromMenu = (items: MenuItem[]) => items.flatMap((i): Keys[] => (i.keys ? [[i.label, i.keys]] : []))
  const group = (title: string, list: Keys[], hint = '') => (
    <section key={title}>
      <h3>{title}</h3>
      {hint && <p>{hint}</p>}
      <dl>{list.map(([what, keys]) => <div key={what}><dt>{what}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
    </section>
  )
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <div className="shortcuts">
        {group('Insert', fromMenu(inserts))}
        {group('Tools', fromMenu(tools))}
        {group('Text', TEXT)}
        {group('Sticky notes', NOTES, 'Point at a note, or click it, first.')}
        {group('Editing', EDIT)}
        {group('While writing a formula', MATH)}
        {group('While drawing', PEN)}
        {group('At the start of a line', TYPED)}
      </div>
    </Modal>
  )
}
