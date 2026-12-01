// tc.157: a long room list scrolls inside its own pane and never the window.
//
// The room list's scroller (Sidebar.tsx, the <aside class="tc-scroll">) is
// the containing block of everything in it. When it was not, the visually
// hidden live region at the end of NavTree (position: absolute, no offsets)
// took the sidebar panel as its box, sat at its static place below the last
// room, outside the scroller's clip, and Chromium counted it in the page's
// scrollable overflow: once the full room list loaded the whole window
// scrolled into empty space. Firefox never showed it.
//
// WHAT THIS CANNOT SEE: an engine. It proves the source keeps the scroller
// positioned and the live region inside it; that the window then holds still
// is tools/visual/longlist.mjs, run in Playwright Chromium and Firefox
// (scrollY 0, scrollHeight == innerHeight with 300 rooms).
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
const sidebar = src('ui/Sidebar.tsx')
const nav = src('ui/NavTree.tsx')

// The scroller's own style object: from its ref to the end of its style.
const aside = /<aside\s+ref=\{navScrollRef\}\s+className="tc-scroll"\s+style=\{\{([\s\S]*?)\}\}\s*>/.exec(sidebar)
check('the room list scroller is found in Sidebar.tsx', !!aside)
const style = (aside?.[1] ?? '').replace(/\/\/.*$/gm, '')
check('it scrolls (overflowY auto)', /overflowY:\s*'auto'/.test(style), style)
check('it is the containing block of its contents (position relative)', /position:\s*'relative'/.test(style), style)
check('the NavTree is rendered inside it', /<aside[\s\S]*?<NavTree[\s\S]*?<\/aside>/.test(sidebar))

// The live region is inside the <nav>, which is inside the scroller: if it
// moved out (a portal, a sibling of the aside) this check would no longer
// cover it, so say so.
const live = nav.indexOf('aria-live="polite" role="status" style={VISUALLY_HIDDEN}')
const navOpen = nav.search(/<nav\s+data-prov="room-list"/)
const navClose = nav.indexOf('</nav>', navOpen)
check('the live region is found in NavTree.tsx', live > 0)
check('the live region sits inside the room list <nav>', navOpen > 0 && live > navOpen && live < navClose, { navOpen, live, navClose })
check('it is not portalled out of the list', !/createPortal\([^)]*VISUALLY_HIDDEN/.test(nav))

// Nothing in the tree is fixed-positioned: that would escape any scroller.
check('NavTree positions nothing fixed', !/position:\s*'fixed'/.test(nav))

if (failures) { console.log(`roomListContained: ${failures} FAIL`); process.exit(1) }
