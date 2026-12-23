import type { JSONContent } from '@tiptap/core'
import type { Node as DocNode } from '@tiptap/pm/model'

/**
 * Formula numbers: form<lecture>.<number>. They are never saved, only worked out from the order on
 * the page, so they are always right. References store the formula's id.
 */
export type Formula = { id: string; latex: string; section: string; label: string }

/** Formulas in the notebook's other lectures. */
let others = new Map<string, Formula>()
let here: Formula[] = []
export const allFormulas = () => [...others.values(), ...here]
export const findFormula = (id: string) => here.find((f) => f.id === id) ?? others.get(id)
export const formulaLabel = (id: string) => findFormula(id)?.label ?? 'form?'

export function readOthers(lectures: { id: string; number: number; text: JSONContent | null }[]) {
  others = new Map()
  for (const l of lectures) {
    let n = 0
    const walk = (node: JSONContent) => {
      if (node.type === 'formula') others.set(node.attrs!.id, { id: node.attrs!.id, latex: node.attrs!.latex, section: l.id, label: `form${l.number}.${++n}` })
      node.content?.forEach(walk)
    }
    if (l.text) walk(l.text)
  }
}

/** Counts the formulas in the open lecture again and updates the labels on the page. */
export function renumber(doc: DocNode, page: HTMLElement, section: string, lecture: number) {
  here = []
  doc.descendants((n) => {
    if (n.type.name === 'formula') here.push({ id: n.attrs.id, latex: n.attrs.latex, section, label: `form${lecture}.${here.length + 1}` })
    return !n.isTextblock
  })
  for (const el of page.querySelectorAll<HTMLElement>('[data-label-for]')) {
    const id = el.dataset.labelFor!
    const text = formulaLabel(id)
    if (el.textContent !== text) el.textContent = text
    el.classList.toggle('lost', !findFormula(id))
  }
}
