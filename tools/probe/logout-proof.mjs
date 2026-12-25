// Log out, proven on a build for both ways in: the plain sign-in (the
// landing's Log in, a top-level sign-in) and the opt-in door (the closed
// door's framed sign-in).
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/logout-proof.mjs <base/> firefox|chromium
//
// In one browser, as tcprobe, with parity's own device as a bystander:
//   top       plain sign-in, Log out: the next Log in meets the login form,
//             not consent, and the account page asks for a sign-in.
//   door x2   door sign-in, Log out, door sign-in again and Log out again,
//             all in ONE page load (a marker set after the load must survive
//             both): each Log out judged as above.
//   refused   once per way in: the sign-in server's GraphQL is refused by the
//             probe (every request to a .../graphql path aborts) while Log
//             out runs. The signed-out screen must say what did not happen
//             (SignOutStatus, tone "warn", at least one item), and the rest
//             must still finish: both token revocations answered 200 and the
//             stored session gone. The refusal must have hit at least one
//             request, or the run is UNMEASURED (the probe did not refuse
//             anything).
//   second device  a separate browser context signs tcprobe in first and
//             must still be signed in (stored session, whoami 200 with its
//             current token after a reload) after every Log out above; its
//             control is read before the first. parity's own device
//             (pmx whoami) must answer the same before and after.
//
// Firefox runs with cookieBehavior 5 (Total Cookie Protection), so the door's
// frame keeps its own cookie. No address, credential or message text is
// printed; the signed-out screen's own sentences are the app's strings, with
// any address masked. Every sign-in here ends with tcprobe signed out
// everywhere (tcprobe signOut), whatever happened.
//
// Exit 0 PASS, 1 FAIL, 2 usage, 3 UNMEASURED.

import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { signIn, signInFramed, signOut, judgeLogOut, accountState, markBeforeLogOut, appLogOut, rememberDevice } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: logout-proof.mjs <origin with trailing slash> firefox|chromium'); process.exit(2)
}
const viewport = { width: 1280, height: 720 }
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)
const within = (ms, what, p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error(`${what} gave no answer in ${ms / 1000} s`)), ms).unref() })])
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 240)
const mask = (s) => String(s).replace(/https?:\/\/[^ )"]+/g, '<url>')
const fails = []
const unmeasured = []

async function freshPage() {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  const cascade = []
  page.on('console', (m) => { if (/^\[sign-out\] browser session:/.test(m.text())) cascade.push(mask(m.text()).slice(0, 200)) })
  return { ctx, page, cascade }
}

function judgeAfter(label, out) {
  console.log(`${label}: signed out`, JSON.stringify(out))
  const j = judgeLogOut(out)
  for (const f of j.fails) fails.push(`${label}: ${f}`)
  for (const n of j.notes) console.log(`${label}: note: ${n}`)
}

// parity's own device: pmx answers whoami, and the same, before and after.
const PMX = join(homedir(), '.claude/skills/parity-matrix/scripts/pmx')
function parity() {
  const r = spawnSync('python3', ['-I', PMX, 'whoami'], { encoding: 'utf8', timeout: 30000 })
  return { rc: r.status, said: (r.stdout ?? '').trim() }
}

// A signed-in page is still signed in: after a reload it holds its session
// and the homeserver answers whoami for its current token. Status only.
async function alive(page) {
  await page.reload()
  await page.waitForTimeout(8000)
  return page.evaluate(async () => {
    const raw = localStorage.getItem('matrix-client:session')
    if (!raw) return { stored: false }
    const s = JSON.parse(raw)
    const r = await fetch(`${s.homeserverUrl.replace(/\/+$/, '')}/_matrix/client/v3/account/whoami`, { headers: { Authorization: `Bearer ${s.accessToken}` } }).catch(() => null)
    return { stored: true, whoami: r ? r.status : 'no answer' }
  })
}

async function cleanup(label, page) {
  try { await within(120000, `${label} cleanup`, signOut(page)) } catch (e) { fails.push(`${label}: cleanup: ${firstLine(e)}`) }
}

async function bystanders(label, second, parityBefore) {
  const b = await within(60000, 'second device', alive(second.page)).catch((e) => ({ error: firstLine(e) }))
  console.log(`${label}: second device`, JSON.stringify(b))
  if (!(b.stored && b.whoami === 200)) fails.push(`${label}: the second device of tcprobe is no longer signed in (${JSON.stringify(b)})`)
  const p = parity()
  console.log(`${label}: parity whoami rc=${p.rc}${p.said === parityBefore.said ? ' (same device as before)' : ' (CHANGED)'}`)
  if (p.rc !== 0 || p.said !== parityBefore.said) fails.push(`${label}: parity's own device did not answer as before`)
}

// One Log out with the sign-in server's GraphQL refused by the probe.
async function refused(label, page) {
  await rememberDevice(page) // so the cleanup after can still end this device
  let hit = 0
  const isGraphql = (u) => { try { return new URL(u).pathname.endsWith('/graphql') } catch { return false } }
  await page.route(isGraphql, (r) => { hit++; return r.abort('failed') })
  let revoked = 0
  try { revoked = await within(60000, 'Log out with GraphQL refused', appLogOut(page)) } catch (e) { fails.push(`${label}: ${firstLine(e)}`) }
  const said = await page.waitForFunction(() => {
    const s = document.querySelector('.tc-signout-status')
    return s && s.getAttribute('data-tone') !== 'active' ? true : null
  }, null, { timeout: 30000 }).then(() => page.evaluate(() => {
    const s = document.querySelector('.tc-signout-status')
    return { tone: s?.getAttribute('data-tone') ?? null, items: [...(s?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? ''), links: s?.querySelectorAll('a').length ?? 0 }
  }), () => ({ tone: 'never settled', items: [], links: 0 }))
  const stored = await page.evaluate(() => localStorage.getItem('matrix-client:session') !== null)
  await page.unroute(isGraphql)
  console.log(`${label}: graphql requests refused: ${hit}; revocations answered 200: ${revoked}; session still stored: ${stored}`)
  console.log(`${label}: the screen says`, JSON.stringify({ ...said, items: said.items.map((t) => mask(t).slice(0, 240)) }))
  if (hit === 0) { unmeasured.push(`${label}: no GraphQL request was made, so nothing was refused`); return }
  if (said.tone !== 'warn' || said.items.length === 0) fails.push(`${label}: with the sign-in server's step refused the screen does not say so (${JSON.stringify({ tone: said.tone, items: said.items.length })})`)
  if (revoked !== 2) fails.push(`${label}: with the sign-in server's step refused only ${revoked} of 2 token revocations answered 200`)
  if (stored) fails.push(`${label}: with the sign-in server's step refused the session is still stored`)
}

const parityBefore = parity()
console.log(`parity whoami before: rc=${parityBefore.rc}`)
if (parityBefore.rc !== 0) unmeasured.push('parity whoami did not answer before the run, so it cannot be a bystander')

const second = await freshPage()
let secondIn = false
try {
  await within(150000, 'second device sign-in', signIn(second.page, base, 3000))
  secondIn = true
  const control = await within(60000, 'second device control', alive(second.page))
  console.log('second device control', JSON.stringify(control))
  if (!(control.stored && control.whoami === 200)) unmeasured.push(`the second device is not signed in before any Log out (${JSON.stringify(control)})`)
} catch (e) { unmeasured.push(`second device: ${firstLine(e)}`) }

const steps = [
  ['top', async (page) => {
    await within(150000, 'top-level sign-in', signIn(page, base, 3000))
    judgeAfter('top', await within(120000, 'top-level sign-out', signOut(page)))
  }],
  ['door x2', async (page) => {
    await within(150000, 'door sign-in 1', signInFramed(page, base, 3000))
    await page.evaluate(() => { window.__tcProofLoad = Math.random().toString(36).slice(2) })
    const load = await page.evaluate(() => window.__tcProofLoad)
    judgeAfter('door #1', await within(120000, 'door sign-out 1', signOut(page)))
    await within(150000, 'door sign-in 2', signInFramed(page, base, 3000, 0, { fresh: false }))
    judgeAfter('door #2', await within(120000, 'door sign-out 2', signOut(page)))
    const same = await page.evaluate((l) => window.__tcProofLoad === l, load)
    console.log(`door x2: one page load throughout: ${same}`)
    if (!same) fails.push('door x2: the page reloaded between the two Log outs, so this was not twice in one page load')
  }],
  ['refused top', async (page) => {
    await within(150000, 'top-level sign-in', signIn(page, base, 3000))
    await refused('refused top', page)
  }],
  ['refused door', async (page) => {
    await within(150000, 'door sign-in', signInFramed(page, base, 3000))
    await markBeforeLogOut(page)
    await refused('refused door', page)
  }],
]

for (const [label, run] of steps) {
  const { ctx, page, cascade } = await freshPage()
  try {
    await run(page)
  } catch (e) {
    fails.push(`${label}: ${firstLine(e)}`)
    for (const l of String(e?.message ?? '').split('\n').slice(1, 10)) if (l.trim()) console.log(`${label}: log: ${mask(l).slice(0, 200)}`)
  }
  // Whatever happened, tcprobe ends signed out everywhere from this context.
  // A refused run leaves the browser session live on purpose: this ends it.
  if (label.startsWith('refused') || await page.evaluate(() => localStorage.getItem('matrix-client:session') !== null).catch(() => false)) await cleanup(label, page)
  console.log(`${label}: app says:`, JSON.stringify(cascade.length ? cascade : ['(no sign-out line)']))
  if (!label.startsWith('refused') && !cascade.length) fails.push(`${label}: the app printed no "[sign-out] browser session" line, so the browser step is unmeasured`)
  if (secondIn) await bystanders(label, second, parityBefore)
  await ctx.close().catch(() => {})
}

if (secondIn) await cleanup('second device', second.page)
await second.ctx.close().catch(() => {})
await within(15000, 'closing the browser', browser.close()).catch((e) => console.log('note:', e.message))
void accountState
if (fails.length) { for (const f of [...fails, ...unmeasured]) console.log('FAIL', f); process.exit(1) }
if (unmeasured.length) { for (const u of unmeasured) console.log('UNMEASURED', u); process.exit(3) }
console.log('PASS')
