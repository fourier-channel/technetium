// Fuzz: random sequences of the operations the UI performs, from the preset.
// After every step the space must be a valid tiling, and closing an OPEN tile
// must always succeed -- "the close button did nothing" is what the operator
// hit, and it is the model refusing an infeasible result somewhere upstream.
import { defaultSpace, openInColumn, closeInColumn, openDock, closeDock, remountDock, dockSide, openDomain, closeDomain, openThreadView, closeThreadView, moveDivider, dragEdgeTo, dividers, validTiling, openLeaves, type PanelId, type Side, type Axis, type Space } from '../src/ui/space.ts'

let seed = 20260906
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]

type Op = { name: string; run: (s: Space) => Space; expectChange?: (s: Space) => boolean }
const ops: Op[] = [
  { name: 'openDock', run: (s) => openInColumn(s, 'dock', 0.28) },
  { name: 'closeDock', run: (s) => closeInColumn(s, 'dock'), expectChange: (s) => s.leaves.dock.open },
  // The DM window at the side (TC_PANELS 3): opened, closed and moved between
  // mounts in among everything else. openDock falls back to the top mount
  // only when the side cannot fit, so a closed dock always opens.
  { name: 'openDockSide', run: (s) => openDock(s, 'side'), expectChange: (s) => !s.leaves.dock.open },
  { name: 'closeDockAny', run: (s) => closeDock(s), expectChange: (s) => s.leaves.dock.open },
  { name: 'remountSide', run: (s) => remountDock(s, 'side') },
  { name: 'remountTop', run: (s) => remountDock(s, 'top') },
  { name: 'openList', run: (s) => openInColumn(s, 'threads', 0.22) },
  { name: 'closeList', run: (s) => closeInColumn(s, 'threads'), expectChange: (s) => s.leaves.threads.open },
  { name: 'openDomain', run: (s) => openDomain(s, 0.45) },
  { name: 'closeDomain', run: (s) => closeDomain(s), expectChange: (s) => s.leaves.domain.open },
  { name: 'openThreadView', run: (s) => openThreadView(s, 0.38) },
  { name: 'closeThreadView', run: (s) => closeThreadView(s), expectChange: (s) => s.leaves.thread.open },
  { name: 'drag', run: (s) => { const d = dividers(s); if (!d.length) return s; const x = pick(d); return moveDivider(s, x.axis, x.at, (rnd() - 0.5) * 0.2) } },
  // The gesture every divider uses (L29): a panel's edge to a target, which
  // may be past a wall or off the screen entirely.
  { name: 'dragTo', run: (s) => {
    const edges: [PanelId, Axis, Side][] = [['sidebar', 'x', 'hi'], ['members', 'x', 'lo'], ['thread', 'x', 'lo'], ['domain', 'x', 'lo'], ['dock', 'y', 'hi'], ['dock', 'x', 'lo']]
    const [id, axis, side] = pick(edges)
    return dragEdgeTo(s, id, axis, side, rnd() * 1.4 - 0.2)
  } },
]

let failures = 0
let sideSteps = 0
let listBesideDock = 0
const runs = 3000, steps = 14
for (let r = 0; r < runs && failures < 5; r++) {
  let s = defaultSpace()
  const trace: string[] = []
  for (let i = 0; i < steps; i++) {
    const op = pick(ops)
    const before = s
    const after = op.run(s)
    trace.push(op.name)
    if (!validTiling(after)) {
      failures++
      console.log(`  FAIL invalid tiling after: ${trace.join(' > ')}`)
      for (const l of openLeaves(after)) console.log(`       ${l.id} x=${l.x0.toFixed(3)}..${l.x1.toFixed(3)} y=${l.y0.toFixed(3)}..${l.y1.toFixed(3)}`)
      break
    }
    if (op.expectChange && op.expectChange(before) && after === before) {
      failures++
      console.log(`  FAIL ${op.name} REFUSED after: ${trace.join(' > ')}`)
      for (const l of openLeaves(before)) console.log(`       ${l.id} x=${l.x0.toFixed(3)}..${l.x1.toFixed(3)} y=${l.y0.toFixed(3)}..${l.y1.toFixed(3)} min=${l.min}`)
      break
    }
    // The thread list never moves the DM window (Developer, 2026-12-17: pulling
    // the list down "collapsed" the side DM; the geometry was right and the
    // row's CSS was not -- checks/dmMount holds that half).
    if ((op.name === 'openList' || op.name === 'closeList') && before.leaves.dock.open) {
      const a = before.leaves.dock, b = after.leaves.dock
      listBesideDock++
      if (!b.open || dockSide(before) !== dockSide(after) || (dockSide(before) && (a.x0 !== b.x0 || a.x1 !== b.x1 || a.y0 !== b.y0 || a.y1 !== b.y1))) {
        failures++
        console.log(`  FAIL ${op.name} moved or closed the DM window after: ${trace.join(' > ')}`)
        break
      }
    }
    s = after
    if (dockSide(s)) sideSteps++
  }
}
// The side mount must actually be reached, or the ops above fuzz nothing new.
if (sideSteps < 1000) { failures++; console.log(`  FAIL the side-mounted dock was reached on only ${sideSteps} steps`) }
else console.log(`  ok   the side-mounted dock was on screen after ${sideSteps} of ${runs * steps} steps`)
if (listBesideDock < 500) { failures++; console.log(`  FAIL the thread list moved beside an open DM on only ${listBesideDock} steps`) }
else console.log(`  ok   the thread list opened or closed beside an open DM ${listBesideDock} times; the side DM never moved`)
if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log(`  ok   ${runs} random sequences of ${steps} ops: always a tiling, closes always succeed`)
console.log('\nALL CHECKS PASSED')
