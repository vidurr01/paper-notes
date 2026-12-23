/** Turns HTML copied from Word, Google Docs and websites into plain structure the editor understands. */
export function cleanPaste(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const all = (sel: string) => [...doc.body.querySelectorAll<HTMLElement>(sel)]
  all('style, script, meta, link, title, xml, svg, button, input, noscript').forEach((e) => e.remove())

  // Google Docs wraps everything in a <b> that isn't bold.
  all('b[id^="docs-internal-guid"], b[style*="font-weight:normal"], b[style*="font-weight: normal"]').forEach((b) => b.replaceWith(...b.childNodes))

  // Word writes lists as ordinary paragraphs with a typed bullet or number.
  let list: HTMLElement | null = null
  for (const p of all('p[class*="MsoListParagraph"], p[style*="mso-list"]')) {
    const marker = [...p.querySelectorAll<HTMLElement>('span')].find((s) => /mso-list:\s*Ignore/i.test(s.getAttribute('style') ?? ''))
    const label = (marker?.textContent ?? '').trim()
    marker?.remove()
    const tag = /^\(?[0-9a-z]{1,3}[.)]/i.test(label) && label !== 'o' ? 'OL' : 'UL'
    const follows = list && list.tagName === tag && !textBetween(list, p)
    if (!follows) {
      list = doc.createElement(tag)
      p.before(list)
    }
    const li = doc.createElement('li')
    const inner = doc.createElement('p')
    inner.append(...p.childNodes)
    li.append(inner)
    list!.append(li)
    p.remove()
  }

  for (const h of all('h4, h5, h6')) {
    const h3 = doc.createElement('h3')
    h3.append(...h.childNodes)
    h.replaceWith(h3)
  }
  // Websites and emails also use tables just to arrange things. Those become lines.
  for (const table of all('table').reverse()) {
    const count = Math.max(...[...table.querySelectorAll('tr')].map((r) => r.children.length))
    if (count > 1 && count <= 12 && !table.querySelector('table, [data-was-table]')) {
      evenOut(table as HTMLTableElement)
      continue
    }
    table.parentElement?.closest('td, th')?.setAttribute('data-was-table', '')
    const rows = [...table.querySelectorAll('tr')].map((tr) => {
      const p = doc.createElement('p')
      p.textContent = [...tr.children].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()).join('   ')
      return p
    })
    table.replaceWith(...rows)
  }
  for (const pre of all('pre')) {
    pre.querySelectorAll('br').forEach((b) => b.replaceWith('\n'))
    pre.textContent = (pre.textContent ?? '').replace(/\n$/, '')
  }
  // Paragraphs and headings that hold nothing but spaces become truly empty ones.
  all('p, h1, h2, h3').forEach((p) => {
    if (!p.textContent?.replace(/\u00a0/g, ' ').trim() && !p.querySelector('br, img')) p.textContent = ''
  })
  return doc.body.innerHTML
}

function textBetween(a: Node, b: Node) {
  for (let n = a.nextSibling; n && n !== b; n = n.nextSibling) if (n.nodeType === 1 || n.textContent?.trim()) return true
  return false
}

/** Merged cells become separate ones, so that every row has the same number of cells. */
function evenOut(table: HTMLTableElement) {
  const rows = [...table.rows]
  const grid: HTMLElement[][] = rows.map(() => [])
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of [...row.cells]) {
      while (grid[y][x]) x++
      const across = Math.min(cell.colSpan, 12)
      const down = Math.min(cell.rowSpan, rows.length - y)
      for (let dy = 0; dy < down; dy++) for (let dx = 0; dx < across; dx++) grid[y + dy][x + dx] = dx || dy ? table.ownerDocument.createElement('td') : cell
      cell.removeAttribute('colspan')
      cell.removeAttribute('rowspan')
      cell.removeAttribute('colwidth')
    }
  })
  const width = Math.max(...grid.map((r) => r.length))
  rows.forEach((row, y) => row.replaceChildren(...Array.from({ length: width }, (_, x) => grid[y][x] ?? table.ownerDocument.createElement('td'))))
}
