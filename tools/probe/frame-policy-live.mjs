// Frame policy, live: what the page's frame-src rule (client/framePolicy.ts)
// allows and refuses in a real browser, against a published build.
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/frame-policy-live.mjs <base/> firefox|chromium [shotDir]
//
// Signs tcprobe in through the door's sign-in panel (a frame of the sign-in
// server), then, in the booru panel:
//   door      the framed sign-in completes and nothing was refused
//   frame     the booru frame loads signed in (data-session=ok)
//   renew     the booru's cookies are deleted, and its first answer after
//             that is "not linked" (THIS PROBE's answer: one site-wide
//             cookie survives the clear in some engines); the frame reloaded
//             once the panel's last answer is old: the panel trades again by
//             itself against the real booru and the session comes back, with
//             no offer shown
//   offer     the token trade is REFUSED BY THIS PROBE (a route on the page,
//             not the booru's own answer) and the booru cookie and the
//             sign-in server's session are deleted, and the booru's answer is
//             "not linked" (this probe's) until the window below closes: the offer
//             shows; its window signs in at the booru and closes; on return
//             the frame is signed in again, with the trade still refused
//   refusals  zero frame-policy refusals up to here
//   foreign   the booru frame is pointed at a made-up origin answered by this
//             probe's own route: the browser refuses it before asking (the
//             route sees 0 requests), at least one refusal is reported, and a
//             top-level load of the same origin does reach the route
//             (control). A screenshot of what the person sees goes to shotDir.
// Signs out in every outcome. Prints booleans and counts only: no address,
// cookie value or page text. Exit 0 when every step holds, 1 when one does
// not, 2 when it could not run.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { accountSignIn, signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', shotDir = null] = process.argv.slice(2)
if (!base || !/^https:\/\/[^/]+\/$/.test(base) || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: frame-policy-live.mjs <https://origin/> firefox|chromium [shotDir]'); process.exit(2)
}
const BOORU = /^https:\/\/booru\.41chan\.net\//
const FOREIGN = 'https://not-ours.invalid/'
// A refusal in each engine's words. Firefox also WARNS, under the same
// "Content-Security-Policy" heading, when a framed page sends both
// X-Frame-Options and frame-ancestors: that is the framed server's header
// pair, not this page's policy refusing anything, so it is kept as a note.
const REFUSAL = /blocked the loading of a resource|Refused to frame|violates the following/i
const NOTE = /Content.Security.Policy/i

const browser = await pw[engine].launch(engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
// Every document records the policy refusals it is told of: the directive,
// and whether the refused address was the made-up origin. Nothing else.
await context.addInitScript(() => {
  window.__tcRefusals = []
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__tcRefusals.push({ directive: e.effectiveDirective || e.violatedDirective, foreign: String(e.blockedURI).startsWith('https://not-ours.invalid') })
  })
})
let foreignHits = 0
await context.route(`${FOREIGN}**`, (route) => {
  foreignHits++
  return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>made up</title><p>made-up page</p>' })
})
const page = await context.newPage()
let consoleRefusals = 0
// The matching console lines are kept with every address cut out, so the
// report says what the browser complained of without naming where.
const consoleSeen = []
const consoleNotes = new Map()
const cut = (t) => t.replace(/[a-z]+:\/\/[^\s"')\u2019\u201d]+/gi, '<url>').slice(0, 200)
page.on('console', (m) => {
  const t = m.text()
  if (REFUSAL.test(t)) {
    consoleRefusals++
    if (consoleSeen.length < 8) consoleSeen.push(`${m.type()}: ${cut(t)}`)
  } else if (NOTE.test(t)) {
    const k = `${m.type()}: ${cut(t)}`
    consoleNotes.set(k, (consoleNotes.get(k) ?? 0) + 1)
  }
})
// Which way the session came back: the panel's question to the booru and the
// token trade, counted by answer. Paths only; nothing of the bodies.
const asked = { status: 0, exchange: 0, exchangeOk: 0, exchangeRefused: 0 }
page.on('response', (r) => {
  const u = r.url()
  if (!BOORU.test(u)) return
  if (/\/modulation\/session_status(\?|$)/.test(u)) asked.status++
  if (/\/fourier\/exchange(\?|$)/.test(u)) { asked.exchange++; if (r.ok()) asked.exchangeOk++; else asked.exchangeRefused++ }
})
// The panel answers a fresh question from its last "linked" for this long
// (booruSession.ts RECHECK_AFTER_MS); a step that must make it ask again
// waits it out first.
const RECHECK_WAIT_MS = 11000

const refusals = () => page.evaluate(() => window.__tcRefusals.slice())
// The booru reads its session from a cookie set for the whole site (domain
// 41chan.net and below), not only from its own host: every cookie the booru
// is sent counts, and clearing the session clears both.
const BOORU_JAR = /^\.?(booru\.)?41chan\.net$/
const booruCookies = async () => (await context.cookies()).filter((c) => BOORU_JAR.test(c.domain)).length
const sessionAttr = () => page.locator('iframe.tc-booru-frame-iframe').getAttribute('data-session', { timeout: 30000 })
const offerShown = () => page.locator('[data-testid=booru-signin]').isVisible()
const booruFrame = () => page.frames().find((f) => f !== page.mainFrame() && BOORU.test(f.url()))
// Reloads the booru frame the way a reader's click inside it does: the
// frame navigates, its load fires, and the panel asks the booru again.
// Which hosts hold cookies, by count: no name, no value.
const jarShape = async () => {
  const by = {}
  for (const c of await context.cookies()) { const d = c.domain.replace(/^\./, '') + (c.domain.startsWith('.') ? ' (and below)' : '') + (c.partitionKey ? ' [partitioned]' : ''); by[d] = (by[d] ?? 0) + 1 }
  return by
}
const reloadFrame = async () => {
  await page.evaluate(() => { const f = document.querySelector('iframe.tc-booru-frame-iframe'); f.src = f.src })
}
const waitFor = async (cond, ms = 30000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await cond()) return true; await page.waitForTimeout(500) }
  return false
}

const steps = {}
let ran = false
try {
  const door = await signInFramed(page, base)
  steps.door = { pass: door.topLeft.length === 0 && !door.problemSeen, topLeft: door.topLeft.length, problemSeen: door.problemSeen }

  await page.waitForSelector('iframe.tc-booru-frame-iframe', { timeout: 30000 })
  const loaded = await waitFor(async () => !!booruFrame())
  steps.frame = { pass: (await sessionAttr()) === 'ok' && loaded && !(await offerShown()), session: await sessionAttr(), booruFrameLoaded: loaded }

  // renew: the cookie dies under the panel; the next load must bring it back.
  const jarSignedIn = await jarShape()
  const before = await booruCookies()
  await context.clearCookies({ domain: BOORU_JAR })
  const cleared = await booruCookies()
  await page.waitForTimeout(RECHECK_WAIT_MS)
  const renewFrom = { ...asked }
  // A browser keeps one site-wide cookie this API cannot clear in every
  // engine, so the booru's first answer after the clear is made "not
  // linked" by this probe; every later answer, and the trade, are real.
  let staleSaid = 0
  await page.route('**/modulation/session_status', (route) => {
    if (staleSaid++ === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"matrix":{"linked":false}}' })
    return route.continue()
  })
  await reloadFrame()
  const back = await waitFor(async () => (await booruCookies()) > 0)
  await page.waitForTimeout(3000)
  await page.unroute('**/modulation/session_status')
  const traded = asked.exchangeOk - renewFrom.exchangeOk
  steps.renew = { pass: before > 0 && staleSaid >= 2 && traded >= 1 && back && (await sessionAttr()) === 'ok' && !(await offerShown()), staleAnswered: Math.min(staleSaid, 1), cookiesBefore: before, cookiesAfterClear: cleared, cookieBack: back, session: await sessionAttr(), offerShown: await offerShown(), asked: asked.status - renewFrom.status, traded, jarSignedIn }

  // offer: the trade is refused here, so only the booru's own sign-in can help.
  let trades = 0
  await page.route('**/fourier/exchange', (route) => { trades++; return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"refused by the probe"}' }) })
  // The frame signs itself back in through the sign-in server's session
  // (renew above shows that path: asked once, no trade). Forget that
  // session too, so only the offer is left.
  await context.clearCookies({ domain: BOORU_JAR })
  await context.clearCookies({ domain: /auth\.41chan\.net$/ })
  const jarCleared = await jarShape()
  const offerFrom = { ...asked }
  // As in renew, the booru's answer is "not linked" by this probe's hand
  // until its own sign-in window has finished; after that it is real.
  let notYet = true
  await page.route('**/modulation/session_status', (route) => notYet
    ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"matrix":{"linked":false}}' })
    : route.continue())
  await page.waitForTimeout(RECHECK_WAIT_MS)
  await reloadFrame()
  const offered = await waitFor(offerShown)
  if (shotDir) await page.screenshot({ path: join(shotDir, `frame-offer-${engine}.png`) })
  let signedInThere = false
  let askedForName = false
  if (offered) {
    const [popup] = await Promise.all([context.waitForEvent('page', { timeout: 30000 }), page.locator('[data-testid=booru-signin]').click()])
    const end = Date.now() + 60000
    while (Date.now() < end) {
      await popup.waitForTimeout(1000)
      if (!askedForName && (await popup.locator('input[name="password"]').count())) { askedForName = true; await accountSignIn(popup); continue }
      const cont = popup.getByRole('button', { name: /^continue$/i })
      if (await cont.count()) await cont.first().click().catch(() => {})
      const u = popup.url()
      if (BOORU.test(u) && !/\/fourier\/login/.test(u) && (await booruCookies()) > 0) { signedInThere = true; break }
    }
    await popup.waitForTimeout(2000)
    notYet = false
    await popup.close()
    await page.bringToFront()
    // A headless browser does not always tell the page it has focus again;
    // say so the way the window manager would.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  const healed = await waitFor(async () => (await sessionAttr()) === 'ok' && !(await offerShown()))
  steps.offer = { pass: offered && signedInThere && healed && trades > 0, offered, signedInThere, askedForName, healed, tradesRefused: trades, refusalSimulated: true, asked: asked.status - offerFrom.status, jarCleared }
  await page.unroute('**/fourier/exchange')
  await page.unroute('**/modulation/session_status')

  const quiet = await refusals()
  steps.refusals = { pass: quiet.length === 0 && consoleRefusals === 0, reported: quiet.length, console: consoleRefusals, lines: consoleSeen.slice(), notes: Object.fromEntries(consoleNotes) }

  // foreign: a page from elsewhere put into the booru frame.
  const consoleBefore = consoleRefusals
  await page.evaluate((u) => { document.querySelector('iframe.tc-booru-frame-iframe').src = u }, FOREIGN)
  await page.waitForTimeout(5000)
  const after = await refusals()
  if (shotDir) await page.screenshot({ path: join(shotDir, `frame-foreign-${engine}.png`) })
  const foreignInFrame = page.frames().some((f) => f !== page.mainFrame() && f.url().startsWith(FOREIGN) && f.url() !== 'about:blank')
  let shownInFrame = null
  const ff = page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith(FOREIGN))
  if (ff) shownInFrame = await ff.evaluate(() => document.body?.innerText.includes('made-up page') ?? false).catch(() => 'unreadable')
  const hitsWhileFramed = foreignHits
  const control = await context.newPage()
  await control.goto(FOREIGN)
  const controlShown = await control.evaluate(() => document.body.innerText.includes('made-up page'))
  await control.close()
  steps.foreign = {
    pass: hitsWhileFramed === 0 && after.some((r) => r.foreign && /frame-src|child-src/.test(r.directive)) && shownInFrame !== true && controlShown && foreignHits === 1,
    routeHitsWhileFramed: hitsWhileFramed,
    refusalsReported: after.length, foreignRefusals: after.filter((r) => r.foreign).length, directives: [...new Set(after.map((r) => r.directive))],
    consoleRefusalsAdded: consoleRefusals - consoleBefore,
    frameUrlIsForeign: foreignInFrame, madeUpPageShownInFrame: shownInFrame,
    controlTopLevelReached: controlShown, routeHitsTotal: foreignHits,
  }
  ran = true
} catch (e) {
  console.error('probe failed:', String(e?.message ?? e).split('\n')[0])
} finally {
  const out = await signOut(page).catch((e) => ({ error: String(e?.message ?? e).split('\n')[0] }))
  console.error('tcprobe: signed out', JSON.stringify(out))
  await browser.close().catch(() => {})
}
for (const [k, v] of Object.entries(steps)) console.log(`${v.pass ? 'PASS' : 'FAIL'} ${k} ${JSON.stringify({ ...v, pass: undefined })}`)
const all = ran && Object.values(steps).every((s) => s.pass)
console.log(all ? 'ALL PASS' : 'NOT ALL PASS')
process.exit(ran ? (all ? 0 : 1) : 2)
