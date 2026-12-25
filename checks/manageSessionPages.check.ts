// Checks for Manage session as three pages (board posts 3709-3711).
//
// What could go wrong without throwing: the box opens on a page other than
// "this sign-in" for someone who finished what they were doing; someone who
// left half-way through a key or a verification comes back to the wrong page;
// a long device list shows a row twice, skips one, or pages past its end.
import {
  MANAGE_PAGES,
  deviceWindow,
  flowPage,
  holdPage,
  nextFirst,
  openingPage,
  prevFirst,
  rowsThatFit,
} from '../src/ui/manageSessionPages.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('\n-- the three pages, in the order drawn in board post 3709 --')
check('three pages', MANAGE_PAGES.length === 3)
check('order is this sign-in, devices, encryption',
  MANAGE_PAGES.map((p) => p.id).join() === 'session,devices,encryption')
check('ids are distinct', new Set(MANAGE_PAGES.map((p) => p.id)).size === 3)
check('every label is non-empty ASCII',
  MANAGE_PAGES.every((p) => p.label.length > 0 && /^[\x20-\x7e]+$/.test(p.label)))

console.log('\n-- which page it opens on --')
const idle = { verifying: false, keyShown: false, confirming: false, rotating: false, restoring: false, resetOpen: false }
holdPage(null)
check('opens on this sign-in when nothing is held', openingPage() === 'session')
check('nothing half done -> no page held', flowPage(idle) === null)
check('verifying a device -> devices', flowPage({ ...idle, verifying: true }) === 'devices')
for (const k of ['keyShown', 'confirming', 'rotating', 'restoring', 'resetOpen'] as const) {
  check(`${k} -> encryption`, flowPage({ ...idle, [k]: true }) === 'encryption')
}
check('verifying wins over a key flow (the dialog drawn on devices)',
  flowPage({ ...idle, verifying: true, keyShown: true }) === 'devices')
holdPage(flowPage({ ...idle, keyShown: true }))
check('left while a key was shown -> reopens on encryption', openingPage() === 'encryption')
holdPage(flowPage({ ...idle, verifying: true }))
check('left while verifying -> reopens on devices', openingPage() === 'devices')
holdPage(flowPage(idle))
check('the flow ended -> back to this sign-in', openingPage() === 'session')

console.log('\n-- how many device rows fit --')
check('exact multiple', rowsThatFit(320, 32) === 10)
check('rounds down', rowsThatFit(319, 32) === 9)
check('room smaller than a row still shows one', rowsThatFit(10, 32) === 1)
check('zero room shows one', rowsThatFit(0, 32) === 1)
check('unmeasured row height shows one', rowsThatFit(320, 0) === 1)
check('NaN shows one', rowsThatFit(NaN, 32) === 1 && rowsThatFit(320, NaN) === 1)
check('negative shows one', rowsThatFit(-5, 32) === 1)

console.log('\n-- the window over a long list (made-up totals, no real devices) --')
const all = deviceWindow(4, 5, 0)
check('everything fits -> no pager label', all.label === '' && !all.hasPrev && !all.hasNext && all.count === 4)
check('exactly fits -> no pager', deviceWindow(5, 5, 0).label === '' && !deviceWindow(5, 5, 0).hasNext)
check('empty list', (() => { const w = deviceWindow(0, 5, 0); return w.count === 0 && w.first === 0 && w.label === '' })())
const w0 = deviceWindow(14, 5, 0)
check('first page label', w0.label === '1-5 of 14', w0.label)
check('first page: next, no previous', w0.hasNext && !w0.hasPrev)
const last = deviceWindow(14, 5, 99)
check('past the end clamps to the last page', last.first === 10 && last.count === 4 && last.label === '11-14 of 14', last)
check('last page: previous, no next', last.hasPrev && !last.hasNext)
check('negative first clamps to 0', deviceWindow(14, 5, -3).first === 0)
check('non-integer first is floored', deviceWindow(14, 5, 6.7).first === 6)
check('perPage 0 is one row', deviceWindow(3, 0, 0).count === 1)
check('list shrank under the window -> shows its last rows',
  (() => { const w = deviceWindow(7, 5, 10); return w.first === 5 && w.count === 2 })())

// Every row exactly once, walking Next from the start, for many shapes.
let walkOk = true
let roundOk = true
for (let total = 0; total <= 40; total++) {
  for (let per = 1; per <= 12; per++) {
    const seen: number[] = []
    let first = 0
    for (let guard = 0; guard < 100; guard++) {
      const w = deviceWindow(total, per, first)
      for (let i = 0; i < w.count; i++) seen.push(w.first + i)
      if (!w.hasNext) break
      first = nextFirst(w, per)
    }
    const want = Array.from({ length: total }, (_, i) => i).join()
    if (seen.join() !== want) { walkOk = false; console.log('    walk', { total, per, seen }) }
    // Next then Previous returns to where it began, from every page start.
    for (let s = 0; s < total; s += per) {
      const w = deviceWindow(total, per, s)
      if (!w.hasNext) continue
      const back = prevFirst(deviceWindow(total, per, nextFirst(w, per)), per)
      if (back !== w.first) { roundOk = false; console.log('    round', { total, per, s, back }) }
    }
  }
}
check('Next from the start shows every row exactly once (0..40 rows, 1..12 per page)', walkOk)
check('Next then Previous lands where it began', roundOk)
check('Previous on the first page stays', prevFirst(w0, 5) === 0)
check('Next on the last page stays', nextFirst(last, 5) === 10)

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
