import { Fragment, useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import type { NoteHit } from './find'
import { moveSpans, toggleSpan, within } from './points'
import { PAGE_H, PAGE_W, STRIDE } from './paper'
import { peel, pullFor, SIDES, type Point, type Side } from './peel'
import type { Note } from './storage'
import { DOTS, Icon, Menu, type MenuItem } from './ui'

type Props = {
  note: Note
  autoFocus: boolean
  onChange: (id: string, patch: Partial<Note>) => void
  onRaise: (id: string) => void
  onDelete: (id: string) => void
  onDuplicate: (id: string) => void
  onBack: (id: string) => void
  onAttach: (id: string, attach: boolean) => void
  /** Whether another note overlaps this one, so there is a front and a back */
  overlaps: (id: string) => boolean
  /** After it was moved by hand */
  onMoved: (id: string) => void
  flash: boolean
  /** What find and replace found on it */
  hits?: NoteHit[]
  /** After a part of it was added to the revision sheet or taken off */
  onPoint: (done: 'added' | 'removed') => void
}
export const COLOR_COUNT = 4
const NEXT_FIX = { none: 'tape', tape: 'pin', pin: 'none' } as const
const FIX_LABEL = { none: 'Add tape', tape: 'Swap tape for a pin', pin: 'Remove the pin' }
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)

export function StickyNote({ note, autoFocus, onChange, onRaise, onDelete, onDuplicate, onBack, onAttach, overlaps, onMoved, flash, hits, onPoint }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState(autoFocus)
  const [lifted, setLifted] = useState(false)
  const [menu, setMenu] = useState<DOMRect | null>(null)
  const [turning, setTurning] = useState(false)

  useEffect(() => {
    if (editing) area.current?.focus({ preventScroll: true })
  }, [editing])

  // Lifting the paper to read underneath. This is temporary, so it is never saved.
  const [lift, setLift] = useState<(Point & { side: Side }) | null>(null)
  const [propped, setPropped] = useState(false)
  const liftNow = useRef(lift)
  const lastSide = useRef<Side>('bottom')
  const anim = useRef(0)
  const hintTimer = useRef(0)
  const holding = useRef(false)
  const showLift = (side: Side, p: Point | null) => {
    liftNow.current = p && { side, x: p.x, y: p.y }
    setLift(liftNow.current)
  }
  useEffect(() => () => {
    cancelAnimationFrame(anim.current)
    clearTimeout(hintTimer.current)
  }, [])

  function glide(side: Side, to: Point | null, time: number) {
    cancelAnimationFrame(anim.current)
    const now = liftNow.current
    const from = now?.side === side ? now : { x: 0, y: 0 }
    const end = to ?? { x: 0, y: 0 }
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : time
    const t0 = performance.now()
    const step = (at: number) => {
      const t = clamp((at - t0) / ms, 0, 1)
      const e = (1 - Math.cos(Math.PI * t)) / 2 // starts and stops softly, like a hand moving
      showLift(side, t === 1 ? to : { x: from.x + (end.x - from.x) * e, y: from.y + (end.y - from.y) * e })
      if (t < 1) anim.current = requestAnimationFrame(step)
    }
    anim.current = requestAnimationFrame(step)
  }
  function prop(open: boolean, side = lastSide.current) {
    clearTimeout(hintTimer.current)
    lastSide.current = side
    setPropped(open)
    if (open) area.current?.blur()
    glide(side, open ? pullFor(side, note.w, note.h, false) : null, open ? 900 : 750)
  }
  /** A small curl shows where the paper can be lifted, but only if the mouse rests there. */
  function hint(side: Side, wait = 160) {
    clearTimeout(hintTimer.current)
    if (holding.current) return
    hintTimer.current = window.setTimeout(() => {
      if (liftNow.current && liftNow.current.side !== side) hint(side, 60)
      else glide(side, pullFor(side, note.w, note.h, true), 380)
    }, wait)
  }
  function unhint() {
    clearTimeout(hintTimer.current)
    if (!holding.current && liftNow.current) glide(liftNow.current.side, null, 320)
  }
  function startPeel(e: PointerEvent<HTMLDivElement>, side: Side) {
    if (e.button !== 0) return
    e.preventDefault()
    area.current?.blur()
    clearTimeout(hintTimer.current)
    cancelAnimationFrame(anim.current)
    holding.current = true
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    // Mouse movement as seen from the tilted note
    const a = (-note.tilt * Math.PI) / 180
    const start = liftNow.current?.side === side ? liftNow.current : { x: 0, y: 0 }
    const target = { x: start.x, y: start.y }
    const paper = { ...target }
    let moved = false
    let last = performance.now()
    // The paper trails the hand slightly, which gives it some weight.
    const follow = (now: number) => {
      const k = 1 - Math.exp(-(now - last) / 110)
      last = now
      paper.x += (target.x - paper.x) * k
      paper.y += (target.y - paper.y) * k
      showLift(side, paper)
      anim.current = requestAnimationFrame(follow)
    }
    const move = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - e.clientX
      const dy = ev.clientY - e.clientY
      if (!moved && Math.hypot(dx, dy) < 4) return
      if (!moved) {
        moved = true
        last = performance.now()
        anim.current = requestAnimationFrame(follow)
      }
      target.x = start.x + dx * Math.cos(a) - dy * Math.sin(a)
      target.y = start.y + dx * Math.sin(a) + dy * Math.cos(a)
    }
    const end = (ev: Event) => {
      holding.current = false
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      prop(!moved && ev.type === 'pointerup', side)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }
  const bent = lift && peel(note.w, note.h, lift.side, lift)
  const clip = bent ? { clipPath: `polygon(${bent.flat.map((p) => `${p.x}px ${p.y}px`).join(',')})` } : undefined

  function startDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    const el = root.current!
    const layer = el.parentElement!
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    onRaise(note.id)

    // Work relative to the paper, so scrolling during a drag is fine.
    const box = layer.getBoundingClientRect()
    const startTop = note.page * STRIDE + note.y
    const grabX = e.clientX - box.left - note.x
    const grabY = e.clientY - box.top - startTop
    let x = note.x
    let top = startTop
    let px = e.clientX
    let py = e.clientY
    let moved = false
    let frame = 0

    const place = () => {
      const b = layer.getBoundingClientRect()
      x = clamp(px - b.left - grabX, 0, PAGE_W - note.w)
      top = clamp(py - b.top - grabY, 0, b.height - note.h)
      el.style.left = `${x}px`
      el.style.top = `${top}px`
    }
    const autoScroll = () => {
      const edge = 70
      const speed = py < edge ? py - edge : py > innerHeight - edge ? py - innerHeight + edge : 0
      if (speed) {
        scrollBy(0, speed / 4)
        place()
      }
      frame = requestAnimationFrame(autoScroll)
    }
    const move = (ev: globalThis.PointerEvent) => {
      px = ev.clientX
      py = ev.clientY
      if (!moved && Math.hypot(px - e.clientX, py - e.clientY) < 4) return
      if (!moved) {
        moved = true
        setLifted(true)
        frame = requestAnimationFrame(autoScroll)
      }
      place()
    }
    const end = (ev: Event) => {
      cancelAnimationFrame(frame)
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      setLifted(false)
      if (!moved) {
        if (ev.type === 'pointerup') setEditing(true)
        return
      }
      // Stick to whichever page holds the middle of the note, fully on the paper.
      const page = Math.floor((top + note.h / 2) / STRIDE)
      const y = clamp(top - page * STRIDE, 0, PAGE_H - note.h)
      el.style.top = `${page * STRIDE + y}px`
      onChange(note.id, { page, x, y })
      onMoved(note.id)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  /** Follows the mouse until the button is released. */
  function track(e: PointerEvent<HTMLElement>, move: (ev: globalThis.PointerEvent) => void, done?: () => void) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    onRaise(note.id)
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      done?.()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }
  function startResize(e: PointerEvent<HTMLDivElement>) {
    const a = (note.tilt * Math.PI) / 180
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    track(e, (ev) => {
      const dx = ev.clientX - e.clientX
      const dy = ev.clientY - e.clientY
      const w = clamp(note.w + dx * cos + dy * sin, 110, 520)
      const h = clamp(note.h - dx * sin + dy * cos, 90, 640)
      // Notes turn around their middle, so shift it to keep the top-left corner where it was.
      const gw = (w - note.w) / 2
      const gh = (h - note.h) / 2
      const x = note.x + gw * cos - gh * sin - gw
      const y = note.y + gw * sin + gh * cos - gh
      onChange(note.id, { w, h, x: clamp(x, 0, PAGE_W - w), y: clamp(y, 0, PAGE_H - h) })
    }, () => onMoved(note.id))
  }
  function startRotate(e: PointerEvent<HTMLDivElement>) {
    const b = root.current!.getBoundingClientRect()
    const angle = (ev: { clientX: number; clientY: number }) => (Math.atan2(ev.clientY - b.top - b.height / 2, ev.clientX - b.left - b.width / 2) * 180) / Math.PI
    const from = angle(e)
    if (e.button === 0) setTurning(true)
    track(e, (ev) => {
      let tilt = note.tilt + angle(ev) - from
      tilt = ((((tilt + 180) % 360) + 360) % 360) - 180
      tilt = Math.abs(tilt) < 1.5 ? 0 : Math.round(tilt * 10) / 10
      onChange(note.id, { tilt, tiltBefore: tilt || note.tilt || note.tiltBefore })
    }, () => setTurning(false))
  }
  function toggleTilt() {
    if (note.tilt) onChange(note.id, { tilt: 0, tiltBefore: note.tilt })
    else onChange(note.id, { tilt: note.tiltBefore || (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 1.5) })
  }

  // ---- The revision sheet: the selected words, or the whole note ----
  const [words, setWords] = useState<{ at: DOMRect; from: number; to: number } | null>(null)
  const point = (from: number, to: number) => {
    if (!note.text.slice(from, to).trim()) return
    onPoint(within(note.points, from, to) ? 'removed' : 'added')
    onChange(note.id, { points: toggleSpan(note.points, from, to) })
  }
  const whole = within(note.points, 0, note.text.length)
  function pointByKey() {
    const { selectionStart: from, selectionEnd: to } = area.current!
    from < to ? point(from, to) : point(0, note.text.length)
  }
  /** The browser's own menu stays for everything else, because it corrects spelling. */
  function onRightClick(e: MouseEvent<HTMLTextAreaElement>) {
    if (e.shiftKey) return
    let { selectionStart: from, selectionEnd: to } = e.currentTarget
    const under = from === to && note.points?.find(([a, b]) => a <= from && b >= from)
    if (under) [from, to] = under
    if (from === to) return
    e.preventDefault()
    setWords({ at: new DOMRect(e.clientX, e.clientY, 0, 0), from, to })
  }
  const clipWords = (what: 'cut' | 'copy') => () => document.execCommand(what)
  const wordItems = (from: number, to: number): MenuItem[] => [
    { label: within(note.points, from, to) ? 'Take off revision sheet' : 'Add to revision sheet', keys: 'Alt+Shift+G', run: () => point(from, to) },
    { label: 'Cut', keys: 'Ctrl+X', gap: true, run: clipWords('cut') },
    { label: 'Copy', keys: 'Ctrl+C', run: clipWords('copy') },
  ]

  // One list for the menu and the shortcuts, so they can't disagree. `code` is the key pressed with Alt.
  const actions: (MenuItem & { code: string; run: () => void; layer?: boolean })[] = [
    { code: 'KeyA', keys: 'Alt+A', label: 'Attach to text', on: !!note.anchor, run: () => onAttach(note.id, !note.anchor) },
    { code: 'KeyT', keys: 'Alt+T', label: FIX_LABEL[note.fix ?? 'none'], run: () => onChange(note.id, { fix: NEXT_FIX[note.fix ?? 'none'] }) },
    { code: 'KeyS', keys: 'Alt+S', label: note.tilt ? 'Straighten' : 'Tilt again', run: toggleTilt },
    { code: 'KeyC', keys: 'Alt+C', label: 'Change color', run: () => onChange(note.id, { color: (note.color + 1) % COLOR_COUNT }) },
    { code: 'KeyL', keys: 'Alt+L', label: propped ? 'Lay flat' : 'Lift to read underneath', run: () => prop(!propped) },
    { code: 'KeyU', keys: 'Alt+U', label: 'Duplicate', run: () => onDuplicate(note.id) },
    { code: 'Point', keys: 'Alt+Shift+G', label: whole ? 'Take off revision sheet' : 'Add to revision sheet', disabled: !note.text.trim(), run: () => point(0, note.text.length) },
    { code: 'ArrowUp', keys: 'Alt+↑', label: 'Put on top of the other note', layer: true, run: () => onRaise(note.id) },
    { code: 'ArrowDown', keys: 'Alt+↓', label: 'Slide under the other note', layer: true, run: () => onBack(note.id) },
    { code: 'Delete', keys: 'Alt+Del', label: 'Delete note', danger: true, run: () => onDelete(note.id) },
  ]
  const byKey = useRef(pointByKey)
  byKey.current = pointByKey
  const now = useRef(actions)
  now.current = actions
  useEffect(() => {
    const el = root.current!
    const onKey = (e: Event) => {
      setMenu(null)
      const { detail } = e as CustomEvent<string>
      if (detail === 'Point') byKey.current()
      else now.current.find((a) => a.code === detail)?.run()
    }
    el.addEventListener('note-key', onKey)
    return () => el.removeEventListener('note-key', onKey)
  }, [])

  return (
    <div
      ref={root}
      className={`note color-${note.color}${lifted ? ' lifted' : ''}${editing ? ' editing' : ''}${bent ? ' peeled' : ''}${flash ? ' flash' : ''}${hits?.some((h) => h.now) ? ' found-now' : ''}${turning ? ' turning' : ''}`}
      data-note={note.id}
      style={{ left: note.x, top: note.page * STRIDE + note.y, width: note.w, height: note.h, zIndex: note.z, rotate: `${note.tilt}deg` }}
    >
      <div className="note-shadow" />
      <div className="note-body">
        <div className="note-sheet" style={clip}>
          <div className="note-paper" />
          {!!note.points?.length && <Behind text={note.text} parts={note.points.map(([start, end]) => ({ start, end, look: 'point' }))} area={area} />}
          {hits && <Behind text={note.text} parts={hits.map((h) => ({ ...h, look: h.now ? 'hit now' : 'hit' }))} area={area} />}
          <textarea
            ref={area}
            value={note.text}
            aria-label="Sticky note text"
            placeholder={editing ? 'Write here' : ''}
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
            onContextMenu={onRightClick}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.currentTarget.blur()
              if (!e.currentTarget.value.trim()) onDelete(note.id) // an empty note wasn't wanted
            }}
            onChange={(e) => onChange(note.id, { text: e.target.value, points: moveSpans(note.points, note.text, e.target.value, e.target.selectionEnd) })}
          />
        </div>
      </div>
      {/* While reading, the whole note is a handle. While writing, only the top strip is. */}
      <div className="note-grab" style={clip} onPointerDown={startDrag} />
      {note.anchor && <svg className={`note-clip${bent && lift.side === 'left' ? ' loose' : ''}`} viewBox="0 0 14 34" aria-hidden><path d="M4 11v14a3 3 0 0 0 6 0V7a4.2 4.2 0 0 0-8.4 0v19a5.4 5.4 0 0 0 10.8 0V11" /></svg>}
      {/* It comes loose when the paper is turned from the side */}
      {note.fix && note.fix !== 'none' && <div className={`note-fix ${note.fix}${bent && lift.side !== 'bottom' ? ' loose' : ''}`} />}
      {/* Clipped with the paper, so the controls lift away with it */}
      <div className="note-controls" style={clip}>
        <div className="note-tools">
          <button title={propped ? 'Lay the note flat (Alt+L)' : 'Lift the note to read underneath (Alt+L)'} aria-label="Lift note" aria-pressed={propped} onClick={() => prop(!propped)}><Icon d="M2.5 13h11M4 9.5 8 5l4 4.5M8 5v5" /></button>
          <button title="Change color (Alt+C)" aria-label="Change color" onClick={() => onChange(note.id, { color: (note.color + 1) % COLOR_COUNT })}><Icon d="M8 2.5S3.8 7 3.8 9.8a4.2 4.2 0 0 0 8.4 0C12.2 7 8 2.5 8 2.5ZM6 10a2 2 0 0 0 2 2" /></button>
          <button title="More options and shortcuts" aria-label="More note options" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget.getBoundingClientRect())}><Icon d={DOTS} /></button>
          <button title="Delete note (Alt+Del)" aria-label="Delete note" onClick={() => onDelete(note.id)}><Icon d="M4 4l8 8M12 4l-8 8" /></button>
        </div>
        <div className="note-resize" title="Resize" onPointerDown={startResize} />
        <div className="note-rotate" title="Drag to rotate" onPointerDown={startRotate} />
      </div>
      {!propped && SIDES.map((side) => (
        <div
          key={side}
          className={`note-edge ${side}`}
          title="Drag to look underneath. Click to keep it lifted."
          onPointerDown={(e) => startPeel(e, side)}
          onPointerEnter={() => hint(side)}
          onPointerLeave={unhint}
        />
      ))}
      {bent && (
        <svg className="note-flap" width={note.w} height={note.h} aria-hidden>
          <defs>
            <linearGradient id={`flap-${note.id}`} gradientUnits="userSpaceOnUse" x1={bent.from.x} y1={bent.from.y} x2={bent.to.x} y2={bent.to.y}>
              <stop offset="0" className="flap-bend" />
              <stop offset=".16" className="flap-light" />
              <stop offset=".5" className="flap-mid" />
              <stop offset="1" className="flap-tip" />
            </linearGradient>
          </defs>
          <polygon
            points={bent.flap.map((p) => `${p.x},${p.y}`).join(' ')}
            fill={`url(#flap-${note.id})`}
            className={propped ? 'propped' : ''}
            onClick={() => prop(false)}
          />
        </svg>
      )}
      {words && <Menu at={words.at} items={wordItems(words.from, words.to)} onClose={() => { setWords(null); area.current?.focus(); area.current?.setSelectionRange(words.from, words.to) }} />}
      {menu && (
        <Menu at={menu} onClose={() => setMenu(null)} items={actions.filter((a) => !a.layer || overlaps(note.id))} />
      )}
    </div>
  )
}

/** Marks behind the note's own text, which can't hold any itself. They follow it when it scrolls. */
function Behind({ text, parts, area }: { text: string; parts: { start: number; end: number; look: string }[]; area: RefObject<HTMLTextAreaElement | null> }) {
  const back = useRef<HTMLDivElement>(null)
  // Not a layout effect: on the first drawing, the note's own text field isn't there yet at that point.
  useEffect(() => {
    const page = back.current!
    const field = area.current!
    page.style.width = `${field.clientWidth}px` // so the lines break in the same places
    const now = page.querySelector<HTMLElement>('.now')
    if (now && (now.offsetTop < field.scrollTop || now.offsetTop + 23 > field.scrollTop + field.clientHeight)) field.scrollTop = now.offsetTop - field.clientHeight / 2
    const follow = () => void (page.scrollTop = field.scrollTop)
    follow()
    field.addEventListener('scroll', follow)
    return () => field.removeEventListener('scroll', follow)
  })
  return (
    <div className="note-words behind" ref={back} aria-hidden>
      {parts.map((h, i) => <Fragment key={i}>{text.slice(parts[i - 1]?.end ?? 0, h.start)}<span className={h.look}>{text.slice(h.start, h.end)}</span></Fragment>)}
      {text.slice(parts.at(-1)!.end)}{'\n'}
    </div>
  )
}

/** Keys that act on a sticky note when pressed with Alt */
export const NOTE_KEYS = ['KeyA', 'KeyT', 'KeyS', 'KeyC', 'KeyL', 'KeyU', 'ArrowUp', 'ArrowDown', 'Delete']
