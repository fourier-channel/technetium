// Swipe between the panels of a phone (ui/panelSwipe.ts; Developer,
// 2026-12-02).
//
// The claims: a swipe moves one step along Rooms | chat | Members and never
// past an end; it never takes a gesture that belongs to what is under the
// finger (a carousel, a sideways scroller, a field, a slider); a mostly-down
// move is a scroll and stays one; a short or slow move carries nowhere; only
// a finger or a pen swipes, never a mouse.
import {
  SWIPE_DISTANCE_PX,
  SWIPE_SLOP,
  classifySwipe,
  claimsSideways,
  swipeAction,
  swipePointer,
  swipeRelease,
  type ClaimNode,
  type PhoneView,
  type SwipeDir,
} from '../src/ui/panelSwipe.ts'
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('== swipeAction: one step along Rooms | chat | Members')
check('chat, finger right: the room list comes in', swipeAction('main', 'right') === 'openSidebar')
check('chat, finger left: the member list comes in', swipeAction('main', 'left') === 'openMembers')
check('room list, finger left: back to the chat', swipeAction('sidebar', 'left') === 'closeSidebar')
check('room list, finger right: nothing (left end)', swipeAction('sidebar', 'right') === null)
check('member list, finger right: back to the chat', swipeAction('members', 'right') === 'closeMembers')
check('member list, finger left: nothing (right end)', swipeAction('members', 'left') === null)
check('thread, finger right: back to the chat', swipeAction('thread', 'right') === 'closeThread')
check('thread, finger left: nothing', swipeAction('thread', 'left') === null)
check('anything else: nothing either way', swipeAction('other', 'left') === null && swipeAction('other', 'right') === null)
{
  // A swipe there and back is the identity: whatever opens, the opposite
  // finger closes it from where it lands.
  const lands: Record<string, PhoneView> = { openSidebar: 'sidebar', openMembers: 'members' }
  const back: Record<string, string> = { openSidebar: 'closeSidebar', openMembers: 'closeMembers' }
  let ok = true
  for (const d of ['left', 'right'] as SwipeDir[]) {
    const a = swipeAction('main', d)!
    const rev: SwipeDir = d === 'left' ? 'right' : 'left'
    if (swipeAction(lands[a], rev) !== back[a]) ok = false
    if (swipeAction(lands[a], d) !== null) ok = false
  }
  check('every open is undone by the opposite swipe, and the same swipe again does nothing', ok)
}

console.log('== classifySwipe: decided past the slop, sideways only when clearly sideways')
check('inside the slop is pending', classifySwipe(SWIPE_SLOP - 1, SWIPE_SLOP - 1) === 'pending')
check('straight across is a swipe', classifySwipe(SWIPE_SLOP, 0) === 'swipe' && classifySwipe(-SWIPE_SLOP, 0) === 'swipe')
check('straight down is a scroll', classifySwipe(0, SWIPE_SLOP) === 'scroll' && classifySwipe(0, -40) === 'scroll')
check('a diagonal is a scroll', classifySwipe(30, 30) === 'scroll' && classifySwipe(-30, 25) === 'scroll')
check('a mostly-across move is a swipe', classifySwipe(40, 20) === 'swipe')
check('NaN is a scroll, never a swipe', classifySwipe(NaN, 0) === 'scroll' && classifySwipe(40, Infinity) === 'scroll')
{
  let ok = true
  for (let dx = -60; dx <= 60; dx += 3) for (let dy = -60; dy <= 60; dy += 3) {
    const p = classifySwipe(dx, dy)
    if (p === 'swipe' && Math.abs(dx) <= 1.5 * Math.abs(dy)) ok = false
    if (p === 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE_SLOP) ok = false
    if (p !== 'pending' && Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_SLOP) ok = false
  }
  check('over a grid: a swipe is never steeper than 1.5:1 and the slop is exact', ok)
}

console.log('== swipeRelease: far enough or quick enough')
check('a short slow move carries nowhere', swipeRelease(30, 600, 390) === null)
check('the full distance carries', swipeRelease(SWIPE_DISTANCE_PX, 2000, 390) === 'right' && swipeRelease(-SWIPE_DISTANCE_PX, 2000, 390) === 'left')
check('on a narrow screen a quarter of it is enough', swipeRelease(60, 2000, 240) === 'right')
check('a flick carries short of the distance', swipeRelease(40, 60, 390) === 'right')
check('a flick inside twice the slop does not', swipeRelease(2 * SWIPE_SLOP - 1, 5, 390) === null)
check('inside the slop nothing carries', swipeRelease(SWIPE_SLOP - 1, 1, 390) === null)
check('NaN carries nowhere', swipeRelease(NaN, 100, 390) === null)
check('an unknown width asks the full distance, never a free pass', swipeRelease(20, 2000, 0) === null && swipeRelease(20, 2000, NaN) === null && swipeRelease(SWIPE_DISTANCE_PX, 2000, 0) === 'right')
{
  let ok = true
  for (let dx = -200; dx <= 200; dx += 5) {
    const r = swipeRelease(dx, 1000, 390)
    if (r === 'right' && dx <= 0) ok = false
    if (r === 'left' && dx >= 0) ok = false
  }
  check('the direction is always the sign of the move', ok)
}

console.log('== swipePointer: a finger or a pen, never a mouse')
check('touch and pen swipe', swipePointer('touch') && swipePointer('pen'))
check('mouse and unknown do not', !swipePointer('mouse') && !swipePointer('') && !swipePointer('TOUCH'))

console.log('== claimsSideways: what is under the finger keeps its gesture')
type N = ClaimNode & { attrs: Record<string, string> }
const node = (tagName: string, parent: N | null, o: Partial<N> = {}): N => ({
  tagName, parentElement: parent, attrs: {}, scrollWidth: 100, clientWidth: 100,
  getAttribute(n: string) { return (this as N).attrs[n] ?? null },
  ...o,
})
const ox = (m: Map<ClaimNode, string>) => (el: ClaimNode) => m.get(el) ?? 'visible'
const root = node('DIV', null)
const main = node('MAIN', root)
const text = node('P', main)
check('plain text in the chat does not claim', !claimsSideways(text, root, ox(new Map())))
check('a text field claims', claimsSideways(node('INPUT', main), root, ox(new Map())))
check('a textarea and a select claim', claimsSideways(node('textarea', main), root, ox(new Map())) && claimsSideways(node('SELECT', main), root, ox(new Map())))
check('contenteditable claims', claimsSideways(node('DIV', main, { isContentEditable: true }), root, ox(new Map())))
check('data-swipe="off" claims for everything inside it', (() => {
  const off = node('ASIDE', main, { attrs: { 'data-swipe': 'off' } })
  return claimsSideways(node('SPAN', node('DIV', off)), root, ox(new Map()))
})())
check('the thread carousel claims', claimsSideways(node('SPAN', node('ASIDE', main, { classList: { contains: (c) => c === 'tc-carousel' } })), root, ox(new Map())))
check('a slider claims', claimsSideways(node('DIV', main, { attrs: { role: 'slider' } }), root, ox(new Map())))
check('a divider claims', claimsSideways(node('DIV', main, { attrs: { role: 'separator' } }), root, ox(new Map())))
{
  const pre = node('PRE', main, { scrollWidth: 600, clientWidth: 300 })
  const code = node('CODE', pre)
  check('a sideways scroller that overflows claims', claimsSideways(code, root, ox(new Map([[pre, 'auto']]))))
  check('... and with overflow-x scroll', claimsSideways(code, root, ox(new Map([[pre, 'scroll']]))))
  check('an overflowing box that clips does not', !claimsSideways(code, root, ox(new Map([[pre, 'hidden']]))))
  const fits = node('PRE', main, { scrollWidth: 300, clientWidth: 300 })
  check('a scroller with nothing to scroll does not', !claimsSideways(node('CODE', fits), root, ox(new Map([[fits, 'auto']]))))
}
check('the walk stops at the root: what is above it never claims', (() => {
  const above = node('INPUT', null)
  const r = node('DIV', above)
  return !claimsSideways(node('P', r), r, ox(new Map()))
})())
check('no start, no claim', !claimsSideways(null, root, ox(new Map())))
check('the frame claims: its gestures are the booru\'s', claimsSideways(node('IFRAME', main), root, ox(new Map())))

console.log('== wiring: the shell yields only vertical pan; the gutter is the tab')
{
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  check('the shell under swipe gives the browser vertical pan and zoom only', /\[data-swipe='on'\][^{]*\{[^}]*touch-action:\s*pan-y pinch-zoom/.test(css))
  check('a code block and the field rows keep their own sideways pan', /:is\(pre, \.tc-qq-roots, \[data-swipe='off'\]\) \* \{ touch-action: auto; \}/.test(css))
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const hook = readFileSync(new URL('../src/ui/usePanelSwipe.ts', import.meta.url), 'utf8')
  check('App wires the hook, and the hook the decisions, not a second copy of them', /usePanelSwipe\(/.test(app) && /from '\.\/panelSwipe'/.test(hook) && /claimsSideways\(/.test(hook) && /swipeRelease\(/.test(hook))
  check('capture is taken on a move, never on pointerdown (G-bf01)', (() => {
    const down = hook.slice(hook.indexOf('onPointerDown: ('), hook.indexOf('onPointerMove: ('))
    const move = hook.slice(hook.indexOf('onPointerMove: ('), hook.indexOf('onPointerUp: ('))
    return !/setPointerCapture/.test(down) && /setPointerCapture/.test(move)
  })())
  check('a selection being made stops a swipe, at the touch and at the read', /if \(selecting\(\)\) return/.test(hook) && /phase === 'scroll' \|\| selecting\(\)/.test(hook))
  // D-tc01: the gutter a phone's chat keeps is the closed sideways tab's
  // width, for a mouse and under a coarse pointer, read from both rules.
  const px = (re: RegExp) => Number(re.exec(css)?.[1] ?? NaN)
  const tabFine = px(/\.tc-pulltab\[data-pull='left'\], \.tc-pulltab\[data-pull='right'\] \{\s*top: 50%; transform: translateY\(-50%\);\s*width: (\d+)px/)
  const tabCoarse = px(/@media \(pointer: coarse\) \{\s*\.tc-pulltab\[data-pull='left'\], \.tc-pulltab\[data-pull='right'\] \{ width: (\d+)px/)
  const gutFine = px(/\.tc-main\[data-gutter='tabs'\] \{ margin-inline: (\d+)px; \}\n\.tc-main\[data-gutter='swipe'\]/)
  const coarseBlock = css.slice(css.indexOf('@media (pointer: coarse) {\n  .tc-pulltab'))
  const gc = Number(/\.tc-main\[data-gutter='tabs'\] \{ margin-inline: (\d+)px; \}/.exec(coarseBlock)?.[1] ?? NaN)
  check('the gutter is the closed tab\'s width, mouse and touch', tabFine > 0 && tabFine === gutFine && tabCoarse > 0 && tabCoarse === gc, { tabFine, gutFine, tabCoarse, gc })
  // A desktop's fold tabs point out, at a list that may be narrower than
  // their words; their tips open toward the middle (Chromium, 1280).
  check('a fold tab\'s tip opens toward the middle, never past the screen\'s edge',
    /\[data-target\$='-fold'\]\[data-pull='right'\] \.tc-pulltab-tip \{[^}]*right: 100%/.test(css)
    && /\[data-target\$='-fold'\]\[data-pull='left'\] \.tc-pulltab-tip \{[^}]*left: 100%/.test(css)
    && /target="sidebar-fold"/.test(app) && /target="members-fold"/.test(app))
  const nav = readFileSync(new URL('../src/ui/NavTree.tsx', import.meta.url), 'utf8')
  // The volume row left the room list for the dock (board #1647): its slider
  // overlays the dock and takes no room, so no row here is left to fold.
  check('the room list draws no volume row: the dock owns the volume', !/type="range"|tc-volume/.test(nav))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
