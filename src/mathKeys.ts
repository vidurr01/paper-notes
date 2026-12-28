import type { MathfieldElement } from 'mathlive'

/**
 * Keys the formula editor (MathLive) doesn't handle the way people expect: Space, a new line, and
 * words such as a formula's name. Several lines are stored as \displaylines{... \\ ...}.
 */

/** The parts of MathLive's inside used here. It has no public way to ask which line the cursor is on. */
type Atom = { type: string; parent?: Atom; parentBranch?: string | [row: number, column: number] }
type Inside = { at: (offset: number) => Atom; offsetOf: (a: Atom) => number; root: Atom & { getCell?: (row: number, column: number) => Atom[] | undefined } }
const inside = (f: MathfieldElement) => (f as unknown as { _mathfield?: { model?: Inside } })._mathfield?.model

/** Nothing in it that anyone could read. */
export const isBlank = (latex: string) => !latex.replace(/\\;|\s/g, '')

/** In a line, a matrix or brackets a space is a space. In a fraction, a power or a root it steps out, as in Word. */
function spaceFits(f: MathfieldElement) {
  if (isBlank(f.value)) return false
  const m = inside(f)
  if (!m) return !f.getElementInfo(f.position)?.depth
  for (let a: Atom | undefined = m.at(f.position)?.parent; a && a !== m.root; a = a.parent) if (a.type !== 'leftright') return false
  return true
}
function newLine(f: MathfieldElement) {
  if (f.mode === 'latex') return
  f.executeCommand(['switchMode', 'math']) // a name ends with its line
  // A line can't start inside a fraction, so step out first. In a matrix this adds a row.
  const m = inside(f)
  const inLine = () => {
    const a = m?.at(f.position)
    return a ? a.parent === m!.root || Array.isArray(a.parentBranch) : !f.getElementInfo(f.position)?.depth
  }
  for (let i = 0; i < 12 && !inLine(); i++) f.executeCommand('moveAfterParent')
  f.executeCommand('addRowAfter')
}
/** Goes to the line above or below, as near as possible to the same place. False if there is none. */
export function changeLine(f: MathfieldElement, by: 1 | -1): boolean {
  const m = inside(f)
  if (!m?.root.getCell) return false
  let a = m.at(f.position)
  while (a?.parent && a.parent !== m.root) a = a.parent
  if (!Array.isArray(a?.parentBranch)) return false
  const cell = m.root.getCell(a.parentBranch[0] + by, 0)
  if (!cell?.length) return false
  const right = (offset: number) => f.getElementInfo(offset)?.bounds?.right
  const from = right(f.position) ?? 0
  const spots = cell.map((c) => m.offsetOf(c))
  const far = (offset: number) => Math.abs((right(offset) ?? Infinity) - from)
  f.position = spots.reduce((best, s) => (far(s) < far(best) ? s : best), spots[0])
  return true
}
/** Switches between words, which stand upright with their spaces, and maths. */
export function toggleWords(f: MathfieldElement) {
  f.executeCommand(['switchMode', f.mode === 'text' ? 'math' : 'text'])
  f.focus()
}

/** `roomForLine` is left out where a formula can only have one line. */
export function addMathKeys(f: MathfieldElement, roomForLine?: () => boolean) {
  f.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || f.mode === 'latex') return
    if (e.key === ' ' && f.mode === 'math') f.mathModeSpace = spaceFits(f) ? '\\;' : ''
    const mine =
      e.key === '"' ? () => toggleWords(f)
      : e.key === 'Enter' && e.shiftKey && roomForLine ? () => { if (roomForLine()) { newLine(f); f.dispatchEvent(new Event('input')) } }
      : (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !f.getElementInfo(f.position)?.depth && changeLine(f, e.key === 'ArrowUp' ? -1 : 1) ? () => {}
      : null
    if (!mine) return
    e.preventDefault()
    e.stopPropagation()
    mine()
  }, { capture: true })
}
