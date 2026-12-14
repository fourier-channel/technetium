// Panel types, templates and anchors (TC_PANELS 3.1, ruling #2052): the
// shipped layouts are anchor sets (src/ui/anchors.ts), Classic is exactly the
// layout before anchors, and the two built-in presets reach the layout editor
// and write where a DM opens -- the one fact they share (basis c335097).
import { readFileSync } from 'node:fs'
import { BUILTIN_SETS, CLASSIC, SIDE_BY_SIDE, builtinSet } from '../src/ui/anchors.ts'
import { PANEL_IDS, defaultSpace, dockSide, openDock, spaceFromAnchors, validTiling } from '../src/ui/space.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

// The shipped layout as it was before anchors (commit 391ec6e's
// defaultSpace(), serialized). Classic must be it, byte for byte.
const BEFORE = '{"v":4,"vp":{"w":1440,"h":900},"stack":[],"memberScale":1,"leaves":{"sidebar":{"id":"sidebar","x0":0,"y0":0,"x1":0.18,"y1":1,"locked":false,"pinned":false,"open":true,"min":0.1,"last":null},"dock":{"id":"dock","x0":0.18,"y0":0,"x1":0.85,"y1":0.28,"locked":true,"pinned":false,"open":false,"min":0.1,"last":null},"threads":{"id":"threads","x0":0.18,"y0":0,"x1":0.85,"y1":0.22,"locked":false,"pinned":false,"open":false,"min":0.1,"last":null},"main":{"id":"main","x0":0.18,"y0":0,"x1":0.85,"y1":1,"locked":false,"pinned":false,"open":true,"min":0.1,"last":null},"thread":{"id":"thread","x0":0.85,"y0":0,"x1":0.85,"y1":1,"locked":false,"pinned":false,"open":false,"min":0.1,"last":null},"members":{"id":"members","x0":0.85,"y0":0,"x1":1,"y1":1,"locked":false,"pinned":false,"open":true,"min":0.1,"last":null},"domain":{"id":"domain","x0":0.18,"y0":0,"x1":0.18,"y1":1,"locked":false,"pinned":false,"open":false,"min":0.1,"last":null}}}'

console.log('== Classic is today\'s layout')
check('Classic built from its anchors is the layout before anchors, byte for byte', JSON.stringify(spaceFromAnchors(CLASSIC)) === BEFORE)
check('defaultSpace is the Classic anchor set', JSON.stringify(defaultSpace()) === BEFORE)

console.log('== the anchor sets')
for (const set of BUILTIN_SETS) {
  check(`${set.name}: every panel type stands on an anchor`, PANEL_IDS.every((id) => typeof set.anchors[id] === 'string'))
  check(`${set.name}: its layout tiles the screen`, validTiling(spaceFromAnchors(set)))
}
const differ = PANEL_IDS.filter((id) => CLASSIC.anchors[id] !== SIDE_BY_SIDE.anchors[id])
check('Side by side is Classic with only the DM moved', differ.length === 1 && differ[0] === 'dock', differ)
check('Classic opens DMs on top, Side by side beside the chat', CLASSIC.dmMount === 'top' && SIDE_BY_SIDE.dmMount === 'side')
check('each set opens its DM where it says',
  !dockSide(openDock(spaceFromAnchors(CLASSIC), CLASSIC.dmMount)) && dockSide(openDock(spaceFromAnchors(SIDE_BY_SIDE), SIDE_BY_SIDE.dmMount)))
check('the two are listed, Side by side first, and found by name', BUILTIN_SETS[0] === SIDE_BY_SIDE && BUILTIN_SETS[1] === CLASSIC && builtinSet('Classic') === CLASSIC && builtinSet('nope') === null)

console.log('== the wiring')
{
  const space = read('ui/space.ts')
  check('the shipped layout is stated once: no rect left in defaultSpace', /export function defaultSpace\(\): Space \{\s*return spaceFromAnchors\(CLASSIC\)\s*\}/.test(space) && !/leaf\('sidebar'/.test(space))
  const provider = read('ui/SpaceProvider.tsx')
  check('applying a built-in sets its layout and writes where a DM opens',
    /chooseSpace\(setViewport\(spaceFromAnchors\(set\), currentViewport\(\)\)\)\s*\n\s*ioUpdate\(\(p\) => \(\{ \.\.\.p, dmMount: set\.dmMount \}\)\)/.test(provider))
  check('it can be reverted like any apply', /applyBuiltin: \(name\) => \{[\s\S]*?setUndoCode\(serialize\(space\)\)/.test(provider))
  check('the one marked current is the one whose DM mount is in use', /current: b\.dmMount === mount/.test(provider))
  const editor = read('ui/LayoutEditor.tsx')
  check('the layout editor lists the built-ins apart from saved presets', /<optgroup label="Built in">/.test(editor) && /value=\{BUILTIN \+ b\.name\}/.test(editor))
  check('and applies them as built-ins', /presets\.applyBuiltin\(builtin\)/.test(editor))
}

console.log(failures ? `\n${failures} FAILED` : '\nanchors: all ok')
if (failures) process.exit(1)
