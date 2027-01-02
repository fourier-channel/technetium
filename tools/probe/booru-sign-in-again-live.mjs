// The booru panel's Sign in again, live (client/booruSignInAgain.ts, the
// Technetium half of chanbooru framed_session.js), against the build an origin
// SERVES: nothing is routed to a local build.
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/booru-sign-in-again-live.mjs <https://origin/> firefox|chromium [commit]
//
// Signs tcprobe in through the door's sign-in panel, then, in the booru panel:
//   served   the origin's release.json names a commit (and the one given, if
//            one was)
//   frame    the booru frame loads signed in (data-session=ok)
//   logout   the Matrix row's Log Out in the frame is pressed; the frame shows
//            its signed-out state in place (a Sign in again button), without
//            leaving the booru page
//   again    Sign in again is pressed; Technetium trades its token with the
//            booru (one exchange answered OK, counted from the page), the
//            frame reloads by itself, and the Matrix row is linked again
//            (its Log Out is back), with no "Check again" and no sign-in
//            offer from Technetium
// Signs out in every outcome. Prints booleans and counts only: no address,
// cookie value, token or page text. Exit 0 when every step holds, 1 when one
// does not, 2 when it could not run.
import { createRequire } from 'node:module'
import { signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', wantCommit = null] = process.argv.slice(2)
if (!base || !/^https:\/\/[^/]+\/$/.test(base) || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: booru-sign-in-again-live.mjs <https://origin/> firefox|chromium [commit]'); process.exit(2)
}
const BOORU = /^https:\/\/booru\.41chan\.net\//

const browser = await pw[engine].launch(engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await context.newPage()

// The token trade and the frame's own loads, counted by answer. Paths only.
const asked = { exchange: 0, exchangeOk: 0, frameLoads: 0 }
page.on('response', (r) => {
  const u = r.url()
  if (!BOORU.test(u)) return
  if (/\/fourier\/exchange(\?|$)/.test(u)) { asked.exchange++; if (r.ok()) asked.exchangeOk++ }
})
page.on('framenavigated', (f) => { if (f !== page.mainFrame() && BOORU.test(f.url())) asked.frameLoads++ })

const sessionAttr = () => page.locator('iframe.tc-booru-frame-iframe').getAttribute('data-session', { timeout: 30000 })
const offerShown = () => page.locator('[data-testid=booru-signin]').isVisible()
const booruFrame = () => page.frames().find((f) => f !== page.mainFrame() && BOORU.test(f.url()))
const has = async (sel) => { const f = booruFrame(); if (!f) return false; try { return (await f.locator(sel).count()) > 0 } catch { return false } }
const waitFor = async (cond, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await cond()) return true; await page.waitForTimeout(500) }
  return false
}
// A real click on a control of the frame's session bar, opening the bar
// first when it is closed.
const press = async (sel) => {
  const f = booruFrame()
  const btn = f.locator(sel).first()
  if (!(await btn.isVisible())) await f.locator('#modnav-session-toggle').click({ timeout: 10000 })
  await btn.click({ timeout: 10000 })
}

const steps = {}
let ran = false
try {
  const rel = await (await fetch(new URL('release.json', base), { cache: 'no-store' })).json().catch(() => null)
  steps.served = { pass: !!rel?.commit && (!wantCommit || rel.commit === wantCommit), commit: rel?.commit ?? null, version: rel?.version ?? null }
  if (!steps.served.pass) throw new Error('the origin does not serve the build asked for')

  const door = await signInFramed(page, base)
  steps.door = { pass: door.topLeft.length === 0 && !door.problemSeen, topLeft: door.topLeft.length, problemSeen: door.problemSeen }
  await page.waitForSelector('iframe.tc-booru-frame-iframe', { timeout: 30000 })
  const loaded = await waitFor(async () => !!booruFrame())
  const linkedAtStart = await waitFor(() => has('[data-act="matrix-logout"]'))
  steps.frame = { pass: (await sessionAttr()) === 'ok' && loaded && linkedAtStart && !(await offerShown()), session: await sessionAttr(), booruFrameLoaded: loaded, matrixLinked: linkedAtStart }
  if (!steps.frame.pass) throw new Error('the booru frame did not load signed in')

  const loadsBeforeLogout = asked.frameLoads
  await press('[data-act="matrix-logout"]')
  const outShown = await waitFor(() => has('[data-act="matrix-again"]'), 15000)
  steps.logout = { pass: outShown && asked.frameLoads === loadsBeforeLogout, signInAgainShown: outShown, frameLoadsDuring: asked.frameLoads - loadsBeforeLogout }
  if (!steps.logout.pass) throw new Error('the frame did not show its signed-out state in place')

  const ex0 = { n: asked.exchange, ok: asked.exchangeOk }
  const loads0 = asked.frameLoads
  await press('[data-act="matrix-again"]')
  const reloaded = await waitFor(async () => asked.frameLoads > loads0, 20000)
  const linkedAgain = reloaded && await waitFor(() => has('[data-act="matrix-logout"]'), 20000)
  const checkAgain = await has('[data-act="matrix-check"]')
  steps.again = {
    pass: asked.exchangeOk - ex0.ok >= 1 && reloaded && linkedAgain && !checkAgain && !(await offerShown()) && (await sessionAttr()) === 'ok',
    exchanges: asked.exchange - ex0.n, exchangesOk: asked.exchangeOk - ex0.ok, frameReloaded: reloaded, matrixLinked: linkedAgain, checkAgainShown: checkAgain,
    offerShown: await offerShown(), session: await sessionAttr(),
  }
  ran = true
} catch (e) {
  console.log('stopped:', String(e?.message ?? e).replace(/https?:\/\/\S+/g, '<url>').slice(0, 160))
} finally {
  try { await signOut(page) } catch { console.log('sign-out: FAILED') }
  await browser.close()
}

for (const [k, v] of Object.entries(steps)) console.log(`${v.pass ? 'PASS' : 'FAIL'} ${k}`, JSON.stringify(v))
const expected = ['served', 'door', 'frame', 'logout', 'again']
const failedStep = Object.values(steps).some((v) => !v.pass)
if (!ran && !failedStep) { console.log(`NOT MEASURED: ran ${Object.keys(steps).join(',') || 'nothing'}`); process.exit(2) }
const ok = ran && expected.every((k) => steps[k]?.pass)
console.log(ok ? 'PASS sign in again' : 'FAIL sign in again')
process.exit(ok ? 0 : 1)
