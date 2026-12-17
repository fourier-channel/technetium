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
  originOf,
  readCallback,
} from '../src/client/framedSignIn.ts'
import { doorEnabledFrom } from '../src/client/doorMode.ts'
import { backdropRects, doorPhase, doorShownBy, keysLabel, PAGE_HEADING } from '../src/ui/door.ts'
import { CRYPTO_LOAD_IDLE } from '../src/client/cryptoProgress.ts'
import { ANCHOR_RECTS } from '../src/ui/anchors.ts'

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
  check('a resumed session never sees a door it did not close',
    doorPhase(true, false, 'ready', true) === 'none' && !doorShownBy('starting') && doorShownBy('awaiting_login'))
  check('before sign-in the encryption box says when it installs, not "Waiting"', keysLabel(CRYPTO_LOAD_IDLE) === 'Installs when you sign in')
  const rects = backdropRects()
  check('the dim shell is the shipped layout\'s open panes (anchors.ts, stated once)',
    rects.length === 3 && rects[0] === ANCHOR_RECTS.left && rects[1] === ANCHOR_RECTS.chat && rects[2] === ANCHOR_RECTS.right)
}

console.log('== the stylesheet and the wiring')
{
  const css = read('onboarding/door.css')
  check('nothing in the door animates at idle: no animation of any kind', !/animation\s*:/.test(css) && !/@keyframes/.test(css))
  check('the one motion is the leaves\' transform', /\.tc-door-leaf \{[^}]*transition: transform /.test(css))
  check('reduced motion stops it', /@media \(prefers-reduced-motion: reduce\) \{\s*\.tc-door-leaf,\s*\.tc-door-panels,\s*\.tc-door-wave \{ transition: none; \}/.test(css))
  check('above the crypto box\'s scrim', /\.tc-door \{[^}]*z-index: 9500;/.test(css))
  const door = read('onboarding/Door.tsx')
  check('the door unmounts on a timer, never on transitionend (G-tc06)', /setTimeout\(\(\) => setGone\(true\), DOOR_OPEN_MS\)/.test(door) && !/transitionend|onTransitionEnd/.test(door))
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


console.log('== the switch can be seen to work: Show me the door (Developer, 2026-12-17)')
{
  const settings = readFileSync(new URL('../src/ui/SettingsDialog.tsx', import.meta.url), 'utf8')
  const door = readFileSync(new URL('../src/onboarding/Door.tsx', import.meta.url), 'utf8')
  const store = await import('../src/ui/doorPreview.ts')
  check('Settings offers Show me the door, wired to the preview store', /onClick=\{showDoorPreview\}[\s\S]{0,40}Show me the door/.test(settings))
  check('the switch says it shows only after you log out', /only after you log out/.test(settings) && /You see it after you log out, or now with Show me the door/.test(settings))
  check('signed in (phase none), a preview mounts the door with no sign-in behind it',
    /if \(phase === 'none' \|\| gone\) \{\s*if \(!preview\) return null\s*return <Door [^>]*preview onOpen=/.test(door))
  check('a preview asks nothing of MAS and offers no purge',
    /preview \? <PreviewSignIn onOpen=\{onOpen\} \/> : <SignInPanel/.test(door) && /\{!preview && <SiteReset \/>\}/.test(door))
  check('a preview ends on a timer, never on transitionend (G-tc06)', /setTimeout\(\(\) => \{ setPreviewOpening\(false\); endDoorPreview\(\) \}, DOOR_OPEN_MS\)/.test(door))
  check('the preview store starts off', typeof store.showDoorPreview === 'function' && typeof store.endDoorPreview === 'function')
}

console.log(failures ? `\n${failures} FAILED` : '\ndoor: all ok')
if (failures) process.exit(1)
