export type Point = { x: number; y: number }

/** Where the paper is held. Sides turn like a page; the bottom lifts up. */
export const SIDES = ['left', 'right', 'bottom'] as const
export type Side = (typeof SIDES)[number]

const GLUE = 24 // a strip on the far side stays stuck to the page
const LEAN = 0.45 // a lifted flap looks shorter than it is, because it points toward you
const INWARD: Record<Side, Point> = { left: { x: 1, y: 0 }, right: { x: -1, y: 0 }, bottom: { x: 0, y: -1 } }

const origin = (side: Side, w: number, h: number): Point =>
  side === 'bottom' ? { x: w / 2, y: h } : { x: side === 'left' ? 0 : w, y: h / 2 }

/** How far the held spot is pulled when a note is propped open, or just hinting on hover. */
export function pullFor(side: Side, w: number, h: number, hint: boolean): Point {
  const n = INWARD[side]
  const far = hint ? 9 : (side === 'bottom' ? h : w) * 1.3
  return { x: n.x * far, y: n.y * far }
}

/**
 * Bends a w x h note held at `side` and pulled by `pull`.
 * Returns the part still lying flat, the lifted flap, and the line it bends along.
 */
export function peel(w: number, h: number, side: Side, pull: Point) {
  const o = origin(side, w, h)
  const n = INWARD[side]
  const length = pull.x * n.x + pull.y * n.y
  if (length < 1) return null
  // An edge turns squarely at first and can slant more the further it is pulled.
  const most = Math.min(0.3, (length / (n.x ? h : w)) * 0.6)
  const slant = Math.min(Math.max((pull.x * -n.y + pull.y * n.x) / length, -most), most)
  const size = Math.hypot(1, slant)
  const u = { x: (n.x - n.y * slant) / size, y: (n.y + n.x * slant) / size }
  const along = (p: Point) => (p.x - o.x) * u.x + (p.y - o.y) * u.y

  // The bend may reach the glued strip on the far side, but never pass it.
  const glued = {
    left: [{ x: w - GLUE, y: 0 }, { x: w - GLUE, y: h }],
    right: [{ x: GLUE, y: 0 }, { x: GLUE, y: h }],
    bottom: [{ x: 0, y: GLUE }, { x: w, y: GLUE }],
  }[side]
  const bend = Math.min(length / (1 + LEAN), ...glued.map(along))
  if (bend < 0.5) return null

  const sheet = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
  const cut = (keepFlat: boolean) =>
    sheet.flatMap((a, i) => {
      const b = sheet[(i + 1) % 4]
      const sa = along(a) - bend
      const sb = along(b) - bend
      const out = sa >= 0 === keepFlat ? [a] : []
      if (sa * sb < 0) out.push({ x: a.x + ((b.x - a.x) * sa) / (sa - sb), y: a.y + ((b.y - a.y) * sa) / (sa - sb) })
      return out
    })
  const flap = cut(false).map((p) => {
    const lift = (bend - along(p)) * (1 + LEAN)
    return { x: p.x + u.x * lift, y: p.y + u.y * lift }
  })
  const at = (s: number): Point => ({ x: o.x + u.x * s, y: o.y + u.y * s })
  return { flat: cut(true), flap, from: at(bend), to: at(bend * (1 + LEAN)) }
}
