// Signing the probe account in and OUT of a page, for one-off browser probes.
//
// Not part of `npm run gate`: playwright is not a technetium dependency, and
// the gate never contacts a live server. Callers bring their own playwright
// (on vesper, the fourier-sampling checkout's playwright-core).
//
// Why signOut exists (2026-12-03): every probe run signed tcprobe in from a
// fresh browser context and closed the context without logging out, so each
// run left a live session at the sign-in server. An administrator's password
// reset on tcprobe signed out about 165 of them at once. A probe now ends its
// own session before the context closes, all of it: the app's Log out, which
// revokes the Matrix tokens (client/signOut.ts); then, on the sign-in server's
// account page, this run's device if it is still listed; then the sign-in
// server's own browser session, which a Log out leaves standing (a person's
// browser keeps it; a fresh probe context never comes back to it). Same rule
// as a test removing its own temp folder.
//
// Why the account-page step exists (2026-12-06): 5 sessions from 2026-12-03
// runs were still live three days later. Ending the browser session does NOT
// end the app session signed in from it (measured: the device stayed listed),
// so a run that died before the app's Log out -- a failed step, a hidden Log
// out button -- leaked its device. signOut now ends the device by its id on
// the account page whatever happened before, and throws, naming what is left
// and how to end it, when it cannot. Use probeRun() rather than signIn and
// signOut by hand: it signs out on success, failure and Ctrl-C alike.
//
// The credentials are read from ~/technetium/.env.probe (TC_PROBE_USER,
// TC_PROBE_PASSWORD, mode 0600) and typed with insertText. They are never
// printed, never passed on argv, never put in a URL.
import { readFileSync } from 'node:fs'

const ENV_FILE = new URL('../../.env.probe', import.meta.url)
// The sign-in server's origin, as each page's sign-in found it.
const issuers = new WeakMap()

function creds() {
  const env = Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split('\n')
    .map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]))
  if (!env.TC_PROBE_USER || !env.TC_PROBE_PASSWORD) {
    throw new Error('tcprobe: .env.probe lacks TC_PROBE_USER or TC_PROBE_PASSWORD; ask the coordinator to place the password through the secret drop (id tcprobe-password)')
  }
  return env
}

// The sign-in server's origin and this run's device id, as each page's
// sign-in found them.
const devices = new WeakMap()
const END = /^(Remove device|Sign out|End session)$/

/** Signs tcprobe in at `base` (a Technetium origin with trailing slash) and
 *  waits for the app to settle. Throws when the app is not back at `base`. */
export async function signIn(page, base, settleMs = 12000) {
  const env = creds()
  const onRequest = (r) => {
    const u = new URL(r.url())
    if (/\/authorize$/.test(u.pathname)) { issuers.set(page, u.origin + '/'); page.off('request', onRequest) }
  }
  page.on('request', onRequest)
  await page.goto(base)
  // The closed door offers the sign-in in a panel and, beside it, in its
  // own window: the redirect this sign-in drives is the second.
  await page.getByRole('button', { name: /log in|open in its own window/i }).first().click()
  await page.waitForSelector('input[name="username"]', { timeout: 30000 })
  await page.click('input[name="username"]'); await page.keyboard.insertText(env.TC_PROBE_USER)
  await page.click('input[name="password"]'); await page.keyboard.insertText(env.TC_PROBE_PASSWORD)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(3000)
  const cont = page.getByRole('button', { name: /continue/i })
  if (!page.url().startsWith(base) && await cont.count()) await cont.first().click()
  await page.waitForURL((u) => u.href.startsWith(base), { timeout: 30000 })
  // The app stores its session (and so its device id) only after it has
  // traded the code for tokens: wait for that, so a run that fails from here
  // on still knows which device to end.
  await page.waitForFunction(() => localStorage.getItem('matrix-client:session') !== null, null, { timeout: 30000 }).catch(() => {})
  await rememberDevice(page)
  await page.waitForTimeout(settleMs)
}

/** Signs tcprobe in through the closed door's sign-in PANEL (canon
 *  docs/design/TC_LANDING.md sec 2): the per-browser opt-in is set, the MAS
 *  form is filled inside the frame, and the app must take the code from the
 *  framed callback WITHOUT the top page ever leaving `base`. Answers what it
 *  saw: `topLeft` (any top-level navigation off `base`, which must be none)
 *  and `doorGone` (the door unmounted after sign-in). Also `masPages`: each
 *  {source:'41chan-mas'} message the top page received, as {origin, page,
 *  step} with page kept only when it is a short word and step only in its
 *  shape (null when absent); `speakers`: on the login page, how many of
 *  Fourier's bubbles Tc's area holds and how many MAS shows in the frame;
 *  and `problemSeen`: whether
 *  the panel's "could not be shown here" alert ever rendered. `dwellMs` waits
 *  on the MAS login page before typing, so a dwell past the panel's 8 s
 *  deadline proves the alert stays away. Throws when the sign-in does not
 *  complete. signOut works on it as on signIn. `fresh: false` signs in again
 *  at the door already on screen, with no reload: the way a person signs back
 *  in after a Log out (#2594). `onStage(page, 'login' | 'consent')`, when
 *  given, runs once the login form is up and again once consent is (before
 *  anything is typed or pressed there), for a probe that measures the door on
 *  each MAS page (keys-steady.mjs). */
export async function signInFramed(page, base, settleMs = 12000, dwellMs = 0, { fresh = true, consentShot = null, reach = false, onStage = null } = {}) {
  const env = creds()
  const onRequest = (r) => {
    const u = new URL(r.url())
    if (/\/authorize$/.test(u.pathname)) { issuers.set(page, u.origin + '/'); page.off('request', onRequest) }
  }
  page.on('request', onRequest)
  const topLeft = []
  page.on('framenavigated', (f) => { if (f === page.mainFrame() && !f.url().startsWith(base)) topLeft.push(new URL(f.url()).origin) })
  // Top page only; records the page name, never anything else a message carries.
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.__tcMasPages = []
    window.__tcProblemSeen = false
    addEventListener('message', (e) => {
      const d = e.data
      if (d && typeof d === 'object' && d.source === '41chan-mas') {
        const name = typeof d.page === 'string' && /^[a-z]{1,16}$/.test(d.page) ? d.page : '(not a name)'
        const step = d.step === undefined ? null
          : typeof d.step === 'string' && /^[a-z0-9_]+(\/[a-z0-9_]+)*$/.test(d.step) && d.step.length <= 64 ? d.step : '(not a step)'
        window.__tcMasPages.push({ origin: e.origin, page: name, step })
      }
    })
    new MutationObserver(() => {
      if (!window.__tcProblemSeen && document.querySelector('.tc-door-problem')) window.__tcProblemSeen = true
    }).observe(document, { childList: true, subtree: true })
  })
  if (fresh) {
    await page.goto(base)
    await page.evaluate(() => localStorage.setItem('net.41chan.door_opt_in', '1'))
    await page.reload()
  }
  await page.waitForSelector('iframe.tc-door-frame', { timeout: 30000 })
  const frame = page.frameLocator('iframe.tc-door-frame')
  await frame.locator('input[name="username"]').waitFor({ timeout: 30000 })
  if (dwellMs) await page.waitForTimeout(dwellMs)
  if (onStage) await onStage(page, 'login')
  // Who is speaking on the login page: Tc's area, and MAS's own bubbles in
  // the frame (which stand down when framed, synapse-deploy a6bbe17).
  const speakers = {
    tc: await page.locator('.tc-door-fourier .fc-bubble').count(),
    masShown: await frame.locator('.fc-say').evaluateAll((els) => els.filter((e) => getComputedStyle(e).display !== 'none').length),
    masPresent: await frame.locator('.fc-say').count(),
  }
  await frame.locator('input[name="username"]').click(); await page.keyboard.insertText(env.TC_PROBE_USER)
  await frame.locator('input[name="password"]').click(); await page.keyboard.insertText(env.TC_PROBE_PASSWORD)
  // Consent is known by the page name MAS posts, never by a Continue button:
  // the login page's own submit is a Continue too.
  const mark = await page.evaluate(() => (window.__tcMasPages ?? []).length)
  await page.keyboard.press('Enter')
  const next = await Promise.race([
    page.waitForFunction((m) => (window.__tcMasPages ?? []).slice(m).some((x) => x.page === 'consent'), mark, { timeout: 30000 }).then(() => 'consent', () => 'none'),
    page.waitForFunction(() => localStorage.getItem('matrix-client:session') !== null, null, { timeout: 30000 }).then(() => 'session', () => 'none'),
  ])
  let consent = null
  if (next === 'consent') {
    const cont = frame.getByRole('button', { name: /continue/i }).first()
    await cont.waitFor({ state: 'visible', timeout: 15000 })
    // The column changes shape for consent (door.css): measure once it has.
    await page.locator(".tc-door-panels[data-page='consent']").waitFor({ state: 'attached', timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(600)
    if (onStage) await onStage(page, 'consent')
    consent = await measureConsent(page).catch((e) => ({ error: firstLine(e) }))
    if (consentShot) await page.screenshot({ path: consentShot }).catch(() => {})
    if (reach && consent && !consent.error) consent.reach = await reachConsent(page).catch((e) => ({ error: firstLine(e) }))
    await cont.click()
  }
  await page.waitForFunction(() => localStorage.getItem('matrix-client:session') !== null, null, { timeout: 30000 })
  await rememberDevice(page)
  // The door stays closed through the first sync and slides open once the
  // client is up (src/ui/door.ts doorPhase): wait for that, with a deadline.
  const doorGone = await page.locator('.tc-door').waitFor({ state: 'detached', timeout: 60000 }).then(() => true, () => false)
  await page.waitForTimeout(settleMs)
  const { masPages, problemSeen } = await page.evaluate(() => ({ masPages: window.__tcMasPages ?? [], problemSeen: window.__tcProblemSeen ?? false }))
  return { topLeft, doorGone, masPages, problemSeen, speakers, consent, issuer: issuers.get(page) ?? null }
}

/** Whether the consent page's Continue can be pressed without scrolling
 *  anything (#3240; panels-never-scroll-prefer-paging): the viewport, the
 *  door frame's box, the frame document's own heights and where Continue and
 *  the last of its content end inside it, and whether the column scrolls.
 *  `fits` is Continue inside the frame's visible height AND inside the
 *  viewport, with the frame not scrolled. Geometry only: no text is read. */
async function measureConsent(page) {
  const el = page.locator('iframe.tc-door-frame')
  const box = await el.boundingBox()
  const fr = await (await el.elementHandle()).contentFrame()
  const doc = await fr.evaluate(() => {
    const se = document.scrollingElement || document.documentElement
    const b = [...document.querySelectorAll('button, input[type=submit]')].filter((x) => /continue/i.test(x.textContent || x.value || '')).pop()
    const r = b ? b.getBoundingClientRect() : null
    const bottoms = [...document.body.querySelectorAll('*')].map((x) => x.getBoundingClientRect()).filter((q) => q.height > 0).map((q) => q.bottom)
    return {
      width: se.clientWidth, clientHeight: se.clientHeight, scrollHeight: se.scrollHeight, scrollTop: Math.round(se.scrollTop),
      continueBottom: r ? Math.round(r.bottom + se.scrollTop) : null,
      contentBottom: bottoms.length ? Math.round(Math.max(...bottoms) + se.scrollTop) : null,
    }
  })
  const column = await page.locator('.tc-door-panels').evaluate((e) => ({ clientHeight: e.clientHeight, scrollHeight: e.scrollHeight, page: e.dataset.page ?? null }))
  const vp = page.viewportSize()
  const frameBox = box ? { y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } : null
  const fits = !!frameBox && doc.continueBottom !== null && doc.scrollTop === 0 &&
    doc.continueBottom <= doc.clientHeight && frameBox.y + doc.continueBottom <= vp.height
  return { viewport: vp, frame: frameBox, doc, column, columnScrolls: column.scrollHeight > column.clientHeight + 1, fits }
}

/** On a screen too short for consent to fit (390x664, 375x553, 360x640;
 *  board post 3816), whether a person can still get to Continue: before any
 *  scroll the fold shows there is more below (a line of text, a button or a
 *  box cut by it, not a clean break); then, for a gesture starting on the
 *  frame and one starting beside it in the column, scrolling down brings
 *  Continue whole into view, inside the frame's visible part, the column
 *  and the viewport, and the point at its centre is Continue itself.
 *  Chromium scrolls by TOUCH (CDP touch events, hasTouch on);
 *  Firefox has no touch scroll in Playwright and scrolls by WHEEL, which the
 *  result names. Geometry only: no text is read or returned. */
async function reachConsent(page) {
  const engine = page.context().browser().browserType().name()
  const how = engine === 'chromium' ? 'touch' : 'wheel'
  const el = page.locator('iframe.tc-door-frame')
  const fr = await (await el.elementHandle()).contentFrame()
  const cdp = engine === 'chromium' ? await page.context().newCDPSession(page) : null
  const reset = async () => {
    await page.locator('.tc-door-panels').evaluate((e) => { e.scrollTop = 0 })
    await fr.evaluate(() => { (document.scrollingElement || document.documentElement).scrollTop = 0 })
    await page.waitForTimeout(300)
  }
  // The visible bottom of the frame: the least of the viewport, the column's
  // box and the frame's own box. Returned in the frame document's client
  // coordinates, with the visible top and the left and right edges.
  const view = async () => {
    const box = await el.boundingBox()
    const col = await page.locator('.tc-door-panels').evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } })
    const vp = page.viewportSize()
    const top = Math.max(0, col.top, box.y), bottom = Math.min(vp.height, col.bottom, box.y + box.height)
    const left = Math.max(0, col.left, box.x), right = Math.min(vp.width, col.right, box.x + box.width)
    return { box, col, vp, top: top - box.y, bottom: bottom - box.y, left: left - box.x, right: right - box.x }
  }
  await reset()
  const v0 = await view()
  const fold = Math.round(v0.bottom)
  const cut = await fr.evaluate((f) => {
    const out = { text: 0, button: 0, box: 0 }
    const straddles = (r) => r.height > 0 && r.top < f - 2 && r.bottom > f + 2
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!n.nodeValue || !n.nodeValue.trim()) continue
      const g = document.createRange(); g.selectNodeContents(n)
      for (const r of g.getClientRects()) if (straddles(r)) out.text++
    }
    for (const x of document.body.querySelectorAll('*')) {
      const r = x.getBoundingClientRect()
      if (!straddles(r)) continue
      const cs = getComputedStyle(x)
      if (cs.visibility === 'hidden') continue
      if (x.matches('button, input[type=submit], a')) out.button++
      else if (parseFloat(cs.borderBottomWidth) > 0 || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent' && x !== document.body && x !== document.documentElement)) out.box++
    }
    return out
  }, fold)
  const moreBelow = cut.text + cut.button + cut.box > 0
  const startAt = (where, v) => where === 'frame'
    ? { x: Math.round(v.box.x + v.box.width / 2), y: Math.round(v.box.y + Math.min(v.box.height, v.bottom) * 0.6) }
    : { x: Math.round((v.col.left + v.box.x) / 2), y: Math.round(v.box.y + Math.min(v.box.height, v.bottom) * 0.6) }
  // A finger drag up by 160 px. Input.synthesizeScrollGesture moves nothing
  // in headless Chromium (measured on a plain scroller); raw touch events do.
  const drag = async (c, pg, p) => {
    const at = (y) => [{ x: p.x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }]
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(p.y) })
    for (let i = 1; i <= 10; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p.y - i * 16) }); await pg.waitForTimeout(16) }
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const gesture = async (p) => {
    if (cdp) await drag(cdp, page, p)
    else { await page.mouse.move(p.x, p.y); await page.mouse.wheel(0, 160) }
    await page.waitForTimeout(500)
  }
  // The harness first proves its own gesture scrolls a plain scroller, in a
  // page of this same context; one that moves nothing there says nothing
  // about the door.
  const harness = await (async () => {
    const pg = await page.context().newPage()
    try {
      await pg.setContent('<meta name=viewport content="width=device-width"><div id=s style="height:300px;overflow:auto"><div style="height:2000px"></div></div>')
      await pg.waitForTimeout(300)
      const p = { x: 100, y: 250 }
      if (cdp) { const c = await page.context().newCDPSession(pg); await drag(c, pg, p); await c.detach().catch(() => {}) }
      else { await pg.mouse.move(p.x, p.y); await pg.mouse.wheel(0, 160) }
      await pg.waitForTimeout(500)
      return { scrolled: await pg.evaluate(() => Math.round(document.getElementById('s').scrollTop)) }
    } finally { await pg.close().catch(() => {}) }
  })()
  const cont = async () => fr.evaluate(() => {
    const b = [...document.querySelectorAll('button, input[type=submit]')].filter((x) => /continue/i.test(x.textContent || x.value || '')).pop()
    if (!b) return null
    const r = b.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, hitsSelf: !!at && (at === b || b.contains(at)) }
  })
  const tries = {}
  for (const where of ['frame', 'beside']) {
    await reset()
    const v = await view()
    const p = startAt(where, v)
    const onWhat = await page.evaluate(({ x, y }) => { const a = document.elementFromPoint(x, y); return a ? (a.matches('iframe.tc-door-frame') ? 'frame' : a.closest('.tc-door-panels') ? 'column' : 'outside') : null }, p)
    let n = 0, c = null, vv = v, whole = false
    for (; n < 12; n++) {
      c = await cont(); vv = await view()
      whole = !!c && c.top >= vv.top - 0.5 && c.bottom <= vv.bottom + 0.5 && c.left >= vv.left - 0.5 && c.right <= vv.right + 0.5
      if (whole) break
      await gesture(p)
    }
    const topHit = whole ? await page.evaluate(({ x, y }) => { const a = document.elementFromPoint(x, y); return !!a && a.matches('iframe.tc-door-frame') },
      { x: vv.box.x + (c.left + c.right) / 2, y: vv.box.y + (c.top + c.bottom) / 2 }) : false
    const scrolled = {
      column: await page.locator('.tc-door-panels').evaluate((e) => Math.round(e.scrollTop)),
      frame: await fr.evaluate(() => Math.round((document.scrollingElement || document.documentElement).scrollTop)),
    }
    tries[where] = { start: onWhat, gestures: n, whole, pressable: whole && c.hitsSelf && topHit, scrolled }
  }
  await reset()
  if (cdp) await cdp.detach().catch(() => {})
  return { how, harness, fold, cut, moreBelow, frame: tries.frame, beside: tries.beside }
}

// The device id only, out of the app's stored session; the tokens beside it
// never leave the page.
export async function rememberDevice(page) {
  const id = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('matrix-client:session') ?? 'null')?.deviceId ?? null } catch { return null }
  }).catch(() => null)
  if (id) devices.set(page, id)
  return id
}

/** Ends this page's sign-in, all of it, and answers what ended:
 *  `revoked` is how many token revocations the sign-in server answered 200
 *  (2 = refresh and access token); `device` is how this run's device ended
 *  ('log-out' when the app's Log out took it, 'account-page' when it had to
 *  be ended there, 'not-seen' when the sign-in never got as far as the app
 *  storing one -- and 'never-made' when it never reached the sign-in server);
 *  `browser` is true once the sign-in server's browser session is gone (its
 *  account page asks for a sign-in again). A 200 proves the request was
 *  accepted, not that a live session ended (RFC 7009 2.2): the device check
 *  on the account page is that proof. Every step runs even when one before
 *  it failed; any failure throws at the end, naming what is left. */
export async function signOut(page) {
  const issuer = issuers.get(page)
  if (!issuer) return { revoked: 0, device: 'never-made', browser: true, accountBefore: 'unread', afterLogOut: null } // never reached the sign-in server
  const device = devices.get(page) ?? await rememberDevice(page)
  const problems = []
  let revoked = 0
  let logOutFailed = null // not a problem by itself: the device step below ends what it left
  let afterLogOut = null
  let accountBefore = 'unread'
  try {
    accountBefore = await accountState(page, issuer)
    await markBeforeLogOut(page)
    revoked = await appLogOut(page)
    afterLogOut = await witnessAfterLogOut(page, issuer)
  } catch (e) { logOutFailed = 'app Log out: ' + firstLine(e) }
  let deviceEnded = 'not-seen' // the sign-in never got as far as the app storing a device
  if (device) {
    try { deviceEnded = await endDevice(page, issuer, device) } catch (e) { problems.push('device: ' + firstLine(e)) }
  }
  let browser = false
  try { browser = await endBrowserSession(page, issuer) } catch (e) { problems.push('browser session: ' + firstLine(e)) }
  if (!browser && !problems.some((p) => p.startsWith('browser'))) problems.push('browser session: the account page still opens signed in')
  if (problems.length) {
    if (logOutFailed) problems.unshift(logOutFailed)
    throw new Error(`tcprobe: sign-out left something live (${problems.join('; ')}). ` +
      `Fix: sign in as tcprobe at ${issuer}account/sessions and end every session not in use, then re-run the probe.`)
  }
  return { revoked, device: deviceEnded, browser, accountBefore, afterLogOut, logOutFailed }
}

/** What the next person at this browser meets after a sign-out (#3240), seen
 *  BEFORE anything else ends a session, so the answer is the app's alone:
 *  `next` is the sign-in server page the door's frame opens on (by the page
 *  name it posts), or, with no door, the page the landing's Log in leads to
 *  ('login' when its form asks for a name, 'consent' when its path is
 *  consent's); `account` is 'asks-sign-in' when the account page, opened in a
 *  new tab, shows its sign-in form, else 'open'. Both must be the first for
 *  the sign-in server's browser session to have ended with the app's. */
export async function witnessAfterLogOut(page, issuer) {
  let next = 'none'
  let passed = null
  const door = await page.locator('iframe.tc-door-frame').waitFor({ timeout: 15000 }).then(() => true, () => false)
  if (door) {
    // The door's frame posts the page it shows; the newest name is the answer.
    // The first name posted since the mark (a reload clears the mark and
    // the list together, so both start again from nothing).
    const named = await page.waitForFunction(() => {
      const a = window.__tcMasPages ?? []
      const m = window.__tcLogOutMark ?? 0
      return a.length > m ? a[m].page : null
    }, null, { timeout: 30000 }).then((h) => h.jsonValue(), () => null)
    next = named ?? 'no page name'
    // The session-ended page (#3397) shows first and then clears itself: it
    // sends its own Sign out and reloads to the login form. Its first name
    // is a passage, not the answer, so give it time to settle on the login
    // form, and report every page it passed through.
    if (named && named !== 'login') {
      await page.waitForFunction(() => {
        const a = window.__tcMasPages ?? []
        return a.slice(window.__tcLogOutMark ?? 0).some((x) => x.page === 'login')
      }, null, { timeout: 20000 }).catch(() => {})
      const seen = await page.evaluate(() => (window.__tcMasPages ?? []).slice(window.__tcLogOutMark ?? 0).map((x) => x.page))
      passed = seen
      if (seen.includes('login')) next = 'login'
    }
  } else {
    const login = page.getByRole('button', { name: /log in/i }).first()
    if (await login.isVisible().catch(() => false)) {
      await login.click()
      const form = await page.locator('input[name="username"]').waitFor({ timeout: 20000 }).then(() => true, () => false)
      next = form ? 'login' : /\/consent\b/.test(new URL(page.url()).pathname) ? 'consent' : 'other'
    }
  }
  return { door, next, ...(passed ? { passed } : {}), account: await accountState(page, issuer) }
}

/** 'asks-sign-in' when the sign-in server's account page, opened in a new
 *  top-level tab, shows its sign-in form, else 'open'. Read before Log out as
 *  well as after: a framed sign-in in a browser that partitions cross-site
 *  frames keeps its cookie in the frame's partition, so the top-level page
 *  asks for a sign-in either way and says nothing about the frame's session. */
/** What a sign-in server account page in tab `m` shows: 'asks-sign-in'
 *  (its sign-in form), 'terminated' (the page for a browser session that has
 *  ended while this browser still holds its cookie: the session is over, but
 *  the next person meets that page and a Sign out button, not the login
 *  form; #3396), else 'open'. */
async function readAccountPage(m, timeout = 15000, settle = 0) {
  const form = m.locator('input[name="username"]')
  const ended = m.getByText(/session (has been )?terminated/i).first()
  const first = await form.or(ended).first().waitFor({ timeout }).then(
    async () => (await form.count()) ? 'asks-sign-in' : 'terminated', () => 'open')
  // 'cleared': the session-ended page showed, then cleared itself to the
  // login form within `settle` ms, as eda76df's page does (#3397).
  if (first !== 'terminated' || !settle) return first
  return await form.waitFor({ timeout: settle }).then(() => 'cleared', () => 'terminated')
}

export async function accountState(page, issuer) {
  const m = await page.context().newPage()
  try {
    await m.goto(issuer + 'account/')
    return await readAccountPage(m, 15000, 20000)
  } finally {
    await m.close()
  }
}

/** The #3240 verdict on one signOut result: `fails` (Log out left the
 *  sign-in server's browser session live, or the witness never ran) and
 *  `notes` (what was not discriminating, said rather than counted). */
export function judgeLogOut(out) {
  const fails = []; const notes = []
  const a = out?.afterLogOut
  if (!a) return { fails: ['Log out never reached the witness, so what the next person meets is unmeasured'], notes }
  if (a.next !== 'login') fails.push(`after Log out the sign-in opens on "${a.next}", not the login form`)
  else if (a.passed && a.passed[0] !== 'login') notes.push(`after Log out the door passed through ${JSON.stringify(a.passed)} before settling on the login form`)
  if (out.accountBefore === 'open') {
    if (a.account === 'terminated') fails.push('after Log out the account page shows the sign-in server\'s "Session terminated" page: the session ended, but the page has not cleared itself to the login form')
    else if (a.account === 'cleared') notes.push('after Log out the account page showed "Session terminated" for a moment, then cleared itself to the login form')
    else if (a.account !== 'asks-sign-in') fails.push('after Log out the account page still opens signed in')
  } else {
    notes.push(`the account page read "${out.accountBefore}" before Log out, so it does not discriminate here (a partitioned frame keeps its own cookie); the door's next page is the witness`)
  }
  return { fails, notes }
}

/** Marks where the door's page names stand before a sign-out, so the
 *  witness reads only names posted after it. */
export async function markBeforeLogOut(page) {
  await page.evaluate(() => { window.__tcLogOutMark = (window.__tcMasPages ?? []).length })
}

/** Signs tcprobe in on the sign-in server's own page `m` (the account page's
 *  form), so what a sign-out left can be checked and ended there. */
export async function accountSignIn(m) {
  const env = creds()
  await m.click('input[name="username"]'); await m.keyboard.insertText(env.TC_PROBE_USER)
  await m.click('input[name="password"]'); await m.keyboard.insertText(env.TC_PROBE_PASSWORD)
  await m.keyboard.press('Enter')
  await m.locator('input[name="password"]').waitFor({ state: 'detached', timeout: 20000 })
}

const firstLine = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 160)

export async function appLogOut(page) {
  // Log out sits in the Manage session dropdown, under the avatar in the
  // room list's header (Developer 2026-12-13, board #1374).
  const manage = page.locator('button.tc-manage-session-btn')
  if (!(await manage.isVisible().catch(() => false))) {
    // Bring the room list back.
    const tab = page.locator(".tc-pulltab[data-target='sidebar']")
    if (await tab.count()) await tab.first().click()
    await manage.waitFor({ state: 'visible', timeout: 10000 })
  }
  if ((await manage.getAttribute('aria-expanded')) !== 'true') await manage.click()
  const logout = page.locator('.tc-manage-session-foot button.tc-pill', { hasText: /^Log out$/ })
  await logout.waitFor({ state: 'visible', timeout: 10000 })
  // Where Log out sits from the moment it shows (#3691): run 15 of the loop
  // stalled with the session still stored, so the click never reached the
  // sign-out, and the booru's status line grows from one row to several when
  // its read lands. TCPROBE_SHIFT_SAMPLE=1 samples the button's top for 2 s
  // before clicking and prints the series.
  if (process.env.TCPROBE_SHIFT_SAMPLE === '1') {
    const t0 = Date.now(); const ys = []
    while (Date.now() - t0 < 2000) {
      const b = await logout.boundingBox().catch(() => null)
      const y = b ? Math.round(b.y) : null
      if (!ys.length || ys[ys.length - 1].y !== y) ys.push({ t: Date.now() - t0, y })
      await page.waitForTimeout(25)
    }
    console.log('logout-shift: ' + JSON.stringify(ys))
  }
  let revoked = 0
  // Every request the server-side sign-out makes, by path and how it ended
  // (#3691: one Log out in ten stalled, and "no revoke" did not say which
  // step it stalled behind). Paths only: no host, no query, no body.
  const SIGN_OUT_PATH = /\/modulation\/session_status$|\/graphql$|\/\.well-known\/openid-configuration$|\/oauth2\/revoke$|\/session$|\/fourier\/logout$|\/whoami$|\/oauth2\/token$/
  const trace = []
  const at = Date.now()
  const pathOf = (u) => { try { return new URL(u).pathname } catch { return '?' } }
  const onRequest = (q) => { const p = pathOf(q.url()); if (SIGN_OUT_PATH.test(p)) trace.push({ q, path: p, t: Date.now() - at, end: 'pending' }) }
  const settle = (q, end) => { const e = trace.find((x) => x.q === q); if (e) e.end = `${end} @${Date.now() - at}ms` }
  const onFinished = async (q) => { const r = await q.response().catch(() => null); settle(q, r ? `HTTP ${r.status()}` : 'no response') }
  const onFailed = (q) => settle(q, `failed: ${q.failure()?.errorText ?? '?'}`)
  const lines = []
  const onConsole = (m) => { if (/^\[sign-out\]|^\[mas\]/.test(m.text())) lines.push(m.text().replace(/https?:\/\/[^ )"]+/g, '<url>').slice(0, 200)) }
  page.on('request', onRequest); page.on('requestfinished', onFinished); page.on('requestfailed', onFailed); page.on('console', onConsole)
  const done = new Promise((resolve) => {
    const onResponse = (r) => {
      if (/\/oauth2\/revoke\b/.test(r.url()) && r.status() === 200 && ++revoked === 2) {
        page.off('response', onResponse); resolve()
      }
    }
    page.on('response', onResponse)
    setTimeout(resolve, 20000)
  })
  await logout.click()
  await done
  if (revoked < 2) {
    // What the page held when the revocation had not come: whether the click
    // reached the app at all (the local sign-out clears the record at once),
    // and which request the server-side half was waiting on.
    const state = await page.evaluate(() => ({
      sessionStored: localStorage.getItem('matrix-client:session') !== null,
      landing: !!document.querySelector('.tc-door') || [...document.querySelectorAll('button')].some((b) => /log in/i.test(b.textContent ?? '')),
      running: /Signing you out of the booru/.test(document.body.innerText),
      manageOpen: document.querySelector('button.tc-manage-session-btn')?.getAttribute('aria-expanded') ?? 'absent',
    })).catch((e) => ({ unreadable: firstLine(e) }))
    console.log('logout-trace:', JSON.stringify({ revoked, ...state, requests: trace.map(({ path, t, end }) => ({ path, t, end })), lines }))
  }
  page.off('request', onRequest); page.off('requestfinished', onFinished); page.off('requestfailed', onFailed); page.off('console', onConsole)
  // Signed out again: today's landing has a Log in button; the closed door
  // (a browser that opted in) has its sign-in panel instead.
  // Named, so a failure says which step stalled (#3613 run 6 read only
  // "locator.waitFor: Timeout 15000ms exceeded").
  await page.getByRole('button', { name: /log in/i }).or(page.locator('.tc-door')).first()
    .waitFor({ timeout: 15000 })
    .catch((e) => { throw new Error(`no signed-out screen 15 s after Log out (revoke 200s seen: ${revoked} of 2): ${firstLine(e)}`) })
  return revoked
}

/** Ends this run's device on the account page if it is still listed there,
 *  and answers 'log-out' (already gone) or 'account-page' (ended here). */
async function endDevice(page, issuer, device) {
  const m = await page.context().newPage()
  try {
    const listed = async () => {
      await m.goto(issuer + 'account/sessions'); await m.waitForTimeout(2000)
      if (await m.locator('input[name="username"]').count()) {
        // The sign-out ended the browser session too (#3240): sign in here to
        // check the device; endBrowserSession then ends this sign-in.
        await accountSignIn(m)
        await m.goto(issuer + 'account/sessions'); await m.waitForTimeout(2000)
        if (await m.locator('input[name="username"]').count()) throw new Error('the account page still asks for a sign-in after signing in there, so the device cannot be checked')
      }
      return m.locator('section, li, article').filter({ hasText: device }).filter({ has: m.getByRole('button', { name: END }) }).last()
    }
    let card = await listed()
    if (!(await card.count())) return 'log-out'
    await card.getByRole('button', { name: END }).first().click()
    await m.getByRole('dialog').getByRole('button', { name: END }).click({ timeout: 10000 })
    await m.waitForTimeout(2000)
    card = await listed()
    if (await card.count()) throw new Error('still listed after ending it on the account page')
    return 'account-page'
  } finally {
    await m.close()
  }
}

/** Ends the sign-in server's browser session this page's sign-in made, from
 *  the account page's list of browsers (the one marked Current). */
async function endBrowserSession(page, issuer) {
  const m = await page.context().newPage()
  try {
    await m.goto(issuer + 'account/sessions/browsers')
    // Already gone: the sign-in form, or the page the sign-in server shows
    // for a browser session that has ended (its cookie still points at it).
    if ((await readAccountPage(m, 5000)) !== 'open') return true
    const remove = m.getByRole('button', { name: 'Remove device' })
    const card = m.locator('section, li, article').filter({ hasText: 'Current' }).filter({ has: remove }).last()
    await card.waitFor({ timeout: 15000 }).catch(async (e) => {
      if (process.env.TCPROBE_DEBUG) console.log('DEBUG', m.url().replace(issuer, '<issuer>/'), (await m.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500))
      throw e
    })
    await card.getByRole('button', { name: 'Remove device' }).click()
    await m.getByRole('dialog').getByRole('button', { name: 'Remove device' }).click()
    await m.waitForTimeout(2000)
    await m.goto(issuer + 'account/')
    return (await readAccountPage(m)) !== 'open'
  } finally {
    await m.close()
  }
}

/** One probe run: `browserType` (playwright's firefox or chromium) launched,
 *  a fresh context, tcprobe signed in at `base`, `fn(page)`, and a sign-out
 *  whatever happened -- `fn` throwing, the sign-in failing halfway, or
 *  Ctrl-C / SIGTERM. The browser is launched here, with playwright's own
 *  signal handlers OFF: left on, they close the browser at the signal, before
 *  the sign-out can use it (measured 2026-12-06). Answers fn's result; a failed
 *  sign-out is thrown after fn's own error is printed, so neither hides the
 *  other. */
export async function probeRun(browserType, base, fn, { launch = {}, context = {}, settleMs, onContext = null } = {}) {
  const browser = await browserType.launch({ ...launch, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
  const ctx = await browser.newContext(context)
  if (onContext) await onContext(ctx) // e.g. serveDist, before the first navigation
  const page = await ctx.newPage()
  let cleaning = null
  const cleanUp = () => (cleaning ??= signOut(page).finally(() => browser.close().catch(() => {})))
  let signalled = false
  const onSignal = (sig) => {
    signalled = true
    console.error(`tcprobe: ${sig}, signing out before exit`)
    cleanUp().then((r) => console.error('tcprobe: signed out', JSON.stringify(r)), (e) => console.error(firstLine(e)))
      .finally(() => process.exit(130))
  }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, onSignal)
  let failed = null
  let result
  try {
    await signIn(page, base, settleMs)
    result = await fn(page)
  } catch (e) {
    failed = e
  } finally {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(sig, onSignal)
  }
  if (signalled) return new Promise(() => {}) // the signal handler signs out and exits
  let out
  try { out = await cleanUp() } catch (e) {
    if (failed) console.error('tcprobe: the probe failed first:', firstLine(failed))
    throw e
  }
  console.error('tcprobe: signed out', JSON.stringify(out))
  if (failed) throw failed
  return result
}

/** The account's live devices, as the homeserver lists them. Development
 *  builds only: it reads the client the dev server exposes on window. */
export async function countDevices(page) {
  return page.evaluate(async () => {
    const c = window.mxClient
    if (!c) throw new Error('countDevices needs a development build (window.mxClient)')
    return (await c.getDevices()).devices.length
  })
}
