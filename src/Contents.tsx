import { useState } from 'react'
import { byOrder, moved, useApp } from './app-context'
import type { Heading } from './Notebook'
import { newId, putItems, type Notebook, type Section } from './storage'
import { DOTS, Icon, Menu } from './ui'

/** The index card beside the page: every lecture in this notebook. */
export function Contents({ book, open, outline, narrow }: { book: Notebook; open?: string; outline: Heading[]; narrow: () => void }) {
  const app = useApp()
  const [naming, setNaming] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ s: Section; at: DOMRect } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const list = app.lib.sections.filter((s) => s.notebook === book.id && !s.deleted).sort(byOrder)
  const at = (id: string) => list.findIndex((s) => s.id === id)
  const move = (from: number, to: number) => from !== to && to >= 0 && to < list.length && app.put({ sections: moved(list, from, to) })

  async function add() {
    const now = Date.now()
    const s: Section = { id: newId(), notebook: book.id, title: `Lecture ${list.length + 1}`, order: list.length, created: now }
    await putItems({ contents: [{ ...app.settings.style, id: s.id, text: null, notes: [], updated: now }] })
    app.put({ sections: [s] })
    app.go(book.id, s.id)
    setNaming(s.id)
  }
  async function remove(s: Section) {
    if (!(await app.ask({ title: `Delete "${s.title}"?`, body: 'All its pages and sticky notes go to the bin. You can bring them back from there.', yes: 'Delete lecture', danger: true }))) return
    const i = at(s.id)
    app.put({ sections: [{ ...s, deleted: Date.now() }] })
    if (s.id === open) app.go(book.id, (list[i + 1] ?? list[i - 1])?.id)
    app.say(`"${s.title}" is in the bin`, { label: 'Undo', run: () => { app.put({ sections: [s] }); app.go(book.id, s.id) } })
  }
  function rename(s: Section, title: string) {
    setNaming(null)
    if (title.trim() && title.trim() !== s.title) app.put({ sections: [{ ...s, title: title.trim() }] })
  }

  return (
    <aside className="contents" aria-label="Contents">
      <h2>{book.name}</h2>
      <ol>
        {list.map((s, i) => (
          <li
            key={s.id} draggable={naming !== s.id}
            className={`${s.id === open ? 'open' : ''}${over === s.id && drag !== s.id ? ' over' : ''}`}
            onDragStart={(e) => { setDrag(s.id); e.dataTransfer.effectAllowed = 'move' }}
            onDragEnd={() => { setDrag(null); setOver(null) }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s.id) } }}
            onDrop={(e) => { e.preventDefault(); if (drag) move(at(drag), i) }}
          >
            {naming === s.id ? (
              <input
                autoFocus defaultValue={s.title} maxLength={80} aria-label="Lecture name" onFocus={(e) => e.target.select()}
                onBlur={(e) => rename(s, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') { e.currentTarget.value = s.title; e.currentTarget.blur() }
                }}
              />
            ) : (
              <button className="title" aria-current={s.id === open ? 'page' : undefined} onDoubleClick={() => setNaming(s.id)} onClick={() => { if (s.id !== open) app.go(book.id, s.id); narrow() }}>{s.title}</button>
            )}
            <button className="more" aria-label={`Options for ${s.title}`} onClick={(e) => setMenu({ s, at: e.currentTarget.getBoundingClientRect() })}><Icon d={DOTS} /></button>
            {s.id === open && outline.length > 0 && (
              <div className="outline" role="group" aria-label="Headings in this lecture">
                {outline.map((h) => (
                  <button key={h.block} className={`level-${h.level}`} title={h.text} onClick={() => { app.jumpTo(book.id, { section: s.id, block: h.block }); narrow() }}>{h.text}</button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
      <button className="add" onClick={() => void add()}><Icon d="M8 3v10M3 8h10" /> New lecture</button>
      {menu && (
        <Menu at={menu.at} onClose={() => setMenu(null)} items={[
          { label: 'Rename', run: () => setNaming(menu.s.id) },
          { label: 'Move up', disabled: at(menu.s.id) === 0, run: () => move(at(menu.s.id), at(menu.s.id) - 1) },
          { label: 'Move down', disabled: at(menu.s.id) === list.length - 1, run: () => move(at(menu.s.id), at(menu.s.id) + 1) },
          { label: 'Delete', danger: true, run: () => void remove(menu.s) },
        ]} />
      )}
    </aside>
  )
}
