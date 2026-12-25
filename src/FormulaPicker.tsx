import { useEffect, useState } from 'react'
import { loadMath } from './blocks'
import { allFormulas } from './formulas'
import { Modal } from './ui'

/** Choose a formula from this notebook to mention in the text. */
export function FormulaPicker({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [draw, setDraw] = useState<((latex: string) => string) | null>(null)
  useEffect(() => void loadMath().then((m) => setDraw(() => (latex: string) => m.convertLatexToMarkup(latex))), [])
  const list = allFormulas().sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
  return (
    <Modal title="Mention a formula" onClose={onClose}>
      {!list.length && <p>This notebook has no formulas yet. Add one with Insert, or press Alt+M.</p>}
      <div className="formula-list">
        {list.map((f, i) => (
          <button key={f.id} data-start={i ? undefined : true} onClick={() => onPick(f.id)}>
            <b>{f.label}</b>
            <span dangerouslySetInnerHTML={{ __html: draw && f.latex ? draw(f.latex) : '' }} />
          </button>
        ))}
      </div>
      {!!list.length && <p className="hint">You can also type its name, such as {list[0].label}, and then a space.</p>}
    </Modal>
  )
}
