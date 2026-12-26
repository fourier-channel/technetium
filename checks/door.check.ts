// The closed door and the sign-in in a panel (canon docs/design/TC_LANDING.md;
// board #2258, #2269). Every filter on what crosses between the panel's frame
// and the landing is proven by refusal, each refusal beside a control that is
// accepted, so a filter that refuses everything fails here too.
import { readFileSync } from 'node:fs'
import {
  CALLBACK_MESSAGE_SOURCE,
  MAS_MESSAGE_SOURCE,
  MAS_PAGES,
  callbackFrom,
  callbackMessage,
  callbackToHand,
  masPageFrom,
  masStepFrom,
  originOf,
  readCallback,
} from '../src/client/framedSignIn.ts'
import { doorEnabledFrom } from '../src/client/doorMode.ts'
import {
  DOOR_CENTRE_MS,
  DOOR_INIT,
  DOOR_LATCH_MS,
  DOOR_MOTION_MS,
  DOOR_OPEN_MS,
  DOOR_WING_MS,
  KEYS_RESIDUE,
  KEYS_SENTENCE,
  backdropRects,
  doorLeaves,
  doorPhase,
  doorSeam,
  doorStep,
  doorView,
  fourierKeyFor,
  PASS_THROUGH_STEPS,
  wingTravel,
  type DoorState,
  keysLabel,
  keysTitle,
  keysFlickerDelay,
  KEYS_FLICKER_MS,
  PAGE_HEADING,
} from '../src/ui/door.ts'
import { FOURIER_LINES } from '../src/onboarding/fourierLines.ts'
import { CRYPTO_LOAD_IDLE } from '../src/client/cryptoProgress.ts'
import { ANCHOR_RECTS } from '../src/ui/anchors.ts'
import type { ClientStatus } from '../src/client/clientContextValue.ts'

const leavesOf = (id: string) => doorLeaves().find((l) => l.id === id)!

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const MAS = 'https://auth.example.test'
const TC = 'https://tc.example.test'
const frame = { name: 'the panel frame' }
const other = { name: 'some other window' }

console.log('== MAS page names: only from MAS, only from the panel, only the five (#2303)')
{
  const good = { origin: MAS, source: frame, data: { source: MAS_MESSAGE_SOURCE, page: 'login' } }
  check('control: MAS, the panel, a known page is accepted', masPageFrom(good, frame, MAS) === 'login')
  check('every one of the five names is accepted, "other" included', MAS_PAGES.length === 5 && MAS_PAGES.includes('other') &&
    MAS_PAGES.every((p) => masPageFrom({ ...good, data: { source: MAS_MESSAGE_SOURCE, page: p } }, frame, MAS) === p))
  check('another origin is refused', masPageFrom({ ...good, origin: 'https://evil.example.test' }, frame, MAS) === null)
  check('our own origin is refused (only MAS speaks for MAS)', masPageFrom({ ...good, origin: TC }, frame, MAS) === null)
  check('another window is refused', masPageFrom({ ...good, source: other }, frame, MAS) === null)
  check('no panel yet: refused', masPageFrom(good, null, MAS) === null)
  check('no MAS origin known yet: refused', masPageFrom(good, frame, null) === null)
  check('a wrong source tag is refused', masPageFrom({ ...good, data: { source: 'x', page: 'login' } }, frame, MAS) === null)
  check('an unknown page is refused', masPageFrom({ ...good, data: { source: MAS_MESSAGE_SOURCE, page: 'password' } }, frame, MAS) === null)
  check('a string, an array, null are refused',
    [JSON.stringify(good.data), [good.data], null].every((d) => masPageFrom({ ...good, data: d }, frame, MAS) === null))
  check('every page has a heading', MAS_PAGES.every((p) => typeof PAGE_HEADING[p] === 'string' && PAGE_HEADING[p].length > 0))
}

console.log('== the frame\'s return: only our origin, only the panel, only the callback shape')
{
  const cb = { kind: 'code' as const, code: 'C0DE', state: 'ST4TE' }
  const good = { origin: TC, source: frame, data: callbackMessage(cb) }
  check('control: the round trip of a code', JSON.stringify(callbackFrom(good, frame, TC)) === JSON.stringify(cb))
  const err = { kind: 'error' as const, state: 'S', error: 'access_denied' }
  check('control: the round trip of an error', JSON.stringify(callbackFrom({ ...good, data: callbackMessage(err) }, frame, TC)) === JSON.stringify(err))
  check('MAS\'s origin is refused (the code comes only through our callback)', callbackFrom({ ...good, origin: MAS }, frame, TC) === null)
  check('another window of our own origin is refused', callbackFrom({ ...good, source: other }, frame, TC) === null)
  check('a wrong source tag is refused', callbackFrom({ ...good, data: { ...good.data, source: 'x' } }, frame, TC) === null)
  check('a missing state is refused', callbackFrom({ ...good, data: { source: CALLBACK_MESSAGE_SOURCE, kind: 'code', code: 'C' } }, frame, TC) === null)
  check('an empty code is refused', callbackFrom({ ...good, data: { ...good.data, code: '' } }, frame, TC) === null)
  check('an unknown kind is refused', callbackFrom({ ...good, data: { ...good.data, kind: 'token' } }, frame, TC) === null)
}

console.log('== who hands a callback up: framed, same-origin parent, a callback in the address')
{
  const q = '?code=C&state=S'
  check('control: framed under our own origin hands it up', callbackToHand(q, TC, true, TC)?.kind === 'code')
  check('not framed: the full-page flow keeps it', callbackToHand(q, TC, false, null) === null)
  check('a cross-origin parent (unreadable) is never handed anything', callbackToHand(q, TC, true, null) === null)
  check('a parent of another origin is never handed anything', callbackToHand(q, TC, true, MAS) === null)
  check('framed with no callback: nothing to hand', callbackToHand('', TC, true, TC) === null)
  check('an error return is handed up too', readCallback('?error=access_denied&state=S')?.kind === 'error')
  check('no state, no callback', readCallback('?code=C') === null)
  check('originOf reads an https URL and refuses the rest',
    originOf('https://auth.example.test/authorize?x=1') === MAS && originOf('javascript:alert(1)') === null && originOf('') === null)
}

console.log('== held: the build flag, the dev default, the opt-in; closed on anything else')
{
  const yes = { read: () => '1' }
  const no = { read: () => null }
  const throws = { read: (): string | null => { throw new Error('denied') } }
  check('VITE_TC_DOOR=1 turns it on', doorEnabledFrom({ flag: '1' }, no))
  check('a dev server has it', doorEnabledFrom({ dev: true }, no))
  check('the opt-in turns it on', doorEnabledFrom({}, yes))
  check('nothing set: off', !doorEnabledFrom({}, no))
  check('"0", "true", 1 are not "1"', [ '0', 'true', 1, true ].every((f) => !doorEnabledFrom({ flag: f }, no)))
  check('a store that throws: off', !doorEnabledFrom({}, throws))
  check('no store: off', !doorEnabledFrom({}, null))
}

console.log('== when the door is up')
{
  check('signed out, shown: closed', doorPhase(true, true, 'awaiting_login', false) === 'closed')
  check('signing in, no client yet: still closed', doorPhase(true, true, 'starting', false) === 'closed' && doorPhase(true, true, 'syncing', false) === 'closed')
  check('the client is up: opening', doorPhase(true, true, 'syncing', true) === 'opening' && doorPhase(true, true, 'ready', true) === 'opening')
  check('an error screen is never covered', doorPhase(true, true, 'error', false) === 'none')
  check('off: never', doorPhase(false, true, 'awaiting_login', false) === 'none')
  check('a door not yet shown is never up', doorPhase(true, false, 'ready', true) === 'none')
  check('before sign-in the encryption box adds no status line to its sentence (board post 4225)', keysLabel(CRYPTO_LOAD_IDLE) === '')
  check('the door unmounts only after the last leaf has travelled',
    DOOR_MOTION_MS === DOOR_CENTRE_MS + DOOR_LATCH_MS + DOOR_WING_MS && DOOR_OPEN_MS > DOOR_MOTION_MS)
  const tr = wingTravel()
  check('each wing travels its side leaf\'s width, which carries the seated centre leaf clear too',
    tr.left === leavesOf('left').x1 - leavesOf('left').x0 && tr.right === leavesOf('right').x1 - leavesOf('right').x0
      // seated: the centre leaf's right edge sits at the side leaf's inner edge;
      // after the wing's travel that edge is at or past the screen's edge.
      && leavesOf('left').x1 - tr.left <= 0 && leavesOf('right').x0 + tr.right >= 1, tr)
  const leaves = doorLeaves()
  const contiguous = leaves.every((l, i) => l.x1 > l.x0 && (i === 0 || Math.abs(leaves[i - 1].x1 - l.x0) < 1e-9))
  check('four leaves, edge to edge, over the room list, the two halves of the main column, the member list',
    leaves.length === 4 && contiguous && leaves[0].x0 === 0 && leaves[3].x1 === 1
      && leaves[1].x1 === doorSeam() && Math.abs(doorSeam() - (ANCHOR_RECTS.chat.x0 + ANCHOR_RECTS.chat.x1) / 2) < 1e-9, leaves)
  const title = keysTitle()
  check('the keys title before loading is the whole sentence', title.map((c) => c.ch).join('') === KEYS_SENTENCE)
  check('what stays spells the residue, in order', title.filter((c) => c.keep && c.ch !== ' ').map((c) => c.ch).join('') === KEYS_RESIDUE.replace(/ /g, ''))
  check('the residue is taken word by word: Argh from Alright, the from then',
    title.slice(0, 7).filter((c) => c.keep).map((c) => c.ch).join('') === 'Argh' && title.slice(8, 12).filter((c) => c.keep).map((c) => c.ch).join('') === 'the')
  check('the comma and the full stop go', title.filter((c) => /[,.]/.test(c.ch)).every((c) => !c.keep))
  {
    // Board post 3794: a box that mounts with the module in place says it is
    // installed under the whole sentence, and every state has one height.
    // The frame's styles are shared with the recovery card (arrivalFrame.ts).
    const ka = read('onboarding/KeysArrival.tsx') + read('onboarding/arrivalFrame.ts')
    check('a keys box that mounts ready keeps the whole title and says the module is installed',
      /const \[installed\] = useState\(state\.phase === 'ready'\)/.test(ka)
        && /const whole = idle \|\| installed/.test(ka)
        && /data-keys-gone=\{!whole && !c\.keep/.test(ka)
        && /installed: 'vodozemac is installed\. It encrypts your private chats\.'/.test(ka))
    check('the keys body lays every state in one grid cell, only the current one visible',
      /KEYS_BODIES\.map\(/.test(ka) && /gridArea: '1 \/ 1'/.test(ka) && /display: 'grid',\s*margin: '0 0 1\.25rem'/.test(ka)
        && /visibility: k === shown \? 'visible' : 'hidden'/.test(ka))
  }
  const rects = backdropRects()
  check('the dim shell is the shipped layout\'s open panes (anchors.ts, stated once)',
    rects.length === 3 && rects[0] === ANCHOR_RECTS.left && rects[1] === ANCHOR_RECTS.chat && rects[2] === ANCHOR_RECTS.right)
}

console.log('== every sign-out brings the door back (#2594)')
{
  // Walk ClientContext's statuses as a page load sees them, and the two
  // timers DoorHost runs, and say what is drawn after each.
  type Step = ClientStatus | 'opened' | 'closed'
  function walk(steps: Step[]): string[] {
    let s: DoorState = DOOR_INIT
    const seen: string[] = []
    for (const st of steps) {
      if (st === 'opened' || st === 'closed') s = doorStep(s, { type: st })
      else s = doorStep(s, { type: 'status', status: st, hasClient: st === 'ready' || st === 'syncing' })
      seen.push(doorView(true, s))
    }
    return seen
  }
  const signIn: Step[] = ['syncing', 'ready', 'opened']
  // Page loads signed out; sign in; log out; sign in; log out.
  const twice = walk(['awaiting_login', ...signIn, 'awaiting_login', 'closed', ...signIn, 'awaiting_login', 'closed'])
  check('loaded signed out, the door stands closed, no closing motion', twice[0] === 'closed', twice)
  check('signing in opens it, then it is gone', twice[2] === 'opening' && twice[3] === 'none', twice)
  check('the first log out closes it over the app, then it stands', twice[4] === 'closing' && twice[5] === 'closed', twice)
  check('the second sign-in opens it again, then it is gone', twice[7] === 'opening' && twice[8] === 'none', twice)
  check('the SECOND log out closes it again, never the bare backdrop', twice[9] === 'closing' && twice[10] === 'closed', twice)
  // A session that resumed: no door; log out twice, with a sign-in between.
  const resumed = walk(['syncing', 'ready', 'awaiting_login', 'closed', ...signIn, 'awaiting_login', 'closed'])
  check('a resumed session never sees a door it did not close', resumed[0] === 'none' && resumed[1] === 'none', resumed)
  check('its first log out closes the door', resumed[2] === 'closing' && resumed[3] === 'closed', resumed)
  check('and its second', resumed[7] === 'closing' && resumed[8] === 'closed', resumed)
  // Five round trips: the door is back after every one.
  const many: Step[] = ['awaiting_login']
  for (let i = 0; i < 5; i++) many.push(...signIn, 'awaiting_login', 'closed')
  const m = walk(many)
  check('five round trips, the door is back after each', m.filter((v) => v === 'closed').length === 6 && m.filter((v) => v === 'closing').length === 5, m)
  check('a timer from a motion already over changes nothing',
    walk(['awaiting_login', 'closed', 'opened']).every((v) => v === 'closed'))
  check('off: never', (() => { let s: DoorState = DOOR_INIT; s = doorStep(s, { type: 'status', status: 'awaiting_login', hasClient: false }); return doorView(false, s) === 'none' })())
}

console.log('== the stylesheet and the wiring')
{
  const css = read('onboarding/door.css')
  // #3613: the login form fits and nothing pressable sits under the dock.
  // The live half is tools/probe/door-fit.mjs (frame and dock rectangles per
  // size and corner); this pins the rules that half measured.
  {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const panels = bare.match(/(?:^|\n)\.tc-door-panels \{([^}]*)\}/)?.[1] ?? ''
    check('the door column is centred by arithmetic, never a transform (a transform makes it the fixed dock\'s containing block)',
      panels !== '' && !/\btransform\s*:/.test(panels) && /left:\s*calc\([^;]*--tc-door-column/.test(panels), panels)
    check('no bare left: 50% centring left anywhere in the door',
      !/left:\s*50%\s*;/.test(bare))
    for (const corner of ['bottom', 'top']) {
      const rule = bare.match(new RegExp(`html\\[data-fourier-dock-corner\\^='${corner}'\\] \\.tc-door-panels \\{([^}]*)\\}`))?.[1] ?? ''
      // Board post 3712: Firefox's first frame publishes the dock 1px short,
      // so the reserve never goes below the dock's 28px whatever it reads.
      const reserve = rule.match(new RegExp(`${corner}:\\s*calc\\(max\\(var\\(--fourier-dock-h,\\s*(\\d+)px\\),\\s*(\\d+)px\\)\\s*\\+\\s*(\\d+)px`))
      check(`a dock in a ${corner} corner pulls the column's ${corner} edge clear of it, never less than a 28px dock plus a gap`,
        reserve !== null && +reserve[1] >= 28 && +reserve[2] >= 28 && +reserve[3] > 0, rule)
    }
    // Board post 3712: the frame is the form's height. MAS's login page is
    // 441px tall at the desktop frame's width and 464px at a 390px phone's
    // (tools/probe/door-fit.mjs, which also fails when the frame's page
    // scrolls), and the frame's 1px border takes 2px of the box.
    const frameH = [...bare.matchAll(/--tc-door-frame-h:\s*(\d+)px/g)].map((m) => +m[1])
    check('the frame box holds MAS\'s whole login page, desktop (441 + 2) and phone (464 + 2)',
      frameH.length === 2 && frameH[0] >= 443 && frameH[1] >= 466, frameH)
    check('the frame\'s box is held at that height whatever the frame is doing',
      /\.tc-door-slot \{[^}]*flex: none;[^}]*height: var\(--tc-door-frame-h\);/.test(bare))
    // No page yet, the login form, a failed try and the session-ended page a
    // Log out passes through are one layout: only consent has rules of its own.
    const pageRules = [...bare.matchAll(/data-page(?:='([a-z]+)')?\]/g)].map((m) => m[1] ?? 'none')
    check('no layout rule keys on a page other than consent (the window\'s height alone decides)',
      pageRules.length > 0 && pageRules.every((p) => p === 'consent'), pageRules)
    check('the encryption box is off unless a height query has room for it whole',
      /\.tc-door-panel\[data-panel='keys'\] \{[^}]*display: none;/.test(bare)
        && /@media \(min-width: 761px\) and \(min-height: \d+px\), \(max-width: 760px\) and \(min-height: \d+px\) \{\s*\.tc-door-panel\[data-panel='keys'\] \{ display: block; \}/.test(bare))
    const keysAt = bare.match(/@media \(min-width: 761px\) and \(min-height: (\d+)px\), \(max-width: 760px\) and \(min-height: (\d+)px\) \{/)
    const besideAt = bare.match(/@media \(min-width: 761px\) and \(min-height: (\d+)px\) and \(max-height: (\d+)px\),\s*\(max-width: 760px\) and \(min-height: (\d+)px\) and \(max-height: (\d+)px\)/)
    check('Fourier stands aside for the encryption box from the very height it appears (D-tc01)',
      !!keysAt && !!besideAt && keysAt[1] === besideAt[1] && keysAt[2] === besideAt[3], [keysAt?.slice(1), besideAt?.slice(1)])
    // Board post 4225: where the window has room for the box on the login
    // page it keeps it on every MAS page, consent included, in the same place.
    check('no rule hides the encryption box on consent',
      !/data-page='consent'\][^{]*data-panel='keys'\][^{]*\{[^}]*display: none/.test(bare))
    const consentAt = [...bare.matchAll(/@media \(min-width: 761px\) and \(min-height: (\d+)px\), \(max-width: 760px\) and \(min-height: (\d+)px\) \{\s*\.tc-door-panels\[data-page='consent'\]/g)]
    check('consent makes its room for the box from the very height the box appears (D-tc01)',
      !!keysAt && consentAt.length === 1 && consentAt[0][1] === keysAt[1] && consentAt[0][2] === keysAt[2], [keysAt?.slice(1), consentAt.map((m) => m.slice(1))])
    // A centred column moved the box 20px on consent, because Fourier's line
    // there is shorter: where the box shows, the column stands on its foot.
    // Without the box her area still shows above the frame from the height the
    // short-screen rule stops hiding it, and her line on MAS's error page is
    // shorter than on login (95px at 390x949, 17px at 761x812, door-pages.mjs):
    // the column stands on its foot from that height, which covers the box's.
    const footAt = [...bare.matchAll(/@media \(min-width: 761px\) and \(min-height: (\d+)px\), \(max-width: 760px\) and \(min-height: (\d+)px\) \{\s*\.tc-door-panels \{ justify-content: safe flex-end; \}/g)]
    const shortAt = bare.match(/@media \(max-width: 760px\) and \(max-height: (\d+)px\), \(min-width: 761px\) and \(max-height: (\d+)px\) \{\s*\.tc-door-panels:not\(\[data-page='consent'\]\) \{ padding-top/)
    check('the column stands on its foot from the very height Fourier\'s area appears, so her line never moves the frame (D-tc01)',
      !!shortAt && footAt.length === 1 && +footAt[0][1] === +shortAt[2] + 1 && +footAt[0][2] === +shortAt[1] + 1,
      [shortAt?.slice(1), footAt.map((m) => m.slice(1))])
    check('the box\'s heights are inside the foot rule\'s, so the box never moves either',
      !!keysAt && footAt.length === 1 && +footAt[0][1] <= +keysAt[1] && +footAt[0][2] <= +keysAt[2], [keysAt?.slice(1), footAt.map((m) => m.slice(1))])
  }
  // Every rule that sets an animation is an opening or closing rule, or the
  // reduced-motion rule that sets none: nothing moves at idle.
  const animRules = [...css.matchAll(/([^{}]+)\{[^{}]*\banimation\s*:([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), val: m[2].trim() }))
  const idleAnim = animRules.filter((r) => !/^none;?$/.test(r.val)
    && !r.sel.split(',').every((one) => one.includes("[data-opening='true']") || one.includes("[data-closing='true']")))
  check('nothing in the door animates at idle: every animation rule is an opening or closing rule',
    animRules.length >= 12 && idleAnim.length === 0, idleAnim.map((r) => r.sel))
  check('no infinite animation of any kind', !/infinite/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
  // Each keyframe set moves by transform, the latches by opacity too, and
  // nothing else (memory infinite-animations-cost-a-core; compositor only).
  const frames = [...css.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
  const props = frames.flatMap((m) => [...m[2].matchAll(/([a-z-]+)\s*:/g)].map((p) => `${m[1]}:${p[1]}`))
  const stray = props.filter((p) => !/:(transform|opacity)$/.test(p))
  check('the motion\'s keyframes move by transform and opacity only', frames.length === 6 && props.length > 0 && stray.length === 0, stray)
  check('closing is the opening\'s keyframes played backwards',
    (css.match(/\[data-closing='true'\][^{]*\{\s*animation: [^;]*\breverse both;/g) ?? []).length === 6
      && (css.match(/\[data-opening='true'\][^{]*\{\s*animation: [^;]*\bboth;/g) ?? []).length === 6)
  // A no-gap seat: the centre leaf travels exactly its own width, so its edge
  // meets the side leaf's inner edge; nothing overshoots.
  check('a centre leaf seats exactly, no overshoot', /@keyframes tc-door-seat-left \{\s*from \{ transform: translateX\(0\); \}\s*to \{ transform: translateX\(-100%\); \}\s*\}/.test(css)
    && /@keyframes tc-door-seat-right \{\s*from \{ transform: translateX\(0\); \}\s*to \{ transform: translateX\(100%\); \}\s*\}/.test(css))
  check('a wing travels the distance ui/door.ts gives it (D-tc01)', /translateX\(var\(--tc-door-wing-left/.test(css) && /translateX\(var\(--tc-door-wing-right/.test(css))
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  check('reduced motion gives the finished state at once: no motion either way, an opened door unseen',
    /\.tc-door\[data-opening\]\[data-closing\] \.tc-door-wing\[data-wing\],\s*\.tc-door\[data-opening\]\[data-closing\] \.tc-door-leaf\[data-leaf\],\s*\.tc-door\[data-opening\]\[data-closing\] \.tc-door-leaf\[data-leaf\] \.tc-door-latch span \{ animation: none; \}/.test(reduced)
      && /\.tc-door\[data-opening='true'\] \.tc-door-wing\[data-wing\] \{ visibility: hidden; \}/.test(reduced))
  check('the centre leaves travel beneath the side leaves',
    /\[data-leaf='centre-left'\],\s*\.tc-door-leaf\[data-leaf='centre-right'\] \{ z-index: 1; \}/.test(css)
      && /\[data-leaf='left'\],\s*\.tc-door-leaf\[data-leaf='right'\] \{ z-index: 2;/.test(css))
  // Board post 3712: the sign-in panel is as tall as the form needs, never
  // what the column has left, and the frame fills the box held for it.
  const signin = css.match(/\.tc-door-panel\[data-panel='signin'\] \{[^}]*\}/)?.[0] ?? ''
  check('the sign-in panel is as tall as its contents, not what the column leaves',
    signin !== '' && !/flex:/.test(signin.replace(/\/\*[\s\S]*?\*\//g, '')) && !/[^-]height:/.test(signin)
    && /\.tc-door-frame \{[^}]*flex: 1 1 auto;/.test(css) && !/\.tc-door-frame \{[^}]*[^-]height:/.test(css), signin)
  const doorTsx = read('onboarding/Door.tsx')
  check('the frame\'s box is drawn from the first paint, before its address is known',
    /<div className="tc-door-slot">[\s\S]*\{url && step !== 'failed' && \([\s\S]*className="tc-door-frame"[\s\S]*<\/div>\s*<\/PanelBody>/.test(doorTsx))
  check('she says the login page\'s lines from the first paint, not an intro the page replaces',
    /const FIRST: Speech = \{ key: 'login', lines: FOURIER_LINES\.login \}/.test(doorTsx) && /useState<Speech>\(FIRST\)/.test(doorTsx))
  const fourier = css.match(/\.tc-door-fourier \{[^}]*\}/)?.[0] ?? ''
  check('Fourier\'s area is as tall as what she says, giving up whole lines to a short window',
    /flex: 0 1 auto;/.test(fourier) && /min-height: 0;/.test(fourier), fourier)
  check('Fourier\'s area never scrolls; the newest line sits at the bottom and a cut line is not drawn (board post 3712)',
    /overflow: hidden;/.test(fourier) && !/overflow-y: auto/.test(fourier) && /justify-content: flex-end;/.test(fourier)
      && /\.fc-line\[data-fc-cut\] \{ visibility: hidden; \}/.test(read('onboarding/fourierSay.css'))
      && /setAttribute\('data-fc-cut', ''\)/.test(read('onboarding/FourierSay.tsx')), fourier)
  const say = read('onboarding/FourierSay.tsx')
  check('her run starts at the first line drawn, never through lines nobody can see (board post 3794)',
    /firstDrawn\.current = lines\.length - shown/.test(say)
      && /setSaid\(\(n\) => \(n === 0 \? Math\.min\(lines\.length, firstDrawn\.current \+ 1\) : n \+ 1\)\)/.test(say))
  check('each centre leaf carries a medallion recess, off on a phone (#2960)',
    /className="tc-door-medallion"/.test(read('onboarding/Door.tsx'))
      && /\[data-leaf='centre-left'\] \.tc-door-medallion \{/.test(css) && /\[data-leaf='centre-right'\] \.tc-door-medallion \{/.test(css)
      && /@media \(max-width: 760px\) \{[\s\S]*\.tc-door-medallion \{ display: none; \}/.test(css))
  check('above the crypto box\'s scrim', /\.tc-door \{[^}]*z-index: 9500;/.test(css))
  const door = read('onboarding/Door.tsx')
  check('each motion ends on a timer, never on transitionend (G-tc06)',
    /setTimeout\(\(\) => setDoor\(\(d\) => doorStep\(d, ev\)\), DOOR_OPEN_MS\)/.test(door) && !/transitionend|onTransitionEnd|animationend|onAnimationEnd/.test(door))
  check('DoorHost draws what doorStep and doorView decide, stepped from the live status',
    /doorStep\(door, \{ type: 'status', status, hasClient: !!client \}\)/.test(door) && /doorView\(on, stepped\)/.test(door))
  check('the stylesheet\'s timings and travel are set from ui/door.ts, once (D-tc01)',
    /'--tc-door-centre-ms': `\$\{DOOR_CENTRE_MS\}ms`/.test(door) && /'--tc-door-latch-ms': `\$\{DOOR_LATCH_MS\}ms`/.test(door)
      && /'--tc-door-wing-ms': `\$\{DOOR_WING_MS\}ms`/.test(door)
      && /'--tc-door-wing-left': `\$\{-wingTravel\(\)\.left \* 100\}%`/.test(door) && /'--tc-door-wing-right': `\$\{wingTravel\(\)\.right \* 100\}%`/.test(door))
  check('Fourier speaks once, in her area, keyed by the page so each page starts her run',
    /<FourierSay key=\{speech\.key\} lines=\{speech\.lines\} \/>/.test(door) && (door.match(/<FourierSay /g) ?? []).length === 1)
  check('the MAS origin is shown as text, with the way to its own window', /Signing in at <strong>\{host\}<\/strong>/.test(door) && /Open in its own window/.test(door))
  check('passkeys are delegated to the MAS origin only, both get and create (#2275)',
    /publickey-credentials-get \$\{masOrigin\}; publickey-credentials-create \$\{masOrigin\}/.test(door) && !/publickey-credentials-get \*/.test(door))
  check('no page name in time is said, not hidden', /FRAME_SHOW_TIMEOUT_MS/.test(door) && /could not be shown here/.test(door))
  check('messages go through the two filters and nothing else', /masPageFrom\(msg, panel, masOrigin\)/.test(door) && /callbackFrom\(msg, panel, window\.location\.origin\)/.test(door))
  const main = read('main.tsx')
  check('the framed callback hands up before any app mounts', /if \(!handleStepUpCallback\(\) && !handFramedCallback\(\)\)/.test(main))
  check('it posts to its own origin only, never "*"', /window\.parent\.postMessage\(callbackMessage\(cb\), window\.location\.origin\)/.test(main))
  const ctx = read('client/ClientContext.tsx')
  check('the panel and the full-page flow build ONE url (D-tc01)',
    (ctx.match(/await generateLoginUrl\(/g) ?? []).length === 1 && /const \{ url \} = await buildLoginUrl\(intent\)/.test(ctx) && /return buildLoginUrl\(intent\)/.test(ctx))
  check('the MAS origin comes from what MAS published, never a literal', /masOrigin: originOf\(authMetadata\.authorization_endpoint\)/.test(ctx))
}


console.log('== Fourier follows the page MAS shows (#2447)')
{
  check('a known step is her line', fourierKeyFor('register', 'register/steps/display_name', FOURIER_LINES) === 'register/steps/display_name')
  check('an unknown step falls back to the page\'s line', fourierKeyFor('register', 'register/nope', FOURIER_LINES) === 'register/index')
  check('no step: the page\'s line', fourierKeyFor('login', null, FOURIER_LINES) === 'login' && fourierKeyFor('consent', null, FOURIER_LINES) === 'consent')
  check('"other" keeps what she is saying', fourierKeyFor('other', null, FOURIER_LINES) === null)
  // Board post 3712: a Log out passes through the session-ended page on its
  // way to login; her lines there moved the column twice.
  check('the session-ended page a Log out passes through keeps what she is saying, though it has lines of its own',
    Object.hasOwn(FOURIER_LINES, 'account/logged_out') && fourierKeyFor('other', 'account/logged_out', FOURIER_LINES) === null)
  check('a pass-through step is only a step the frame leaves on its own', [...PASS_THROUGH_STEPS].join() === 'account/logged_out')
  check('an inherited name is never a line (__proto__, constructor)',
    fourierKeyFor('other', '__proto__', FOURIER_LINES) === null && fourierKeyFor('other', 'constructor', FOURIER_LINES) === null)
  check('every page\'s line exists', (['login', 'register', 'consent', 'error'] as const).every((p) => fourierKeyFor(p, null, FOURIER_LINES) !== null))
  check('a step is read only in its shape', masStepFrom({ step: 'register/steps/display_name' }) === 'register/steps/display_name'
    && masStepFrom({ step: '../x' }) === null && masStepFrom({ step: 'a//b' }) === null && masStepFrom({ step: 7 }) === null
    && masStepFrom({}) === null && masStepFrom('register') === null && masStepFrom({ step: 'x'.repeat(65) }) === null)
  // One copy of her words (D-tc01): the file is generated by synapse-deploy's
  // tools/mas-fourier-lines.py --tc, never hand-edited, and when synapse-deploy's
  // checkout is beside this one, every line is the MAS page's line, byte for byte.
  check('her lines are the generated copy, not hand-written (#2881)',
    /^\/\/ GENERATED by synapse-deploy tools\/mas-fourier-lines\.py --tc/.test(readFileSync(new URL('../src/onboarding/fourierLines.ts', import.meta.url), 'utf8')))
  let mas: string | null = null
  try { mas = readFileSync(new URL('../../synapse-deploy/mas/templates/components/fourier_lines.html', import.meta.url), 'utf8') } catch { mas = null }
  if (mas === null) console.log('  note: synapse-deploy is not beside this checkout; her copy was not compared')
  else {
    const theirs = Object.fromEntries([...mas.matchAll(/^\s*"pages\/([^"]+)\.html": (\[.*?\]),?$/gm)].map((m) => [m[1], JSON.parse(m[2]) as string[]]))
    const differ = Object.keys({ ...theirs, ...FOURIER_LINES }).filter((k) => JSON.stringify(theirs[k]) !== JSON.stringify(FOURIER_LINES[k]))
    check('her lines here are the MAS pages\' lines (D-tc01)', Object.keys(theirs).length > 10 && differ.length === 0, differ)
  }
}

console.log('== the switch can be seen to work: Show me the door (Developer, 2026-12-17)')
{
  const settings = readFileSync(new URL('../src/ui/SettingsDialog.tsx', import.meta.url), 'utf8')
  const door = readFileSync(new URL('../src/onboarding/Door.tsx', import.meta.url), 'utf8')
  const store = await import('../src/ui/doorPreview.ts')
  check('Settings offers Show me the door, wired to the preview store', /onClick=\{showDoorPreview\}[\s\S]{0,40}Show me the door/.test(settings))
  check('the switch says it shows only after you log out', /only after you log out/.test(settings) && /You see it after you log out, or now with Show me the door/.test(settings))
  check('signed in (view none), a preview mounts the door with no sign-in behind it',
    /if \(view === 'none'\) \{\s*if \(!preview\) return null\s*return \(\s*<Door[^>]*\n\s*preview\n[^>]*onOpen=/.test(door))
  check('a preview asks nothing of MAS and offers no purge',
    /preview \? <PreviewSignIn onOpen=\{onOpen\} \/> : <SignInPanel/.test(door) && /\{!preview && <SiteReset \/>\}/.test(door))
  check('a preview ends on a timer, never on transitionend (G-tc06)', /setTimeout\(\(\) => \{ setPreviewStage\('closing'\); endDoorPreview\(\) \}, DOOR_OPEN_MS\)/.test(door))
  check('a preview closes over the app first, as a log out does, on a timer',
    /useState<'closing' \| 'closed' \| 'keys' \| 'opening'>\('closing'\)/.test(door) && /if \(previewStage === 'closing' && preview\) \{\s*const t = setTimeout\(\(\) => setPreviewStage\('closed'\), DOOR_OPEN_MS\)/.test(door))
  check('a preview plays the keys before the leaves, on a timer', /setTimeout\(\(\) => setPreviewStage\('opening'\), KEYS_FLICKER_MS\)/.test(door)
    && /keysBeforeSignIn=\{previewStage === 'closed' \|\| previewStage === 'closing'\}/.test(door))
  check('the flicker\'s length covers its last letter', KEYS_FLICKER_MS >= Math.max(...keysTitle().map((_, i) => keysFlickerDelay(i))) + 640)
  check('the preview store starts off', typeof store.showDoorPreview === 'function' && typeof store.endDoorPreview === 'function')
}

console.log(failures ? `\n${failures} FAILED` : '\ndoor: all ok')
if (failures) process.exit(1)
