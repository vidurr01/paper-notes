import type { JSONContent } from '@tiptap/core'
import type { Note } from '../src/storage'

const t = (text: string, mark?: string): JSONContent => ({ type: 'text', text, ...(mark && { marks: [{ type: mark }] }) })
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const h = (level: number, text: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [t(text)] })
const li = (text: string): JSONContent => ({ type: 'listItem', content: [p(t(text))] })

const BODY =
  'A capacitor stores energy in the electric field between two conductors. When the voltage across it changes, charge flows onto one plate and off the other, and the current is largest at the moment the voltage changes fastest. Over a long time the capacitor behaves like an open circuit, because no more charge needs to move.'

export const welcome: JSONContent = {
  type: 'doc',
  content: [
    h(1, 'Lecture 1: Try the paper'),
    p(t('Type anywhere. When a page fills up, the text '), t('continues on the next page', 'bold'), t(' by itself.')),
    p(t('Drag the sticky note, click it to write on it, or press Alt+N for a new one.')),
  ],
}

/** Roughly one page per lecture chunk, with every kind of block mixed in. */
export function longText(chunks: number): JSONContent[] {
  return Array.from({ length: chunks }, (_, i) => [
    h(1, `Topic ${i + 1}: Circuits that change with time`),
    p(t(BODY)),
    h(2, 'What to remember'),
    p(t('The '), t('time constant', 'bold'), t(' sets how quickly things settle. '), t('After five time constants', 'highlight'), t(' the change is '), t('almost', 'italic'), t(' complete. '), t(BODY)),
    { type: 'bulletList', content: [li('Voltage across a capacitor cannot jump.'), li('Current through an inductor cannot jump, and this is the matching rule for magnetic fields, which you can derive the same way.'), li('Resistors respond instantly.')] },
    p(t(BODY)),
    h(3, 'Steps'),
    { type: 'orderedList', content: [li('Find the starting value.'), li('Find the final value.'), li('Find the time constant.')] },
    { type: 'taskList', content: [
      { type: 'taskItem', attrs: { checked: true }, content: [p(t('Read chapter ' + (i + 1)))] },
      { type: 'taskItem', attrs: { checked: false }, content: [p(t('Solve the practice problems and compare the answers with the worked solutions from class'))] },
    ] },
    p(t(BODY + ' ' + BODY)),
    { type: 'paragraph' },
  ]).flat() as JSONContent[]
}

const task = (checked: boolean, text: string): JSONContent => ({ type: 'taskItem', attrs: { checked }, content: [p(t(text))] })

/** The finished page used to compare looks (open the app with ?sample). */
export const samplePage: JSONContent = {
  type: 'doc',
  content: [
    h(1, 'Lecture 4: Capacitors'),
    p(t('A capacitor stores energy in the '), t('electric field', 'bold'), t(' between two plates. Push charge onto one plate and the same amount leaves the other.')),
    { type: 'paragraph' },
    h(2, 'What the current does'),
    p(t('Current flows only while the voltage is '), t('changing', 'italic'), t('. '), t('A steady voltage means no current', 'highlight'), t(', so after a long time a capacitor behaves like a gap in the wire.')),
    { type: 'bulletList', content: [li('Voltage across it can never jump.'), li('Current through it can.'), li('Bigger plates, or plates closer together, hold more charge.')] },
    { type: 'paragraph' },
    h(2, 'Charging through a resistor'),
    p(t('The voltage rises quickly at first and then slows down, because less and less voltage is left across the resistor to push charge.')),
    { type: 'orderedList', content: [li('Find the voltage at the start.'), li('Find where it settles.'), li('Multiply R by C to get the time constant.')] },
    p(t('After one time constant it is about '), t('63% of the way there', 'highlight'), t('. After five it is as good as finished.')),
    { type: 'paragraph' },
    h(3, 'Before Friday'),
    { type: 'taskList', content: [task(true, 'Copy the graph from slide 12'), task(false, 'Problem set 3, questions 1 to 5'), task(false, 'Ask why the energy is only half of QV')] },
    { type: 'paragraph' },
    h(2, 'Discharging'),
    p(t('Take the battery away and the same curve runs backwards. The stored energy leaves as heat in the resistor, and the time constant is the same as before.')),
  ],
}

const note = (n: Partial<Note> & { x: number; y: number; text: string }): Note =>
  ({ id: crypto.randomUUID(), page: 0, w: 176, h: 158, tilt: 0, color: 0, z: 1, fix: 'none', ...n })
export const sampleNotes = (): Note[] => [
  note({ x: 590, y: 258, tilt: 2.4, color: 0, text: 'He said this WILL be on the midterm!' }),
  note({ x: 566, y: 574, tilt: -2.8, color: 1, z: 2, fix: 'tape', w: 190, text: 'R = 1k, C = 1uF\ngives 1 ms\n\nCheck the units.' }),
  note({ x: 582, y: 800, tilt: 1.6, color: 2, z: 3, fix: 'pin', w: 168, h: 150, text: 'Lab on Thursday. Bring the breadboard.' }),
]

/** A backup file for the tests to start from. */
export function library(long: boolean, sample = false) {
  const text: JSONContent = sample ? samplePage : { type: 'doc', content: [...welcome.content!, ...(long ? longText(25) : [])] }
  const notes = sample ? sampleNotes() : [note({ x: 500, y: 330, w: 190, h: 170, tilt: -2.2, text: 'Drag me anywhere, even over the text.' })]
  const style = { font: 'patrick', size: 'medium', paper: 'lined', updated: 1 }
  const section = (id: string, title: string, order: number, notebook = 'n1') => ({ id, notebook, title, order, created: 1 })
  return {
    app: 'paper-notes', stamp: 'fixture', schema: 1, savedAt: 1, look: 'oak',
    notebooks: [{ id: 'n1', name: 'Circuits', cover: 0, order: 0, created: 1 }, { id: 'n2', name: 'Signals and Systems', cover: 1, order: 1, created: 1 }],
    sections: [section('s1', 'Capacitors', 0), section('s2', 'Inductors', 1), section('s3', 'Fourier series', 0, 'n2')],
    contents: [
      { ...style, id: 's1', text, notes },
      { ...style, id: 's2', text: { type: 'doc', content: [p(t('An inductor resists changes in current.'))] }, notes: [] },
      { ...style, id: 's3', text: { type: 'doc', content: [p(t('Any périodic signal is a sum of sines.'))] }, notes: [note({ x: 400, y: 300, text: 'Ask about the Gibbs phenomenon' })] },
    ],
  }
}
