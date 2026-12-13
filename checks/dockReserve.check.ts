// Room for the dock (src/ui/dockReserve.ts, board #1503): every column the
// dock spans gives up a strip at the dock's edge, and nothing else does.
import { readFileSync } from 'node:fs'
import { DOCK_RESERVE_GAP, dockReserve, type Box } from '../src/ui/dockReserve.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) { failures++; if (detail !== undefined) console.log('       ', JSON.stringify(detail)) }
}
const box = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h })

console.log('== the measured preview (Firefox 1280x800, beta strip 22px)')
const row = box(0, 22, 1280, 778)
const cols = [box(0, 22, 230, 778), box(230, 22, 852, 778), box(1082, 22, 198, 778)]
const bl = dockReserve(box(8, 764, 343, 28), row, cols)
check('bottom-left: the room list and the chat give up 44px at the bottom; the member list nothing',
  bl.edge === 'bottom' && bl.px === 44 && JSON.stringify(bl.spans) === '[true,true,false]', bl)
const tr = dockReserve(box(929, 8, 343, 28), row, cols)
check('top-right: the chat and the member list give up 22px at the top (the strip takes the rest)',
  tr.edge === 'top' && tr.px === 22 && JSON.stringify(tr.spans) === '[false,true,true]', tr)

console.log('== over the input space: the dock is never over a spanned column\'s content')
type Fn = typeof dockReserve
function sweep(fn: Fn) {
let n = 0
const bad: unknown[] = []
for (const vw of [320, 600, 1280, 1920]) {
  for (const vh of [480, 800, 1080]) {
    for (const strip of [0, 22]) {
      const r = box(0, strip, vw, vh - strip)
      for (const split of [[1], [0.2, 0.8], [0.18, 0.66, 0.16], [0.5, 0.5]]) {
        let x = 0
        const cs = split.map((f) => { const c = box(x, strip, vw * f, vh - strip); x += vw * f; return c })
        for (const w of [44, 163, 343]) {
          for (const [left, top] of [[8, vh - 36], [vw - 8 - w, vh - 36], [8, 8], [vw - 8 - w, 8]]) {
            const d = box(left, top, w, 28)
            const res = fn(d, r, cs)
            n++
            cs.forEach((c, i) => {
              const across = c.right > d.left && c.left < d.right
              if (across !== res.spans[i] && res.px > 0) bad.push({ vw, vh, d, i, res })
              if (!res.spans[i]) return
              // the column's content box after the strip
              const top2 = res.edge === 'top' ? c.top + res.px : c.top
              const bot2 = res.edge === 'bottom' ? c.bottom - res.px : c.bottom
              const clear = res.edge === 'bottom' ? bot2 <= d.top - DOCK_RESERVE_GAP + 1 : top2 >= d.bottom + DOCK_RESERVE_GAP - 1
              if (!clear) bad.push({ vw, vh, strip, d, i, res })
            })
          }
        }
      }
    }
  }
}
return { n, bad }
}
const { n, bad } = sweep(dockReserve)
check(`clear by the gap, and only spanned columns give up room, at ${n} placements`, n > 500 && bad.length === 0, bad.slice(0, 2))
check('SABOTAGE a reservation always at the bottom is judged wrong',
  sweep((d, r, cs) => ({ ...dockReserve(d, r, cs), edge: 'bottom' })).bad.length > 0)
check('SABOTAGE a reservation under every column is judged wrong',
  sweep((d, r, cs) => { const x = dockReserve(d, r, cs); return { ...x, spans: cs.map(() => x.px > 0) } }).bad.length > 0)

console.log('== the wiring')
const reset = readFileSync('src/ui/SiteReset.tsx', 'utf8')
const css = readFileSync('src/index.css', 'utf8')
const app = readFileSync('src/App.tsx', 'utf8')
check('SiteReset measures and applies dockReserve', /dockReserve\(/.test(reset) && /data-dock-row/.test(reset))
check('it follows the dock: corner, size, window and the columns', /data-fourier-dock-corner/.test(reset) && /ResizeObserver/.test(reset) && /'resize'/.test(reset))
check('the shell marks the row of columns', /data-dock-row/.test(app))
check('the strip is padding inside the column (border-box), never a margin that pushes',
  /\[data-dock-row\] > \[data-dock-reserve='bottom'\] \{[^}]*box-sizing: border-box;[^}]*padding-bottom: var\(--tc-dock-reserve\)/.test(css)
  && /\[data-dock-row\] > \[data-dock-reserve='top'\] \{[^}]*box-sizing: border-box;[^}]*padding-top: var\(--tc-dock-reserve\)/.test(css))

console.log(failures ? `\n${failures} FAILED` : '\ndockReserve: all ok')
if (failures) process.exit(1)
