// The room list and the member list fold away and back by animating
// (Developer, 2026-12-03: "nothing jumps", finite, reduced motion honoured).
// Read from source: this proves the shape of the code, not the motion. The
// motion is measured in a browser (Firefox first) at desktop and phone widths.
import { readFileSync } from 'node:fs'
import { FOLD_MS } from '../src/ui/useFold.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const app = read('src/App.tsx')
const sidebar = read('src/ui/Sidebar.tsx')
const css = read('src/index.css')

// The rule body for an exact selector line, or '' when it is not there.
const rule = (sel: string) => {
  const i = css.indexOf(sel + ' {')
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}
const reducedBlocks = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n?\}\n/g)].map((m) => m[1])
const reducedNone = (sel: string) => reducedBlocks.some((b) => b.includes(sel) && /transition: none/.test(b))

console.log('== one clock per list (useReveal, D-tc01)')
check('the fold lasts what the CSS says: .tc-fold-tile is a width transition of FOLD_MS',
  new RegExp(`transition: width ${FOLD_MS}ms var\\(--tc-panel-ease\\)`).test(rule('.tc-fold-tile')), rule('.tc-fold-tile'))
check('both fold tabs ride over FOLD_MS',
  new RegExp(`transition: right ${FOLD_MS}ms`).test(css.slice(css.indexOf(".tc-pulltab[data-target='sidebar-fold']"))) &&
  new RegExp(`transition: left ${FOLD_MS}ms`).test(css.slice(css.indexOf(".tc-pulltab[data-target='members-fold']"))))
check('the tile clips what it holds and never shrinks under flex', /overflow: hidden/.test(rule('.tc-fold-tile')) && /flex-shrink: 0/.test(rule('.tc-fold-tile')))
check('App runs one fold clock per list',
  /const sidebarFold = useReveal\(space\.leaves\.sidebar\.open, FOLD_MS\)/.test(app) && /const membersFold = useReveal\(space\.leaves\.members\.open, FOLD_MS\)/.test(app))

console.log('== the room list')
check('Sidebar takes App\'s clock and is gone only once the fold has ended',
  /fold=\{sidebarFold\}/.test(app) && /if \(!fold\.mounted\) return null/.test(sidebar) && !/if \(!leaf\.open\) return null/.test(sidebar))
check('its tile narrows to 0 and the list inside keeps the width it is leaving from',
  /<div className="tc-fold-tile" data-side="start" style=\{\{ width: fold\.shown \? shape : 0 \}\}>/.test(sidebar) &&
  /const shape = useHeld\(leaf\.open, width\)/.test(sidebar) && /width: shape,/.test(sidebar))
check('the room list leaves to the left, its wall leading', /\.tc-fold-tile\[data-side='start'\] \{ justify-content: flex-end; \}/.test(css))

console.log('== the member list')
check('its divider and list fold in one tile, on its clock, at the width they had',
  /\{membersFold\.mounted && \(\s*<div className="tc-fold-tile" style=\{\{ width: membersFold\.shown \? membersShape \+ \(membersWall \? DIVIDER_PX : 0\) : 0 \}\}>/.test(app) &&
  /width=\{membersShape\}/.test(app) && /const membersShape = useHeld\(space\.leaves\.members\.open, membersWidth\)/.test(app))
check('the thread tab\'s clip rides the member list\'s wall, on the same clock',
  /threadTabGeometry\(membersFold\.shown, membersShape,/.test(app) && /\.tc-tabclip \{[^}]*transition: right 420ms/.test(css))

console.log('== no tab over a list in motion')
check('each fold tab stays through its fold and rides to the edge',
  /\{!phone && sidebarFold\.mounted && \(/.test(app) && /right: `calc\(100% - \$\{sidebarFold\.shown \? sidebarTabW : 0\}px\)`/.test(app) &&
  /\{!phone && membersFold\.mounted && \(/.test(app) && /left: `calc\(100% - \$\{membersFold\.shown \? membersShape : 0\}px\)`/.test(app))
check('the tab that brings a list back waits for its fold to end',
  /!space\.leaves\.sidebar\.open && !sidebarFold\.mounted && /.test(app) && /!space\.leaves\.members\.open && !membersFold\.mounted && /.test(app))

console.log('== reduced motion: the lists are simply there or not')
check('the tile, both fold tabs, the tab clip and the thread tab stop moving',
  reducedNone('.tc-fold-tile') && reducedNone(".tc-pulltab[data-target='sidebar-fold']") && reducedNone(".tc-pulltab[data-target='members-fold']") &&
  reducedNone('.tc-tabclip') && reducedNone(".tc-pulltab[data-target='thread']"))

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\npanel fold: all checks passed')
