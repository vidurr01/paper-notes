import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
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

export type MenuItem = { label: string; keys?: string; run: () => void; danger?: boolean; on?: boolean; disabled?: boolean; gap?: boolean }

export function Menu({ at, items, onClose }: { at: DOMRect; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`
    el.style.top = `${at.bottom + height + 8 > innerHeight ? Math.max(8, at.top - height - 4) : at.bottom + 4}px`
    el.querySelector('button')?.focus({ preventScroll: true })
  }, [at])
  useEffect(() => {
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && onClose()
    addEventListener('pointerdown', away, true)
    addEventListener('scroll', onClose, true)
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('scroll', onClose, true)
    }
  }, [onClose])
  return createPortal(
    <div
      ref={ref} className="menu" role="menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose() }
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus()
      }}
    >
      {items.map((i) => (
        <button key={i.label} role={i.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={i.on} disabled={i.disabled} className={`${i.danger ? 'danger' : ''}${i.gap ? ' gap' : ''}`} onClick={() => { onClose(); i.run() }}>
          <span>{i.label}</span>{i.keys && <kbd>{i.keys}</kbd>}{i.on && <Icon d="M3 8.5 6.5 12 13 4.5" />}
        </button>
      ))}
    </div>,
    document.body,
  )
}
