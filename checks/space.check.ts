// Checks for the space: the tiling, divider pushes, lock (translate), pin
// (warp about center), the wall, minimums, last-vector-wins, open/close, and
// the number.
import { defaultSpace, moveDivider, pushEdge, resizePanel, setFlag, setMin, openPanel, closePanel, openInColumn, closeInColumn, openDomain, closeDomain, openThreadView, closeThreadView, validTiling, dividers, serialize, deserialize, setViewport, openDock, closeDock, remountDock, dockSide, DOCK_SIDE_FRACTION, DOCK_TOP_FRACTION } from '../src/ui/space.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => { if (cond) console.log('  ok   ' + name); else { failures++; console.log('  FAIL ' + name, extra ?? '') } }
const near = (a: number, b: number, e = 1e-4) => Math.abs(a - b) < e
const w = (s: ReturnType<typeof defaultSpace>, id: 'sidebar'|'main'|'dock'|'threads'|'thread'|'members'|'domain') => s.leaves[id].x1 - s.leaves[id].x0
const h = (s: ReturnType<typeof defaultSpace>, id: 'sidebar'|'main'|'dock'|'threads'|'thread'|'members'|'domain') => s.leaves[id].y1 - s.leaves[id].y0

// These cases are about DIVIDERS, LOCK, PIN and the number -- not about
// minimums. Since minimums became pixel-derived (2026-09-06) the effective
// minimum depends on the screen, which would silently entangle every
// push-to-the-wall assertion below with the MIN_PX table. So they run on a
// deliberately huge screen, on which every pixel minimum works out SMALLER
// than the 0.1 fraction and the fractional minimum governs exactly as it did
// when these cases were written. The pixel behaviour has its own file,
// spaceMinPx.check.ts, and the fuzz runs at the real default viewport.
const MINIMUM_NEUTRAL = { w: 3600, h: 2200 }
const S = setViewport(defaultSpace(), MINIMUM_NEUTRAL)
check('preset tiles the space exactly', validTiling(S))
check('preset has two dividers (x=0.18, x=0.85)', dividers(S).length === 2 && dividers(S).every((d) => d.axis === 'x'))
check('preset dock is locked, not pinned (its neighbours stay draggable)', S.leaves.dock.locked && !S.leaves.dock.pinned)

// With the dock open, the sidebar divider still moves: the locked dock translates.
{
  const o = openPanel(S, 'dock', 'main', 'y', 0.28)
  const n = moveDivider(o, 'x', 0.18, 0.05)
  check('sidebar divider moves with a locked dock open', near(w(n, 'sidebar'), 0.23))
  check('locked dock kept its width and translated', near(w(n, 'dock'), w(o, 'dock')) && near(n.leaves.dock.x0, 0.23))
  check('members paid for it', near(w(n, 'members'), 0.10))
  check('still a tiling', validTiling(n))
}

// A drag is many pushes; pushEdge finds the divider where it now is.
{
  let d = S
  for (let i = 0; i < 5; i++) d = pushEdge(d, 'sidebar', 'x', 'hi', 0.01)
  check('five edge pushes accumulate (drag-safe)', near(w(d, 'sidebar'), 0.23))
}

// A divider push: sidebar grows, main shrinks, members untouched, still a tiling.
{
  const n = moveDivider(S, 'x', 0.18, 0.05)
  check('sidebar grew by the push', near(w(n, 'sidebar'), 0.23))
  check('main shrank by the push', near(w(n, 'main'), 0.62))
  check('members untouched', near(w(n, 'members'), 0.15))
  check('still a tiling', validTiling(n))
  check('sidebar remembers the vector (+x)', n.leaves.sidebar.last?.axis === 'x' && n.leaves.sidebar.last?.dir === 1)
}

// LOCKED main: pushing its left edge translates it and pushes members.
{
  const l = setFlag(S, 'main', 'locked', true)
  const n = moveDivider(l, 'x', 0.18, 0.05)
  check('locked panel keeps its width', near(w(n, 'main'), w(S, 'main')))
  check('locked panel translated', near(n.leaves.main.x0, 0.23) && near(n.leaves.main.x1, 0.90))
  check('the push carried on to members', near(w(n, 'members'), 0.10))
  check('still a tiling', validTiling(n))
}

// PINNED main: pushing its left edge warps it about its center.
{
  const p = setFlag(S, 'main', 'pinned', true)
  const cBefore = (S.leaves.main.x0 + S.leaves.main.x1) / 2
  const n = moveDivider(p, 'x', 0.18, 0.04)
  const cAfter = (n.leaves.main.x0 + n.leaves.main.x1) / 2
  check('pinned panel center did not move', near(cAfter, cBefore))
  check('pinned panel shrank by 2x the push', near(w(n, 'main'), w(S, 'main') - 0.08))
  check('the reflection grew members', near(w(n, 'members'), 0.19))
  check('still a tiling', validTiling(n))
}

// LOCKED + PINNED = a fixed object: the push is refused entirely.
{
  const f = setFlag(setFlag(S, 'main', 'locked', true), 'main', 'pinned', true)
  check('fixed object refuses the push', moveDivider(f, 'x', 0.18, 0.05) === f)
}

// The wall: a locked members panel cannot be pushed past x=1, so the push is
// clamped to what the unlocked space allows -- nothing, here.
{
  const l = setFlag(setFlag(S, 'main', 'locked', true), 'members', 'locked', true)
  check('two locked panels against the wall: no movement', moveDivider(l, 'x', 0.18, 0.05) === l)
}

// Minimums: a push runs up to the neighbour's minimum and stops there.
{
  const n = moveDivider(S, 'x', 0.18, 0.9)
  check('main stopped at its minimum', near(w(n, 'main'), 0.1, 1e-3))
  check('sidebar got the rest', near(w(n, 'sidebar'), 0.85 - 0.1, 1e-3))
  const tight = setMin(S, 'main', 0.3)
  const n2 = moveDivider(tight, 'x', 0.18, 0.9)
  check('a larger minimum is honoured', near(w(n2, 'main'), 0.3, 1e-3))
}

// Last vector wins: resizing the PANEL uses its last drag's edge.
{
  const dragged = moveDivider(S, 'x', 0.85, -0.05) // members' left edge pulled left: last on main = -x, members = -x
  const grown = resizePanel(dragged, 'members', 0.05)
  check('panel resize followed its last vector (grew leftward)', near(w(grown, 'members'), 0.25) && near(grown.leaves.members.x1, 1))
  const fresh = resizePanel(S, 'sidebar', 0.05)
  check('no history: sidebar grows toward the middle', near(w(fresh, 'sidebar'), 0.23))
}

// Open the dock out of main; close it back.
{
  const o = openPanel(S, 'dock', 'main', 'y', 0.28)
  check('dock opened over main', o.leaves.dock.open && near(h(o, 'dock'), 0.28) && near(o.leaves.main.y0, 0.28))
  check('opened space still tiles', validTiling(o))
  const c = closePanel(o, 'dock')
  check('closing gives the space back to main', !c.leaves.dock.open && near(c.leaves.main.y0, 0))
  check('closed space still tiles', validTiling(c))
}

// The number round-trips and rejects junk.
{
  let s = openPanel(S, 'dock', 'main', 'y', 0.3)
  s = moveDivider(s, 'x', 0.18, 0.031)
  s = setFlag(s, 'members', 'locked', true)
  const code = serialize(s)
  check('digits only', /^\d+$/.test(code))
  check('pasteable (<= 120 digits; seven tiles is ~113)', code.length <= 120, code.length)
  const back = deserialize(code)
  check('round-trip: tiling valid', !!back && validTiling(back))
  check('round-trip: sizes within quantisation', !!back && near(w(back, 'sidebar'), w(s, 'sidebar'), 2 / 1023))
  check('round-trip: flags and open state', !!back && back.leaves.members.locked && back.leaves.dock.open)
  check('round-trip: identical number', !!back && serialize(back) === code)
  check('bad checksum rejected', deserialize(code.slice(0, -1) + ((Number(code.slice(-1)) + 1) % 10)) === null)
  check('junk rejected', deserialize('abc') === null && deserialize('') === null)
  check('older-version number rejected', deserialize(serialize(S).slice(2)) === null)
}

// The column stack: dock over thread list over chat (operator ruling).
{
  const t = openInColumn(S, 'threads', 0.22)
  check('thread list opens at the top of the column when no dock', near(t.leaves.threads.y0, 0) && near(h(t, 'threads'), 0.22))
  check('chat gave up the height', near(t.leaves.main.y0, 0.22))
  const d = openInColumn(t, 'dock', 0.28)
  check('dock inserts ABOVE the thread list', near(d.leaves.dock.y0, 0) && near(d.leaves.dock.y1, 0.28))
  check('thread list stays attached to the dock bottom', near(d.leaves.threads.y0, 0.28) && near(h(d, 'threads'), 0.22))
  check('chat shrank, not the thread list', near(d.leaves.main.y0, 0.50))
  check('column tiles the space', validTiling(d))
  const c = closeInColumn(d, 'dock')
  check('closing the dock lifts the thread list back to the top', near(c.leaves.threads.y0, 0) && near(c.leaves.main.y0, 0.22))
  const c2 = closeInColumn(d, 'threads')
  check('closing the thread list gives its height to the chat, dock untouched', near(c2.leaves.main.y0, 0.28) && near(c2.leaves.dock.y1, 0.28))
  // Opening the dock first, then the list: the list goes under the dock.
  const d2 = openInColumn(openInColumn(S, 'dock', 0.28), 'threads', 0.22)
  check('list opened after the dock sits under it (fraction is of the whole column)', near(d2.leaves.threads.y0, 0.28) && near(d2.leaves.main.y0, 0.50))
  // setMin caps at 0.5; a 0.3 list under a 0.28 dock leaves the chat 0.42.
  const starved = setMin(openInColumn(S, 'dock', 0.28), 'main', 0.5)
  check('a list that would starve the chat is refused', openInColumn(starved, 'threads', 0.3) === starved)
}

// Attachment points (operator ruling): the domain takes width from the chat
// column BELOW the dock; the thread view takes width from everything at full
// height; closing the thread list with both open gives its height to the chat
// and touches neither.
{
  let x = openInColumn(S, 'dock', 0.28)
  x = openInColumn(x, 'threads', 0.22)
  const dom = openDomain(x, 0.45)
  check('domain opened: top is the dock bottom', near(dom.leaves.domain.y0, 0.28) && near(dom.leaves.domain.y1, 1))
  check('domain took width from thread list and chat, not the dock', near(dom.leaves.main.x1, dom.leaves.domain.x0) && near(dom.leaves.threads.x1, dom.leaves.domain.x0) && near(dom.leaves.dock.x1, 0.85))
  check('domain: still a tiling', validTiling(dom))
  const tv = openThreadView(dom, 0.38)
  check('thread view is full height', near(tv.leaves.thread.y0, 0) && near(tv.leaves.thread.y1, 1))
  check('thread view took width from the dock AND the domain', near(tv.leaves.dock.x1, tv.leaves.thread.x0) && near(tv.leaves.domain.x1, tv.leaves.thread.x0))
  check('thread view: still a tiling', validTiling(tv))
  // The operator's example.
  const closedList = closeInColumn(tv, 'threads')
  check('closing the thread list: chat expands into its height', near(closedList.leaves.main.y0, 0.28))
  check('closing the thread list: domain unaffected', near(closedList.leaves.domain.y0, 0.28) && near(closedList.leaves.domain.x0, tv.leaves.domain.x0) && near(closedList.leaves.domain.x1, tv.leaves.domain.x1))
  check('closing the thread list: thread view unaffected', near(closedList.leaves.thread.x0, tv.leaves.thread.x0) && near(closedList.leaves.thread.y0, 0) && near(closedList.leaves.thread.y1, 1))
  check('closing the thread list: still a tiling', validTiling(closedList))
  const backDom = closeDomain(closedList)
  check('closing the domain hands its width back to the chat', near(backDom.leaves.main.x1, tv.leaves.domain.x1))
  const backAll = closeThreadView(backDom)
  check('closing the thread view hands its width back to dock and chat', near(backAll.leaves.dock.x1, 0.85) && near(backAll.leaves.main.x1, 0.85) && validTiling(backAll))
}

console.log('\n-- U2b: the reading pane opens over an open domain --')
{
  // It did not, on any screen and at any fraction, because the whole of its
  // width was taken from the panels touching the region's right edge -- with
  // the domain out, only the domain, which cannot spare a reading pane above
  // its own 240px minimum. The region is squeezed proportionally now, so the
  // conversation gives up its share too. Found writing the divider-tone check
  // on 2026-09-15: the case in the operator's own description of that feature
  // could not be reached by clicking.
  const big = setViewport(defaultSpace(), MINIMUM_NEUTRAL)
  const withDomain = openDomain(big, 0.45)
  const both = openThreadView(withDomain, 0.38)
  check('the thread view opens with the domain already out', both.leaves.thread.open)
  check('the domain is still open', both.leaves.domain.open)
  check('and the result still tiles', validTiling(both))

  // The conversation gave up width as well: that IS the change.
  check('the conversation narrowed too, not only the domain',
    w(both, 'main') < w(withDomain, 'main'))
  check('the domain narrowed as well', w(both, 'domain') < w(withDomain, 'domain'))

  // Order must not matter, or the feature has a hidden sequence.
  const other = openDomain(openThreadView(big, 0.38), 0.45)
  check('the other order works too', other.leaves.thread.open && other.leaves.domain.open)

  // The plain case is unchanged: with only the chat in the region,
  // proportional and subtractive are the same arithmetic.
  const alone = openThreadView(big, 0.38)
  check('the thread view alone is unchanged',
    near(w(alone, 'thread'), w(big, 'main') * 0.38))

  // The dock spans the whole region, so it has to end where the reading pane
  // begins. This is the case a per-column squeeze got wrong.
  const withDock = openThreadView(openDomain(openInColumn(big, 'dock', 0.28), 0.45), 0.38)
  check('with the dock open as well, everything still tiles',
    withDock.leaves.thread.open && validTiling(withDock))
  check('and the dock ends exactly where the reading pane starts',
    near(withDock.leaves.dock.x1, withDock.leaves.thread.x0))

  // A screen that genuinely cannot hold all three still refuses, and that is
  // a minimum doing its job rather than the old silent failure.
  const small = openDomain(setViewport(defaultSpace(), { w: 1280, h: 800 }), 0.45)
  check('a screen too small for all three still refuses',
    !openThreadView(small, 0.38).leaves.thread.open)
}

console.log('== the DM window side by side (TC_PANELS 3, 2a)')
{
  const base = defaultSpace()
  const side = openDock(base, 'side')
  const wide = openDock(setViewport(defaultSpace(), { w: 2400, h: 1200 }), 'side')
  const d = side.leaves.dock, m = side.leaves.main
  check('the side mount opens beside the chat, top to bottom', dockSide(side) && near(d.y0, 0) && near(d.y1, 1) && near(d.x0, m.x1), d)
  check('its width comes from the chat, never the sidebar or the member list',
    near(d.x1, base.leaves.main.x1) && near(side.leaves.sidebar.x1, base.leaves.sidebar.x1) && near(side.leaves.members.x0, base.leaves.members.x0))
  check('it opens at its fraction of the chat region', near(d.x1 - d.x0, (base.leaves.main.x1 - base.leaves.main.x0) * DOCK_SIDE_FRACTION))
  check('it stays locked: the DM wins its width', d.locked)
  check('the top mount is today\'s, unchanged', JSON.stringify(openDock(base, 'top')) === JSON.stringify(openInColumn(base, 'dock', DOCK_TOP_FRACTION)) && !dockSide(openDock(base, 'top')))
  const back = closeDock(side)
  check('closing hands the width back exactly', ['main', 'sidebar', 'members'].every((k) => {
    const a = back.leaves[k as 'main'], b = base.leaves[k as 'main']
    return near(a.x0, b.x0) && near(a.x1, b.x1) && near(a.y0, b.y0) && near(a.y1, b.y1)
  }) && !back.leaves.dock.open)
  const list = openInColumn(side, 'threads', 0.22)
  const t = list.leaves.threads
  check('the thread list keeps the top of the chat column, beside the DM', list.leaves.threads.open && near(t.y0, 0) && near(t.x0, m.x0) && near(t.x1, m.x1) && near(list.leaves.main.y0, t.y1) && near(list.leaves.dock.y0, 0) && near(list.leaves.dock.y1, 1), t)
  const row = openThreadView(side, 0.38)
  check('at 1440px the thread fits by taking from the chat first, the DM only to its minimum',
    near(row.leaves.main.x1 - row.leaves.main.x0, 320 / 1440) && row.leaves.dock.x1 - row.leaves.dock.x0 >= 320 / 1440 - 1e-9 && row.leaves.thread.x1 - row.leaves.thread.x0 >= 300 / 1440 - 1e-9, row.leaves)
  check('a thread is a third panel on the row: chat | DM | thread, then members',
    row.leaves.thread.open && near(row.leaves.main.x1, row.leaves.dock.x0) && near(row.leaves.dock.x1, row.leaves.thread.x0) && near(row.leaves.thread.x1, row.leaves.members.x0))
  const shut = closeThreadView(row)
  check('closing the thread gives the row its width back, side by side still', shut.leaves.dock.open && dockSide(shut) && !shut.leaves.thread.open && near(shut.leaves.dock.x1, d.x1) && validTiling(shut))
  const wideRow = openThreadView(wide, 0.38)
  check('where it fits, a thread squeezes the row in proportion and closing restores it exactly',
    wideRow.leaves.thread.open && dockSide(wideRow) && (() => { const b = closeThreadView(wideRow); return near(b.leaves.dock.x0, wide.leaves.dock.x0) && near(b.leaves.main.x1, wide.leaves.main.x1) })())
  const dom = openDomain(side, 0.45)
  check('at 1440px the domain cannot sit beside a side DM: the DM moves to the top and the domain opens below it',
    dom.leaves.domain.open && dom.leaves.dock.open && !dockSide(dom) && near(dom.leaves.domain.y0, dom.leaves.dock.y1), dom.leaves.dock)
  const wideDom = openDomain(wide, 0.3)
  check('where it fits, the domain opens in the chat region and the DM window stays put',
    wideDom.leaves.domain.open && dockSide(wideDom) && near(wideDom.leaves.domain.x1, wide.leaves.dock.x0) && near(wideDom.leaves.domain.y0, 0) && near(wideDom.leaves.dock.x0, wide.leaves.dock.x0), wideDom.leaves.domain)
  const moved = remountDock(side, 'top')
  check('remounting moves an open DM window to the top and keeps it open', moved.leaves.dock.open && !dockSide(moved) && near(moved.leaves.main.x1, base.leaves.main.x1))
  check('and back to the side', dockSide(remountDock(moved, 'side')))
  check('remounting a closed dock does nothing', remountDock(base, 'side') === base)
  const narrow = setViewport(defaultSpace(), { w: 1100, h: 800 })
  const fit = openDock(narrow, 'side')
  check('a window too narrow for two chats side by side opens the DM on top instead', fit.leaves.dock.open && !dockSide(fit), fit.leaves.dock)
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nALL CHECKS PASSED')
