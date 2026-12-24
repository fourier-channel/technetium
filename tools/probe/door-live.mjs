// The closed door's framed sign-in, live: tcprobe signs in through the panel
// on a Technetium origin and is signed out again whatever happens (canon
// docs/design/TC_LANDING.md sec 6; board #2258, #2305).
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/probe/door-live.mjs https://build.tc.41chan.net/ firefox|chromium
//
// PASS needs: the sign-in completes, the top page never leaves the origin,
// and the door unmounts. Firefox runs with cookieBehavior 5, its release
// default. It also needs the sign-in server's page names (MAS 1.31 onward,
// #2434): at least "login", every one from the issuer's origin and in the
// panel's closed set, and the panel's "could not be shown here" alert never
// rendered, after a 9 s dwell on the login page that passes its 8 s deadline.
// And Fourier speaks once: the login page sends its step, Tc's area holds her
// bubbles and MAS's own stand down in the frame (synapse-deploy a6bbe17).
// And every Log out brings the door back (#2594): after the first, tcprobe
// signs in again at that door with no reload, logs out again, and the door
// must stand closed with its sign-in panel up both times.
//
// Exit 0 PASS, 1 FAIL (a page fault), 2 usage, 3 UNMEASURED: the second
// sign-in's login page ran in the browser (it posted "login" to the top page)
// while Playwright's own handle on the frame went stale. That is HARNESS LOST
// THE FRAME, Playwright's Firefox losing a cross-origin frame (board #3119,
// #3120): never a pass and never a page failure.
import { createRequire } from 'node:module'
import { signInFramed, signOut, judgeLogOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: door-live.mjs <origin with trailing slash> firefox|chromium'); process.exit(2)
}
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)
const page = await (await browser.newContext()).newPage()
const fails = []
const unmeasured = []
// A wait that never answers is a FAIL that says which stage it was, never a
// probe that hangs until something outside kills it: page.evaluate has no
// deadline of its own, and a page whose main thread is wedged never answers.
const within = (ms, what, p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error(`${what} gave no answer in ${ms / 1000} s`)), ms).unref() })])
const dialogs = []
// The door frame's own navigations, path and outcome only (never a query, which
// carries the authorize state, and never a host): a hung frame then says
// whether its document was asked for, answered, or never left.
const frameNav = []
let namesBefore = 0
const isDoorFrame = (fr) => fr && fr.parentFrame() === page.mainFrame()
const pathOf = (u) => { try { return new URL(u).pathname } catch { return '(no url)' } }
page.on('request', (r) => { if (r.isNavigationRequest() && isDoorFrame(r.frame())) frameNav.push(r.method() + ' ' + pathOf(r.url())) })
page.on('response', (r) => { const q = r.request(); if (q.isNavigationRequest() && isDoorFrame(q.frame())) frameNav.push(r.status() + ' ' + pathOf(r.url())) })
page.on('requestfailed', (r) => { if (r.isNavigationRequest() && isDoorFrame(r.frame())) frameNav.push('failed ' + pathOf(r.url()) + ' ' + (r.failure()?.errorText ?? '')) })
page.on('framenavigated', (fr) => { if (isDoorFrame(fr)) frameNav.push('navigated ' + pathOf(fr.url())) })
page.on('dialog', (d) => { dialogs.push(d.type()); d.dismiss().catch(() => {}) })
async function pageAnswers() {
  const ok = await within(5000, 'the page', page.evaluate(() => 1)).then(() => true, () => false)
  return (ok ? 'the page answers' : 'the page does not answer (its main thread is busy)') + (dialogs.length ? '; dialogs: ' + dialogs.join(',') : '')
}
// Every judged sign-out is also the #3240 proof: the next person at this
// browser must meet the login form, not consent.
function judged(out) {
  console.log('signed out', JSON.stringify(out))
  const j = judgeLogOut(out)
  fails.push(...j.fails)
  for (const n of j.notes) console.log('note:', n)
}
let seen = null
try {
  seen = await within(150000, 'the first sign-in', signInFramed(page, base, 3000, 9000))
  console.log('signed in through the panel: yes')
  if (seen.topLeft.length) fails.push('the top page left the origin for ' + [...new Set(seen.topLeft)].join(', '))
  else console.log('top page stayed on the origin: yes')
  if (!seen.doorGone) fails.push('the door is still mounted after sign-in')
  else console.log('door unmounted after sign-in: yes')
  const names = new Set(['login', 'register', 'consent', 'error', 'other'])
  const issuer = seen.issuer ? new URL(seen.issuer).origin : '(no authorize request seen)'
  console.log('page names:', JSON.stringify(seen.masPages.map((m) => m.page)))
  console.log('consent:', JSON.stringify(seen.consent ?? 'not shown (already given)'))
  if (seen.consent && !seen.consent.fits) fails.push('consent does not fit: its Continue is below the frame fold or the frame scrolled')
  if (!seen.masPages.some((m) => m.page === 'login')) fails.push('no "login" page name arrived')
  const stray = seen.masPages.filter((m) => m.origin !== issuer || !names.has(m.page))
  if (stray.length) fails.push('page names outside the issuer or the closed set: ' + JSON.stringify(stray))
  const login = seen.masPages.find((m) => m.page === 'login')
  console.log('steps:', JSON.stringify(seen.masPages.map((m) => m.step)))
  if (!login || login.step !== 'login') fails.push('the login page did not send its step "login"')
  if (seen.masPages.some((m) => m.step === '(not a step)')) fails.push('a step outside its shape arrived')
  console.log('speakers on the login page:', JSON.stringify(seen.speakers))
  // masPresent: MAS's bubbles are on the page and hidden, so a zero shown is
  // a measurement and not a selector that found nothing.
  if (!(seen.speakers.tc > 0 && seen.speakers.masPresent > 0 && seen.speakers.masShown === 0)) fails.push('Fourier does not speak exactly once (Tc area ' + seen.speakers.tc + ', MAS frame ' + seen.speakers.masShown + ')')
  if (seen.problemSeen) fails.push('the panel showed "could not be shown here"')
  else console.log('could-not-show alert after a 9 s dwell: never rendered')
} catch (e) {
  fails.push('sign-in: ' + String(e?.message ?? e).split('\n')[0].slice(0, 200))
}
// What the door's frame shows when a wait in it times out: its path (never
// the query, which carries the authorize state) and its first heading and
// form fields, so a FAIL names the page it stopped on.
function frameSays() {
  return within(15000, 'the frame', frameSaysNow()).catch((e) => e.message)
}
async function frameSaysNow() {
  // Two witnesses that do not go through the harness's frame tracking: the page
  // names the sign-in page posted to the top page since the reload (it posts on
  // load, so a name here means its document ran in the browser), and the frames
  // the harness believes the page holds.
  const names = await within(3000, 'the page', page.evaluate((n) => (window.__tcMasPages ?? []).slice(n).map((m) => m.page), namesBefore)).catch((e) => e.message)
  const frames = page.frames().filter((fr) => fr !== page.mainFrame()).map((fr) => pathOf(fr.url()) + (fr.isDetached() ? ' (detached)' : ''))
  const nav = ' -- frame navigations since the reload: ' + JSON.stringify(frameNav.slice(-12)) + ' -- page names posted since the reload: ' + JSON.stringify(names) + ' -- frames the harness sees: ' + JSON.stringify(frames)
  const el = await within(3000, 'the frame element', page.$('iframe.tc-door-frame')).catch(() => null)
  const f = el && await within(3000, 'the frame document', el.contentFrame()).catch(() => null)
  if (!f) return (el ? 'the frame element gives no document' : 'no frame on the page') + nav
  const path = pathOf(f.url())
  const said = await within(5000, 'the frame document', f.evaluate(() => ({
    h: (document.querySelector('h1, h2')?.textContent ?? '').trim().slice(0, 80),
    inputs: [...document.querySelectorAll('input:not([type=hidden])')].map((i) => i.name || i.type).slice(0, 6),
    buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim().slice(0, 30)).slice(0, 4),
  }))).catch((err) => ({ error: String(err?.message ?? err).split('\n')[0].slice(0, 80) }))
  return 'the frame is at ' + path + ' ' + JSON.stringify(said) + nav
}
// HARNESS LOST THE FRAME: the login page posted its name since the reload, so
// its document ran in the browser, while the harness's handle on the door frame
// gives no answer or stands on another path than the one the frame last loaded.
// Returns the witness line, or null when the harness still holds the frame.
async function harnessLostFrame() {
  const names = await within(3000, 'the page', page.evaluate((n) => (window.__tcMasPages ?? []).slice(n).map((m) => m.page), namesBefore)).catch(() => [])
  if (!Array.isArray(names) || !names.includes('login')) return null
  const lastOk = [...frameNav].reverse().find((x) => /^2\d\d /.test(x))?.replace(/^\d+ /, '') ?? null
  const el = await within(3000, 'the frame element', page.$('iframe.tc-door-frame')).catch(() => null)
  const f = el && await within(3000, 'the frame document', el.contentFrame()).catch(() => null)
  const held = f ? pathOf(f.url()) : null
  const answers = !!f && await within(5000, 'the frame document', f.evaluate(() => 1)).then(() => true, () => false)
  if (answers && (!lastOk || held === lastOk)) return null
  return 'login posted since the reload; the frame last loaded ' + lastOk + '; the harness holds ' + (held ?? 'no frame') + (answers ? '' : ', which gives no answer')
}
// The door is back, closed, its sign-in panel up: not the bare backdrop.
async function doorBack(n) {
  const there = await page.locator('.tc-door').waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false)
  if (!there) { fails.push(`after the ${n} Log out the door did not come back (the bare backdrop)`); return false }
  await page.waitForFunction(() => document.querySelector('.tc-door')?.dataset.closing === 'false', null, { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(400)
  const st = await page.evaluate(() => ({
    closing: document.querySelector('.tc-door')?.dataset.closing ?? null,
    panels: Number(getComputedStyle(document.querySelector('.tc-door-panels')).opacity),
    frame: !!document.querySelector('iframe.tc-door-frame'),
  }))
  console.log(`after the ${n} Log out:`, JSON.stringify(st))
  if (!(st.closing === 'false' && st.panels > 0.99 && st.frame)) { fails.push(`after the ${n} Log out the door is not standing closed with its sign-in up`); return false }
  return true
}
try { judged(await within(90000, 'the sign-out', signOut(page))) } catch (e) { fails.push(String(e?.message ?? e).split('\n')[0]) }
if (await doorBack('first')) {
  try {
    // The door's frame asked MAS while tcprobe's MAS browser session was
    // still live, and signOut then ended that session from another tab: the
    // frame shows a page that is no longer true. Reload the frame alone; the
    // page, and the door state #2594 is about, stay as they are.
    const again = await within(120000, 'the second sign-in', (async () => {
      frameNav.length = 0
      namesBefore = await page.evaluate(() => (window.__tcMasPages ?? []).length)
      // Through about:blank, and only once the harness has seen the frame
      // arrive there: a src set in place on a frame standing on the sign-in
      // server's consent page loses the frame in Playwright's Firefox about
      // half the time (2026-12-23: the login page loads and posts its page name
      // to the top page, while the harness keeps a dead handle on /consent and
      // never sees the new document -- the probe's fault, not the page's).
      const src = await page.evaluate(() => { const f = document.querySelector('iframe.tc-door-frame'); const s = f.src; f.src = 'about:blank'; return s })
      await page.waitForFunction(() => document.querySelector('iframe.tc-door-frame')?.contentWindow?.location?.href === 'about:blank', null, { timeout: 10000 }).catch(() => {})
      await page.waitForTimeout(300)
      await page.evaluate((s) => { document.querySelector('iframe.tc-door-frame').src = s }, src)
      return signInFramed(page, base, 3000, 0, { fresh: false })
    })())
    console.log('signed in again at the same door, no reload: yes')
    if (!again.doorGone) fails.push('the door is still mounted after the second sign-in')
  } catch (e) {
    const lost = await harnessLostFrame().catch(() => null)
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200) + ' -- ' + await pageAnswers() + ' -- ' + await frameSays()
    if (lost) unmeasured.push('HARNESS LOST THE FRAME at the second sign-in: ' + lost + ' -- ' + why)
    else fails.push('second sign-in: ' + why)
  }
  if (unmeasured.length) {
    // Nothing after a lost frame measures the page: tcprobe never signed in the
    // second time. The sign-out still runs, so nothing is left live, and says how
    // it went; the door's second return is not judged.
    try { console.log('signed out', JSON.stringify(await within(90000, 'the sign-out', signOut(page)))) } catch (e) { console.log('note (unmeasured run): sign-out:', String(e?.message ?? e).split('\n')[0]) }
  } else {
    try { judged(await within(90000, 'the sign-out', signOut(page))) } catch (e) { fails.push(String(e?.message ?? e).split('\n')[0]) }
    await doorBack('second')
  }
}
await within(15000, 'closing the browser', browser.close()).catch((e) => console.log('note:', e.message))
if (fails.length) { for (const f of [...fails, ...unmeasured]) console.log('FAIL', f); process.exit(1) }
if (unmeasured.length) { for (const u of unmeasured) console.log('UNMEASURED', u); process.exit(3) }
console.log('PASS')
