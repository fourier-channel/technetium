// Checks for paging the tags in the held tag popup (board post 3841).
//
// What could go wrong without throwing: a page holds more rows than the room
// (the last row is cut off, or a scrollbar comes back); a tag is on no page
// or on two; a row is split across pages; adding a tag at the end moves a tag
// already shown to another page; the label miscounts or counts a note.
import { planTagPages } from '../src/ui/tagPages.ts'
import type { ItemBox } from '../src/ui/tagPages.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// Items flowed into rows: `perRow[r]` items on row r, row height h, gap g.
function rows(perRow: number[], h = 22, g = 4, noteAfterRow = -1): ItemBox[] {
  const out: ItemBox[] = []
  let y = 0
  perRow.forEach((n, r) => {
    for (let i = 0; i < n; i++) out.push({ top: y, bottom: y + h, tag: true })
    y += h + g
    if (r === noteAfterRow) { out.push({ top: y, bottom: y + 14, tag: false }); y += 14 + g }
  })
  return out
}

console.log('\n-- one page --')
const one = planTagPages(rows([4, 4, 2]), 200, 0)
check('fits: one page, no label, no pager', one.pages === 1 && one.label === '' && !one.hasPrev && !one.hasNext)
check('empty list is one page', planTagPages([], 100, 0).pages === 1)
check('page is clamped', planTagPages(rows([4, 4]), 200, 7).page === 0)

console.log('\n-- several pages --')
const items = rows([4, 4, 4, 4, 4, 2]) // 6 rows of 26 px
const p0 = planTagPages(items, 26 * 3, 0)
check('three rows a page: two pages', p0.pages === 2, p0.pages)
check('first label', p0.label === '1-12 of 22', p0.label)
const p1 = planTagPages(items, 26 * 3, 1)
check('second label', p1.label === '13-22 of 22', p1.label)
check('shift is the top of the page\'s first row', p1.shift === 78, p1.shift)
check('prev and next', !p0.hasPrev && p0.hasNext && p1.hasPrev && !p1.hasNext)
const withNote = planTagPages(rows([4, 4, 4, 4], 22, 4, 0), 200, 0)
check('a note is not counted', withNote.label === '' && rows([4, 4, 4, 4], 22, 4, 0).length === 17)
const noted = planTagPages(rows([4, 4, 4, 4, 4], 22, 4, 0), 26 * 2, 0)
check('label counts tags only', /of 20$/.test(noted.label), noted.label)
check('a row taller than the room still gets a page', planTagPages(rows([3, 3], 90), 50, 0).pages === 2)

console.log('\n-- fuzz: pages cover every tag once, fit the room, never split a row --')
let seed = 3841
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296)
let bad = 0
let split = 0
let over = 0
let shifted = 0
let label = 0
for (let run = 0; run < 2000; run++) {
  const h = 18 + Math.floor(rnd() * 10)
  const per = Array.from({ length: 1 + Math.floor(rnd() * 30) }, () => 1 + Math.floor(rnd() * 6))
  const its = rows(per, h, 4, rnd() < 0.3 ? 0 : -1)
  const room = h + Math.floor(rnd() * 400)
  const p = planTagPages(its, room, 0)
  if (p.pageOf.length !== its.length) bad++
  for (let i = 1; i < its.length; i++) {
    if (p.pageOf[i] < p.pageOf[i - 1] || p.pageOf[i] > p.pageOf[i - 1] + 1) bad++
    if (its[i].top === its[i - 1].top && p.pageOf[i] !== p.pageOf[i - 1]) split++
  }
  for (let pg = 0; pg < p.pages; pg++) {
    const on = its.filter((_, i) => p.pageOf[i] === pg)
    const top = Math.min(...on.map((b) => b.top))
    const bottom = Math.max(...on.map((b) => b.bottom))
    const rowsOn = new Set(on.map((b) => b.top)).size
    if (rowsOn > 1 && bottom - top > room + 0.5) over++
    const q = planTagPages(its, room, pg)
    if (q.shift !== top - its[0].top) shifted++
    if (p.pages > 1) {
      const m = /^(\d+)(?:-(\d+))? of (\d+)$/.exec(q.label)
      const tags = its.filter((b) => b.tag).length
      if (!m || Number(m[3]) !== tags) label++
    }
  }
  // Appending a row never moves an item already paged.
  const more = rows([...per, 1 + Math.floor(rnd() * 6)], h, 4, its.some((b) => !b.tag) ? 0 : -1)
  const pm = planTagPages(more, room, 0)
  for (let i = 0; i < its.length; i++) if (pm.pageOf[i] !== p.pageOf[i]) { shifted++; break }
}
check('every item on exactly one page, pages in order', bad === 0, bad)
check('no row split across pages', split === 0, split)
check('no page taller than the room (rows of one aside)', over === 0, over)
check('shift lands on the page, and appending moves nothing', shifted === 0, shifted)
check('every label counts all the tags', label === 0, label)

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
