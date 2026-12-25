/** Pen drawings. Like sticky notes they are stored as a page number plus a spot on that page. */
export const KINDS = { pen: 'Pen', line: 'Line', arrow: 'Arrow', box: 'Box', oval: 'Oval' } as const
export type InkKind = keyof typeof KINDS
export type Stroke = {
  id: string
  kind: InkKind
  color: number
  w: number
  page: number
  x: number // top-left corner of the drawing, from that page's corner
  y: number
  pts: number[] // x1, y1, x2, y2... from that corner. Shapes have two points: where the mouse went down and up.
  anchor?: { pos: number; dy: number } // the place in the text it moves with, and how far below that line it starts
}
export const INKS = [['Brown', '#3b2a20'], ['Red', '#a83c2c'], ['Blue', '#2c5583'], ['Green', '#476b38']] as const
export const WIDTHS = [['Thin', 1.8], ['Medium', 3], ['Thick', 6]] as const

const r1 = (v: number) => Math.round(v * 10) / 10

/** What to draw, as SVG path data. */
export function inkPath(kind: InkKind, p: number[]): string {
  const [ax, ay, bx = ax, by = ay] = p
  if (kind === 'box') return `M${ax} ${ay}H${bx}V${by}H${ax}Z`
  if (kind === 'oval') {
    const [rx, ry] = [Math.abs(bx - ax) / 2, Math.abs(by - ay) / 2]
    return `M${Math.min(ax, bx)} ${(ay + by) / 2}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`
  }
  if (kind === 'line') return `M${ax} ${ay}L${bx} ${by}`
  if (kind === 'arrow') {
    const a = Math.atan2(by - ay, bx - ax)
    const size = Math.min(16, 6 + Math.hypot(bx - ax, by - ay) / 6)
    const tip = (turn: number) => `${r1(bx - size * Math.cos(a + turn))} ${r1(by - size * Math.sin(a + turn))}`
    return `M${ax} ${ay}L${bx} ${by}M${tip(0.5)}L${bx} ${by}L${tip(-0.5)}`
  }
  if (p.length <= 2) return `M${ax} ${ay}h.01` // a dot
  // Curves through the middle of each step, so no corners show.
  let d = `M${ax} ${ay}`
  for (let i = 2; i < p.length - 2; i += 2) d += `Q${p[i]} ${p[i + 1]} ${r1((p[i] + p[i + 2]) / 2)} ${r1((p[i + 1] + p[i + 3]) / 2)}`
  return `${d}L${p.at(-2)} ${p.at(-1)}`
}

/** Drops the points that a line can do without. */
export function simplify(p: number[], slack = 0.6): number[] {
  if (p.length <= 4) return p
  const keep = new Set([0, p.length / 2 - 1])
  const todo: [number, number][] = [[0, p.length / 2 - 1]]
  while (todo.length) {
    const [a, b] = todo.pop()!
    let far = slack
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const d = distance(p[i * 2], p[i * 2 + 1], p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1])
      if (d > far) [far, at] = [d, i]
    }
    if (at > 0) {
      keep.add(at)
      todo.push([a, at], [at, b])
    }
  }
  return [...keep].sort((a, b) => a - b).flatMap((i) => [p[i * 2], p[i * 2 + 1]])
}

/** From a point to a piece of a line. */
function distance(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const [dx, dy] = [bx - ax, by - ay]
  const t = dx || dy ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

/** Whether the eraser at this spot (from the drawing's own corner) touches its line. */
export function touches(s: Stroke, x: number, y: number, reach = 7) {
  const [ax, ay, bx = ax, by = ay] = s.pts
  let p = s.pts
  if (s.kind === 'box') p = [ax, ay, bx, ay, bx, by, ax, by, ax, ay]
  if (s.kind === 'oval') p = Array.from({ length: 33 }, (_, i) => (i * Math.PI) / 16).flatMap((a) => [(ax + bx) / 2 + (Math.cos(a) * (bx - ax)) / 2, (ay + by) / 2 + (Math.sin(a) * (by - ay)) / 2])
  if (p.length === 2) p = [ax, ay, ax, ay]
  for (let i = 0; i + 3 < p.length; i += 2) if (distance(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach + s.w / 2) return true
  return false
}

/** Its corner and size. */
export function bounds(p: number[]) {
  const xs = p.filter((_, i) => i % 2 === 0)
  const ys = p.filter((_, i) => i % 2)
  const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b))
  const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b))
  return { x: min(xs), y: min(ys), right: max(xs), bottom: max(ys) }
}
/** The same line, counted from its own corner and with short numbers to save. */
export const fromCorner = (p: number[], x: number, y: number) => p.map((v, i) => r1(v - (i % 2 ? y : x)))
