import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export const Icon = ({ d, size = 14 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
    <path d={d} fill="none" stroke="currentColor" strokeWidth={d === DOTS ? 2.6 : 1.5} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
export const DOTS = 'M3.5 8h.01M8 8h.01M12.5 8h.01'

/** Opens with the cursor on the element marked data-start. React's autoFocus runs too early, while the window is still closed. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    d.querySelector<HTMLElement>('[data-start]')?.focus()
    return () => d.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      className={`modal${wide ? ' wide' : ''}`}
      aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal-body">
        <header><h2>{title}</h2><button className="plain" aria-label="Close" onClick={onClose}><Icon d="M4 4l8 8M12 4l-8 8" /></button></header>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}

/** An item either does something or opens a list of its own. */
export type MenuItem = { label: string; keys?: string; danger?: boolean; on?: boolean; disabled?: boolean; gap?: boolean } & (
  | { run: () => void; items?: undefined }
  | { items: MenuItem[]; run?: undefined }
)

/** Keeps a list on the screen. */
const fit = (el: HTMLElement, left: number, top: number) => {
  el.style.left = `${Math.max(8, Math.min(left, innerWidth - el.offsetWidth - 8))}px`
  el.style.top = `${Math.max(8, Math.min(top, innerHeight - el.offsetHeight - 8))}px`
}

type ListProps = { items: MenuItem[]; place: (el: HTMLElement) => void; onClose: () => void; onBack?: () => void; onTurn?: (by: 1 | -1) => void; quiet?: boolean }
/** One list of a menu. `quiet` leaves the focus where it is, for lists opened by pointing. */
function List({ items, place, onClose, onBack, onTurn, quiet }: ListProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [sub, setSub] = useState<{ at: number; quiet: boolean } | null>(null)
  const wait = useRef(0)
  useLayoutEffect(() => {
    place(ref.current!)
    if (!quiet) ref.current!.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true })
    return () => clearTimeout(wait.current)
  }, [])
  const own = () => [...ref.current!.querySelectorAll<HTMLButtonElement>(':scope > div > button:enabled')]
  // A short wait, so the mouse can cross other items on its way to an open list.
  const point = (i: number) => {
    clearTimeout(wait.current)
    wait.current = window.setTimeout(() => setSub((now) => (!items[i].items || items[i].disabled ? null : now?.at === i ? now : { at: i, quiet: true })), 140)
  }
  return (
    <div
      ref={ref} className="menu" role="menu"
      onKeyDown={(e) => {
        const all = own()
        const at = all.findIndex((b) => b === document.activeElement)
        const here = all[at] && items[Number(all[at].dataset.i)]
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (step) all[(at + step + all.length) % all.length]?.focus()
        else if (e.key === 'ArrowRight' && here?.items) setSub({ at: Number(all[at].dataset.i), quiet: false })
        else if (e.key === 'ArrowRight' && onTurn) onTurn(1)
        else if (e.key === 'ArrowLeft' && onBack) onBack()
        else if (e.key === 'ArrowLeft' && onTurn) onTurn(-1)
        else if (e.key === 'Escape') (onBack ?? onClose)()
        else if (e.key === 'Tab') onClose()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {items.map((i, n) => (
        <div key={i.label} className={i.gap ? 'gap' : undefined} onPointerEnter={() => point(n)}>
          <button
            data-i={n} role={i.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={i.on} disabled={i.disabled} className={i.danger ? 'danger' : undefined}
            aria-haspopup={i.items && 'menu'} aria-expanded={i.items && sub?.at === n}
            onClick={() => {
              clearTimeout(wait.current)
              if (i.items) return setSub({ at: n, quiet: false })
              onClose()
              i.run()
            }}
          >
            <span>{i.label}</span>{i.keys && <kbd>{i.keys}</kbd>}{i.on && <Icon d="M3 8.5 6.5 12 13 4.5" />}{i.items && <Icon d="M6 4l4 4-4 4" size={12} />}
          </button>
          {i.items && sub?.at === n && (
            <List
              key={String(sub.quiet)} items={i.items} quiet={sub.quiet} onClose={onClose} onTurn={onTurn}
              onBack={() => { setSub(null); ref.current!.querySelector<HTMLElement>(`:scope > div > [data-i="${n}"]`)?.focus() }}
              place={(el) => {
                const r = el.parentElement!.getBoundingClientRect()
                fit(el, r.right + el.offsetWidth + 14 > innerWidth ? r.left - el.offsetWidth - 7 : r.right + 7, r.top - 5)
              }}
            />
          )}
        </div>
      ))}
    </div>
  )
}

/** `keep` is where a click doesn't close the menu, because it has its own way to. `onTurn` goes to the menu beside this one. */
export function Menu({ at, items, onClose, keep, onTurn }: { at: DOMRect; items: MenuItem[]; onClose: () => void; keep?: RefObject<HTMLElement | null>; onTurn?: (by: 1 | -1) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && !keep?.current?.contains(e.target as Node) && close.current()
    const gone = () => close.current()
    addEventListener('pointerdown', away, true)
    // A menu of the bar stays where it is, because the bar doesn't scroll away.
    if (!keep) addEventListener('scroll', gone, true)
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('scroll', gone, true)
    }
  }, [])
  return createPortal(
    <div ref={box}>
      <List items={items} onClose={onClose} onTurn={onTurn} place={(el) => fit(el, at.left, at.bottom + el.offsetHeight + 8 > innerHeight ? at.top - el.offsetHeight - 4 : at.bottom + 4)} />
    </div>,
    document.body,
  )
}
