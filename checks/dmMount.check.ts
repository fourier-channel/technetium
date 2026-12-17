// The DM window side by side or on top (TC_PANELS 3, "2a", board #1896): the
// person's choice in Interface Options, side by default; one decision of how
// it is drawn shared by the row, the window and its tab; the stylesheet that
// slides it in from the right. The geometry itself is space.check.ts and
// spaceFuzz.check.ts; this holds the wiring to it.
import { readFileSync } from 'node:fs'
import { defaultSpace, dockDrawnSide, dockSide, dockSideShare, openDock, closeDock } from '../src/ui/space.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

console.log('== how the dock is drawn: one decision')
{
  const closed = defaultSpace()
  const side = openDock(closed, 'side')
  const top = openDock(closed, 'top')
  check('open at the side: drawn at the side, whatever the choice says', dockDrawnSide(side, 'side') && dockDrawnSide(side, 'top'))
  check('open on top: drawn on top, whatever the choice says', !dockDrawnSide(top, 'side') && !dockDrawnSide(top, 'top'))
  check('closed: the choice says, so a closing side dock keeps sliding out to the right',
    dockDrawnSide(closed, 'side') && !dockDrawnSide(closed, 'top') && dockDrawnSide(closeDock(side), 'side'))
  const share = dockSideShare(side)
  check('the side share is the dock\'s width over what <main> spans', dockSide(side) && share > 0.3 && share < 0.5 && dockSideShare(top) === 0, share)
}

console.log('== the wiring')
{
  const provider = read('ui/SpaceProvider.tsx')
  check('a DM that arrives opens where the person mounts it', /setSpace\(\(prev\) => openDock\(prev, mountRef\.current\)\)/.test(provider))
  check('choosing a person opens it there too', /show\('dock', \(prev\) => openDock\(prev, mount\)\)/.test(provider))
  check('closing goes through closeDock, which knows both mounts', /hide\('dock', \(prev\) => closeDock\(prev\)\)/.test(provider))
  check('no path opens the dock in the column by hand any more', !/openInColumn\(prev, 'dock'/.test(provider))
  check('a change of mount moves an open DM window, still open, and only a change: a saved layout loads as saved',
    /const changed = mountRef\.current !== mount\s*\n\s*mountRef\.current = mount\s*\n\s*if \(changed\) setSpace\(\(prev\) => remountDock\(prev, mount\)\)/.test(provider))
  check('the mount is the person\'s, side when they have not chosen', /const io = useInterfacePrefs\(client\)\s*\n\s*const mount = dmMountOf\(io\.prefs\)/.test(provider))
  const app = read('App.tsx')
  check('<main> is a row side by side and a column on top', /const dockSideDrawn = dockDrawnSide\(space, dmMount\)/.test(app) && /flexDirection: dockSideDrawn \? 'row' : 'column'/.test(app))
  const dock = read('ui/DmDock.tsx')
  check('the window draws from the same decision and says which', /const side = dockDrawnSide\(space, dmMount\)/.test(dock) && /data-mount=\{side \? 'side' : 'top'\}/.test(dock))
  const io = read('ui/InterfaceOptions.tsx')
  check('Interface Options offers both and writes the choice', /aria-checked=\{dmMountOf\(prefs\) === m\.id\}/.test(io) && /update\(\(p\) => \(\{ \.\.\.p, dmMount: m\.id \}\)\)/.test(io) && /id: 'side'/.test(io) && /id: 'top'/.test(io))
}

console.log('== the stylesheet')
{
  const css = read('index.css')
  check('side by side it stands to the right of the chat', /\.tc-dmdock\[data-mount='side'\] \{[^}]*order: 1;/.test(css))
  check('it slides in from the right', /\.tc-dmdock\[data-mount='side'\] \.tc-dmdock-inner \{[^}]*transform: translateX\(100%\);/.test(css))
  // The shown rule must OUT-WEIGH the side rule above, which is as heavy as
  // the top mount's shown rule: with one attribute fewer it would lose, and an
  // open side dock would sit slid out of sight.
  check('shown, it is in view: the rule carries both attributes',
    /\.tc-dmdock\[data-mount='side'\]\[data-shown='true'\] \.tc-dmdock-inner \{ transform: translateX\(0\); \}/.test(css))
  check('reduced motion stops the side slide as well as the top one',
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.tc-dmdock, \.tc-dmdock-inner \{ transition: none; \}\s*\.tc-dmdock\[data-mount='side'\] \{ transition: none; \}/.test(css))
  check('its divider is its left edge', /\.tc-dmdock\[data-mount='side'\] \.tc-dmdock-grip \{[^}]*left: 0;/.test(css))
}

console.log('== side by side, the row cannot push the DM window out')
{
  // <main> is a ROW when the DM is at the side. A flex item's automatic
  // minimum width is its content's min-content width, and the thread strip's
  // track of cards is thousands of px wide: without minWidth 0 on the chat
  // region's wrapper, pulling the thread list down widened it past <main> and
  // pushed the DM window out of the clip, leaving its tab (Developer,
  // 2026-12-17; measured in Firefox and Chromium: the window went from x=580
  // to x=2640 in a 1000px row).
  const app = read('App.tsx')
  const start = app.indexOf('<DmDock />')
  const wrap = /<div style=\{\{ flex: 1, display: 'flex', minHeight: 0([^}]*)\}\}>/.exec(app.slice(start))
  check('the chat region beside the DM window is a row item with minWidth 0', !!wrap && /minWidth: 0/.test(wrap[1]), wrap?.[0])
}

console.log(failures ? `\n${failures} FAILED` : '\ndmMount: all ok')
if (failures) process.exit(1)
