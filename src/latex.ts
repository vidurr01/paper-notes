import { fold } from './search'

/**
 * Finding and replacing inside a formula. Formulas are stored as LaTeX, where \frac is a fraction
 * and not four letters, so only what can be read on the page counts as a match.
 */
export type Spot = { start: number; end: number }

const GREEK = /^(var)?(alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)$/i
const RAW = /[\\{}^_]/ // someone who types these is writing LaTeX

/** Gives every power, fraction and root its own braces: x^2 is x^{2}, so 2 can become 10. */
export function tidy(latex: string): string {
  let i = 0
  const read = (inside: boolean): string => {
    let out = ''
    let due = 0 // how many parts the last command still takes
    while (i < latex.length) {
      const c = latex[i]
      if (c === '}' && inside) return out
      if (c === '{') {
        i++
        out += `{${read(true)}}`
        i++
        due = Math.max(0, due - 1)
      } else if (c === '\\') {
        const name = /^\\([a-zA-Z]+|[^])?/.exec(latex.slice(i))![0]
        i += name.length
        const word = name.slice(1)
        const part = due > 0 && GREEK.test(word)
        out += part ? `{${name}}` : name
        due = part ? due - 1 : /^[dt]?(frac|binom)$/.test(word) ? 2 : word === 'sqrt' ? 1 : 0
        if (word === 'sqrt' && latex[i] === '[') {
          const end = latex.indexOf(']', i) + 1 || latex.length
          out += latex.slice(i, end)
          i = end
        }
      } else {
        i++
        if (c === '^' || c === '_') due = 1
        else if (due && !/\s/.test(c)) {
          out += c === "'" ? c : `{${c}}`
          due--
          continue
        }
        out += c
      }
    }
    return out
  }
  return read(false)
}

/** The same text with everything that isn't visible blanked out, so places stay the same. */
const visible = (latex: string) => latex.replace(/\\(begin|end|color|textcolor)\s*\{[^}]*\}|\\([a-zA-Z]+|[^])|[{}^_&]/g, (s) => '\ufffc'.repeat(s.length))

/** Matches in a tidied formula. */
export function spotsIn(latex: string, words: string, exact: boolean): Spot[] {
  const same = exact ? (s: string) => s : fold
  const all = (text: string, wanted: string) => {
    const spots: Spot[] = []
    for (let i = text.indexOf(wanted); wanted && i >= 0; i = text.indexOf(wanted, i + wanted.length)) spots.push({ start: i, end: i + wanted.length })
    return spots
  }
  if (RAW.test(words)) {
    const wanted = tidy(words)
    // \al is not a match for \alpha
    return all(same(latex), same(wanted)).filter((s) => !(/\\[a-zA-Z]+$/.test(wanted) && /[a-zA-Z]/.test(latex[s.end] ?? '')))
  }
  const text = same(visible(latex))
  const spots = all(text, same(words))
  const tight = same(words.replace(/\s/g, '')) // spaces in a formula are only looks
  // V = IR with spaces written in it is also found by V=IR
  const kept: number[] = []
  const gaps = new Set<number>()
  for (const m of latex.matchAll(/\\([a-zA-Z]+|[^])/g)) if (/^\\([;:,! ]|q?quad)$/.test(m[0])) for (let i = 0; i < m[0].length; i++) gaps.add(m.index + i)
  if (gaps.size && tight) {
    for (let i = 0; i < text.length; i++) if (!gaps.has(i)) kept.push(i)
    for (const s of all(kept.map((i) => text[i]).join(''), tight)) {
      const spot = { start: kept[s.start], end: kept[s.end - 1] + 1 }
      if (!spots.some((o) => o.start < spot.end && spot.start < o.end)) spots.push(spot)
    }
  }
  if (!spots.length && tight !== same(words)) spots.push(...all(text, tight))
  // "alpha" also finds the letter
  if (GREEK.test(words)) for (const m of latex.matchAll(/\\([a-zA-Z]+)/g)) if (same(m[1]) === same(words)) spots.push({ start: m.index, end: m.index + m[0].length })
  return spots.sort((a, b) => a.start - b.start)
}

/** Every brace has its partner, and nothing ends in the middle of a command. */
function whole(latex: string) {
  let depth = 0
  for (const [sign] of latex.matchAll(/\\[^]|[{}]/g)) {
    if (sign === '{') depth++
    if (sign === '}' && --depth < 0) return false
  }
  return !depth && !/(^|[^\\])(\\\\)*\\$/.test(latex)
}

/** Puts new words at these places. Gives null when the formula would no longer be readable. */
export function replaceIn(latex: string, spots: Spot[], words: string): string | null {
  if (!whole(words)) return null
  const put = RAW.test(words) ? tidy(words) : words.replace(/[%#&$]/g, '\\$&')
  let out = latex
  for (const { start, end } of [...spots].reverse()) {
    const before = out.slice(0, start)
    const after = out.slice(end)
    let piece = latex[start] === '\\' && GREEK.test(words) ? `\\${words}` : put
    if (/[\^_]/.test(piece) && /^\s*[\^_]/.test(after)) piece = `{${piece}}` // a power of a power
    if (/\\[a-zA-Z]+$/.test(before) && /^[a-zA-Z]/.test(piece)) piece = ` ${piece}`
    const join = /\\[a-zA-Z]+$/.test(before + piece) && /^[a-zA-Z]/.test(after) ? ' ' : ''
    out = before + piece + join + after
  }
  if (!whole(out)) return null
  return out.replace(/[\^_]\{\s*\}/g, '')
}
