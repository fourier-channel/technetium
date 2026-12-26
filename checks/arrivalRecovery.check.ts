// The recovery key card after a fresh sign-in (board posts 4234, 4235).
//
// Proves, without a homeserver:
//  - recoveryOffer shows the card only on a fresh sign-in, once crypto is
//    ready, when the identity's keys are in secret storage, and with a full
//    Matrix ID; every other combination of its inputs shows nothing (so an
//    account with no secret storage never sees it);
//  - afterRestore closes and clears only on 'restored';
//  - the rendered card is a real form a password manager can save: a hidden
//    user name field holding the full Matrix ID, the key in a password field;
//  - a wrong key says so, keeps the card and keeps what was typed;
//  - the field is emptied after success, on Not now and on unmount;
//  - the card's source reaches no storage, URL, log, error report or bug form;
//  - a recovery path that throws reads 'failed' and keeps the card;
//  - the wiring: a fresh sign-in shows the card and nothing else does, Not now
//    closes it, a failing identity re-read is caught and reported, and the
//    session's sign-in and sign-out set and clear the fresh mark.

import { readFileSync } from 'node:fs'
import {
  afterRestore,
  fullMatrixId,
  recoveryOffer,
  type RecoveryOfferFacts,
} from '../src/client/arrivalRecovery.ts'
import type { CryptoPhase } from '../src/client/cryptoProgress.ts'
import type { IdentityAction } from '../src/client/cryptoIdentity.ts'
import type { RestoreOutcome } from '../src/client/recovery.ts'
import { RESTORE_TEXT } from '../src/client/restoreText.ts'

let failures = 0
let passes = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { passes++; console.log(`  ok  ${name}`) }
  else { failures++; console.log(`  FAIL ${name}${extra ? ` -- ${extra}` : ''}`) }
}

const PHASES: CryptoPhase[] = ['idle', 'downloading', 'installing', 'ready', 'failed']
const ACTIONS: (IdentityAction | null)[] = [
  null, 'ready', 'bootstrap-new', 'adopt-existing', 'recover-from-secret-storage',
  'verify-with-other-device', 'reset-required',
]
const OUTCOMES: RestoreOutcome[] = [
  'restored', 'bad-key', 'wrong-key', 'no-backup', 'no-crypto', 'failed', 'storage-broken',
]
const GOOD_ID = '@probe-person:example.test'

// --- fullMatrixId -----------------------------------------------------------
{
  const cases: [string | null, string | null][] = [
    [GOOD_ID, GOOD_ID],
    ['@a:example.test:8448', '@a:example.test:8448'],
    [null, null],
    ['', null],
    ['probe-person', null],
    ['@probe-person', null],
    ['probe-person:example.test', null],
    ['@probe person:example.test', null],
    ['@a:b:c', null],
    ['@a@b:example.test', null],
  ]
  for (const [input, want] of cases) {
    const got = fullMatrixId(input)
    check(`fullMatrixId(${JSON.stringify(input)}) -> ${JSON.stringify(want)}`, got === want, `got ${JSON.stringify(got)}`)
  }
}

// --- recoveryOffer: the whole input space -----------------------------------
{
  let shown = 0
  let wrong = 0
  let total = 0
  for (const freshSignIn of [true, false])
    for (const closed of [true, false])
      for (const cryptoPhase of PHASES)
        for (const identityAction of ACTIONS)
          for (const userId of [GOOD_ID, 'probe-person', null]) {
            total++
            const f: RecoveryOfferFacts = { freshSignIn, closed, cryptoPhase, identityAction, userId }
            const o = recoveryOffer(f)
            const want = freshSignIn && !closed && cryptoPhase === 'ready'
              && identityAction === 'recover-from-secret-storage' && userId === GOOD_ID
            if (o.show) shown++
            if (o.show !== want || (o.show && o.username !== GOOD_ID)) {
              wrong++
              if (wrong <= 3) console.log(`      mismatch: ${JSON.stringify(f)} -> ${JSON.stringify(o)}`)
            }
          }
  check(`recoveryOffer matches the rule on all ${total} inputs`, wrong === 0, `${wrong} wrong`)
  check('recoveryOffer shows on exactly one input', shown === 1, `shown on ${shown}`)
  // Named cases, so a red says which condition broke.
  const base: RecoveryOfferFacts = {
    freshSignIn: true, closed: false, cryptoPhase: 'ready',
    identityAction: 'recover-from-secret-storage', userId: GOOD_ID,
  }
  const b = recoveryOffer(base)
  check('shows with every condition met, carrying the full Matrix ID',
    b.show === true && b.username === GOOD_ID)
  check('not on a restored session (no fresh sign-in)', !recoveryOffer({ ...base, freshSignIn: false }).show)
  check('not once closed (Not now or a success)', !recoveryOffer({ ...base, closed: true }).show)
  check('not before crypto is ready', !recoveryOffer({ ...base, cryptoPhase: 'installing' }).show)
  check('not with no secret storage (a new identity)', !recoveryOffer({ ...base, identityAction: 'bootstrap-new' }).show)
  check('not when the identity is already here', !recoveryOffer({ ...base, identityAction: 'ready' }).show)
  check('not before the identity is known', !recoveryOffer({ ...base, identityAction: null }).show)
  check('not without a full Matrix ID', !recoveryOffer({ ...base, userId: 'probe-person' }).show)
}

// --- afterRestore -----------------------------------------------------------
for (const o of OUTCOMES) {
  const r = afterRestore(o)
  const want = o === 'restored'
  check(`afterRestore('${o}') ${want ? 'closes and clears' : 'keeps the card and the key'}`,
    r.close === want && r.clearKey === want, JSON.stringify(r))
}

// --- where the key can go (read first, so a bad write is named before the
// render below trips over it) ----------------------------------------------
{
  const src = readFileSync(new URL('../src/onboarding/RecoveryArrival.tsx', import.meta.url), 'utf8')
  const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
  const banned: [string, RegExp][] = [
    ['localStorage', /localStorage/],
    ['sessionStorage', /sessionStorage/],
    ['indexedDB', /indexedDB/],
    ['console', /console\./],
    ['location', /location/],
    ['history', /history\./],
    ['fetch', /fetch\(/],
    ['bug form', /bug/i],
    ['error report', /report/i],
    ['React state holding the key', /useState<string>|useState\(''\)/],
  ]
  for (const [name, re] of banned)
    check(`the card's code reaches no ${name}`, !re.test(code))
  check('the card imports no SDK code', !/matrix-js-sdk|client\/recovery'/.test(code.replace(/import type[^\n]*\n/g, '')))
  check('the key field is uncontrolled (no value prop on it)',
    !/id="recovery-arrival-key"[^>]*\bvalue=/.test(code))
}

// --- the rendered card ------------------------------------------------------
const { JSDOM } = await import('jsdom')
const dom = new JSDOM('<!doctype html><div id="r"></div>')
const g = globalThis as Record<string, unknown>
g.window = dom.window
g.document = dom.window.document
g.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { RecoveryArrival } = await import('../src/onboarding/RecoveryArrival.tsx')

// Made up, and plainly so: the recovery path is a stub here.
const KEY = 'Fake Key0 Made Up0 Test Only Fake Key0 Made Up0 Test Only'

interface Mounted {
  root: ReturnType<typeof createRoot>
  host: HTMLElement
  calls: string[]
  closed: () => number
  field: () => HTMLInputElement | null
}

async function mount(answer: RestoreOutcome | 'throws'): Promise<Mounted> {
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  const calls: string[] = []
  let closes = 0
  await React.act(async () => {
    root.render(React.createElement(RecoveryArrival, {
      username: GOOD_ID,
      onUnlock: async (k: string) => {
        calls.push(k)
        if (answer === 'throws') throw new Error('stub recovery path threw')
        return answer
      },
      onClose: () => { closes++ },
    }))
  })
  return {
    root, host, calls,
    closed: () => closes,
    field: () => host.querySelector<HTMLInputElement>('#recovery-arrival-key'),
  }
}

async function submit(m: Mounted) {
  const form = m.host.querySelector('form')
  await React.act(async () => {
    form?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  })
}

async function clickButton(m: Mounted, text: string) {
  const btn = [...m.host.querySelectorAll('button')].find(b => b.textContent === text)
  await React.act(async () => {
    btn?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  return btn
}

// The form a password manager reads.
{
  const m = await mount('wrong-key')
  const form = m.host.querySelector('form')
  check('the card is a form', !!form)
  check('the form posts (method post)', form?.getAttribute('method') === 'post')
  const user = m.host.querySelector<HTMLInputElement>('input[name="username"]')
  check('a user name field exists', !!user)
  check('the user name field holds the full Matrix ID', user?.value === GOOD_ID, `value ${JSON.stringify(user?.value)}`)
  check('the user name field says autocomplete username', user?.getAttribute('autocomplete') === 'username')
  check('the user name field is hidden', user?.hidden === true)
  const key = m.field()
  check('the key field is a password field', key?.type === 'password')
  check('the key field is named recovery-key', key?.name === 'recovery-key')
  check('the key field says autocomplete current-password', key?.getAttribute('autocomplete') === 'current-password')
  check('the key field is inside the same form as the user name',
    !!form && !!key && !!user && form.contains(key) && form.contains(user))
  const lab = m.host.querySelector('label[for="recovery-arrival-key"]')
  check('the key field has a label', lab?.textContent === 'Recovery key')
  check('the card is a dialog', m.host.querySelector('[role="dialog"]') !== null)

  // A wrong key: says so, keeps the card and what was typed.
  if (key) key.value = KEY
  await submit(m)
  check('Unlock hands the typed key to the recovery path', m.calls.length === 1 && m.calls[0] === KEY.trim())
  check('a wrong key keeps the card', m.closed() === 0 && m.host.querySelector('form') !== null)
  check('a wrong key keeps what was typed', m.field()?.value === KEY)
  const status = m.host.querySelector('[role="status"]')
  check('a wrong key says so', status?.textContent === RESTORE_TEXT['wrong-key'], `said ${JSON.stringify(status?.textContent)}`)

  // An empty field asks nothing.
  const f = m.field()
  if (f) f.value = '   '
  await submit(m)
  check('an empty field asks nothing', m.calls.length === 1)

  // Unmount empties the field.
  if (f) f.value = KEY
  const el = m.field()
  await React.act(async () => { m.root.unmount() })
  check('unmount empties the field', el?.value === '')
}

// Success: clears, then closes.
{
  const m = await mount('restored')
  const key = m.field()
  if (key) key.value = KEY
  await submit(m)
  const valueAtClose = key?.value
  check('a success closes the card', m.closed() === 1)
  check('a success empties the field', valueAtClose === '', `left ${JSON.stringify(valueAtClose)}`)
  await React.act(async () => { m.root.unmount() })
}

// Every other outcome keeps the card and the key.
for (const o of OUTCOMES.filter(x => x !== 'restored')) {
  const m = await mount(o)
  const key = m.field()
  if (key) key.value = KEY
  await submit(m)
  const status = m.host.querySelector('[role="status"]')
  check(`'${o}' keeps the card, keeps the key and says why`,
    m.closed() === 0 && m.field()?.value === KEY && status?.textContent === RESTORE_TEXT[o])
  await React.act(async () => { m.root.unmount() })
}

// Not now: empties the field and closes, asking nothing.
{
  const m = await mount('restored')
  const key = m.field()
  if (key) key.value = KEY
  const btn = await clickButton(m, 'Not now')
  check('a Not now button exists', !!btn)
  check('Not now closes the card', m.closed() === 1)
  check('Not now empties the field', key?.value === '')
  check('Not now asks the recovery path nothing', m.calls.length === 0)
  await React.act(async () => { m.root.unmount() })
}

// A recovery path that throws: says 'failed', keeps the card and the key, and
// leaves no rejection unhandled.
{
  const unhandled: unknown[] = []
  const onRej = (r: unknown) => { unhandled.push(r) }
  process.on('unhandledRejection', onRej)
  const m = await mount('throws')
  const key = m.field()
  if (key) key.value = KEY
  await submit(m)
  await new Promise(r => setTimeout(r, 20))
  const status = m.host.querySelector('[role="status"]')
  check('a throwing recovery path says it failed', status?.textContent === RESTORE_TEXT.failed,
    `said ${JSON.stringify(status?.textContent)}`)
  check('a throwing recovery path keeps the card and the key',
    m.closed() === 0 && m.host.querySelector('form') !== null && m.field()?.value === KEY)
  check('a throwing recovery path leaves the field usable', m.field()?.disabled === false)
  check('a throwing recovery path leaves no unhandled rejection', unhandled.length === 0)
  await React.act(async () => { m.root.unmount() })
  process.off('unhandledRejection', onRej)
}

// Focus moves into the card when it opens.
{
  const m = await mount('restored')
  check('the key field has focus when the card opens',
    dom.window.document.activeElement === m.field() && m.field() !== null)
  await React.act(async () => { m.root.unmount() })
}

// --- the wiring: CryptoArrival with a stubbed client context ----------------
const { CryptoArrival } = await import('../src/onboarding/CryptoArrival.tsx')
type ArrivalCtx = Parameters<typeof CryptoArrival>[0]['ctx']

interface Wired {
  root: ReturnType<typeof createRoot>
  host: HTMLElement
  rechecks: () => number
  restores: string[]
  form: () => HTMLFormElement | null
}

async function wire(freshSignIn: boolean, recheck: 'ok' | 'rejects' = 'ok'): Promise<Wired> {
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  let rechecks = 0
  const restores: string[] = []
  const ctx = {
    cryptoLoad: { phase: 'ready', received: 0, total: null, error: null },
    client: {} as ArrivalCtx['client'],
    userId: GOOD_ID,
    identityAction: 'recover-from-secret-storage',
    freshSignIn,
    recheckIdentity: async () => {
      rechecks++
      if (recheck === 'rejects') throw new Error('stub re-read failed')
    },
  } as ArrivalCtx
  await React.act(async () => {
    root.render(React.createElement(CryptoArrival, {
      ctx,
      restore: async (_c: unknown, k: string) => { restores.push(k); return 'wrong-key' as RestoreOutcome },
    }))
  })
  return {
    root, host, restores,
    rechecks: () => rechecks,
    form: () => host.querySelector<HTMLFormElement>('form'),
  }
}

{
  const w = await wire(false)
  check('wired: no card when the sign-in is not fresh', w.form() === null)
  await React.act(async () => { w.root.unmount() })
}
{
  const w = await wire(true)
  check('wired: a fresh sign-in shows the card', w.form() !== null)
  const key = w.host.querySelector<HTMLInputElement>('#recovery-arrival-key')
  if (key) key.value = KEY
  await React.act(async () => {
    w.form()?.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  check('wired: Unlock reaches the injected recovery path', w.restores.length === 1 && w.restores[0] === KEY.trim())
  const btn = [...w.host.querySelectorAll('button')].find(b => b.textContent === 'Not now')
  await React.act(async () => {
    btn?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  check('wired: Not now closes the card', w.form() === null)
  check('wired: closing re-reads the identity once', w.rechecks() === 1)
  await React.act(async () => { w.root.unmount() })
}
{
  const unhandled: unknown[] = []
  const onRej = (r: unknown) => { unhandled.push(r) }
  process.on('unhandledRejection', onRej)
  const warned: unknown[][] = []
  const warn = console.warn
  console.warn = (...a: unknown[]) => { warned.push(a) }
  const w = await wire(true, 'rejects')
  const btn = [...w.host.querySelectorAll('button')].find(b => b.textContent === 'Not now')
  await React.act(async () => {
    btn?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await new Promise(r => setTimeout(r, 20))
  console.warn = warn
  check('wired: a failing re-read still closes the card', w.form() === null)
  check('wired: a failing re-read leaves no unhandled rejection', unhandled.length === 0)
  check('wired: a failing re-read is reported', warned.length === 1)
  await React.act(async () => { w.root.unmount() })
  process.off('unhandledRejection', onRej)
}

// --- the wiring's other two ends, read from source -------------------------
function bodyOf(src: string, head: string): string {
  const at = src.indexOf(head)
  if (at < 0) return ''
  const open = src.indexOf('{', src.indexOf(')', at))
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1)
  }
  return ''
}
{
  const src = readFileSync(new URL('../src/client/ClientContext.tsx', import.meta.url), 'utf8')
  const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
  const login = bodyOf(code, 'async function completeLogin(')
  const end = bodyOf(code, 'function endSession(')
  check('ClientContext: completeLogin marks the sign-in fresh', /setFreshSignIn\(true\)/.test(login))
  check('ClientContext: nothing else marks a sign-in fresh', (code.match(/setFreshSignIn\(true\)/g) ?? []).length === 1)
  check('ClientContext: ending the session clears the mark', /setFreshSignIn\(false\)/.test(end))
  check('ClientContext: the context hands the mark on', /\bfreshSignIn[,\s}]/.test(code.slice(code.lastIndexOf('recheckIdentity') - 2000)))
}
{
  const src = readFileSync(new URL('../src/onboarding/CryptoArrivalHost.tsx', import.meta.url), 'utf8')
  check('the host hands the live context and the real recovery path to CryptoArrival',
    /<CryptoArrival ctx=\{useClient\(\)\} restore=\{restoreFromRecoveryKey\} \/>/.test(src))
}

dom.window.close()

console.log(`\narrivalRecovery: ${passes} ok, ${failures} failed`)
if (failures) process.exit(1)
