import { memo, useEffect, useRef, useState, type PointerEvent } from 'react'
import { INKS, inkPath, KINDS, simplify, WIDTHS, type InkKind, type Stroke } from './ink'
import { PAGE_W, STRIDE } from './paper'
import { Icon } from './ui'

const Line = memo(({ s, shift }: { s: Stroke; shift: number }) => (
  <path data-ink={s.kind} transform={`translate(${s.x} ${s.page * STRIDE + s.y - shift})`} d={inkPath(s.kind, s.pts)} stroke={INKS[s.color % INKS.length][1]} strokeWidth={s.w} />
))
/** All drawings, between the text and the sticky notes. */
export const InkLayer = memo(({ ink, shift = 0 }: { ink: Stroke[]; shift?: number }) => (
  <svg className="ink" width="1" height="1" aria-hidden>{ink.map((s) => <Line key={s.id} s={s} shift={shift} />)}</svg>
))

const TOOL_ICONS: Record<InkKind | 'eraser', string> = {
  pen: 'M3 13l1-3.5L11 2.5l2.5 2.5-7 7L3 13Z', line: 'M3 13 13 3', arrow: 'M3 13 13 3M7.5 3H13v5.5', box: 'M2.5 4h11v8.5h-11Z',
  oval: 'M2 8a6 4.5 0 1 0 12 0a6 4.5 0 1 0-12 0Z', eraser: 'M6 13 2.5 9.5 9 3l4.5 4.5L8 13ZM5.7 6.3l4.5 4.5M8 13h5.5',
}

/** Lies over the whole page while the pen is out, and catches the mouse. */
export function Pen({ onDraw, onRub, onRubbed, onUndo, canUndo, onClose }: {
  onDraw: (s: Pick<Stroke, 'kind' | 'color' | 'w' | 'pts'>) => void // points are counted from the top of the paper
  onRub: (x: number, y: number) => void
  onRubbed: () => void
  onUndo: () => void
  canUndo: boolean
  onClose: () => void
}) {
  const [tool, setTool] = useState<InkKind | 'eraser'>('pen')
  const [color, setColor] = useState(0)
  const [w, setW] = useState<number>(WIDTHS[1][1])
  const pad = useRef<HTMLDivElement>(null)
  const wet = useRef<SVGPathElement>(null)
  const drawing = useRef(false)

  const now = useRef({ onUndo, onClose })
  now.current = { onUndo, onClose }
  useEffect(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open], .menu') || (e.target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]')) return
      if (e.key === 'Escape') now.current.onClose()
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault()
        if (!drawing.current) now.current.onUndo()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || drawing.current) return
    e.preventDefault()
    ;(document.activeElement as HTMLElement | null)?.blur()
    const el = pad.current!
    el.setPointerCapture(e.pointerId)
    drawing.current = true
    const at = (ev: { clientX: number; clientY: number }): [number, number] => {
      const b = el.getBoundingClientRect() // read each time, because the page can scroll meanwhile
      return [Math.min(PAGE_W, Math.max(0, ev.clientX - b.left)), Math.min(b.height, Math.max(0, ev.clientY - b.top))]
    }
    const from = at(e)
    let pts: number[] = [...from]
    let last = from
    if (tool === 'eraser') onRub(...from)
    const show = () => tool !== 'eraser' && wet.current!.setAttribute('d', inkPath(tool, pts))
    show()
    const move = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      const all = ev.getCoalescedEvents?.() ?? []
      for (const step of all.length ? all : [ev]) {
        const [x, y] = at(step)
        if (tool === 'eraser') {
          // Fast movements skip over thin lines, so look in between as well.
          const n = Math.ceil(Math.hypot(x - last[0], y - last[1]) / 6) || 1
          for (let i = 1; i <= n; i++) onRub(last[0] + ((x - last[0]) * i) / n, last[1] + ((y - last[1]) * i) / n)
          last = [x, y]
        } else if (tool === 'pen') {
          // The ink trails the mouse a little, which takes the shake out of it.
          const next: [number, number] = [last[0] + (x - last[0]) * 0.5, last[1] + (y - last[1]) * 0.5]
          if (Math.hypot(next[0] - last[0], next[1] - last[1]) < 0.8) continue
          last = next
          pts.push(...next)
        } else {
          let [dx, dy] = [x - from[0], y - from[1]]
          if (ev.shiftKey && (tool === 'box' || tool === 'oval')) {
            const side = Math.max(Math.abs(dx), Math.abs(dy))
            ;[dx, dy] = [side * (dx < 0 ? -1 : 1), side * (dy < 0 ? -1 : 1)]
          } else if (ev.shiftKey) {
            const a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4
            const long = dx * Math.cos(a) + dy * Math.sin(a)
            ;[dx, dy] = [long * Math.cos(a), long * Math.sin(a)]
          }
          pts = [...from, from[0] + dx, from[1] + dy]
        }
      }
      show()
    }
    const end = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
      drawing.current = false
      if (tool === 'eraser') return onRubbed()
      wet.current?.setAttribute('d', '')
      if (tool === 'pen') {
        if (pts.length > 2) pts.push(...at(ev)) // end where the mouse did
        pts = simplify(pts)
      } else if (pts.length < 4 || Math.hypot(pts[2] - pts[0], pts[3] - pts[1]) < 5) return
      onDraw({ kind: tool, color, w, pts })
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  const B = (label: string, on: boolean, run: () => void, icon: string) => (
    <button key={label} title={label} aria-label={label} aria-pressed={on} onClick={run}><Icon d={icon} /></button>
  )
  return (
    <>
      <div ref={pad} className={`pen-pad ${tool}`} data-testid="pen-pad" onPointerDown={start}>
        <svg className="ink" width="1" height="1" aria-hidden><path ref={wet} stroke={INKS[color][1]} strokeWidth={w} /></svg>
      </div>
      <div className="float-bar" role="toolbar" aria-label="Pen tools">
        {(Object.keys(KINDS) as InkKind[]).map((k) => B(KINDS[k], tool === k, () => setTool(k), TOOL_ICONS[k]))}
        {B('Eraser', tool === 'eraser', () => setTool('eraser'), TOOL_ICONS.eraser)}
        <i />
        {INKS.map(([name, c], i) => <button key={name} title={name} aria-label={name} aria-pressed={color === i} onClick={() => { setColor(i); if (tool === 'eraser') setTool('pen') }}><b style={{ background: c }} /></button>)}
        <i />
        {WIDTHS.map(([name, size]) => <button key={name} title={name} aria-label={name} aria-pressed={w === size} onClick={() => setW(size)}><b className="tip" style={{ width: size + 3, height: size + 3 }} /></button>)}
        <i />
        <button disabled={!canUndo} title="Undo the last drawing (Ctrl+Z)" onClick={onUndo}>Undo</button>
        <button title="Put the pen away (Esc)" onClick={onClose}>Done</button>
      </div>
    </>
  )
}
