// The door's second sign-in, driven through geckodriver (Marionette), not
// Playwright (Juggler). Board #3120, topic tc-door-firefox.
//
//   node tools/probe/door-marionette.mjs <base-with-trailing-slash> <shots-dir> [runs]
//
// Why this exists: Playwright's Firefox loses its handle on the door's
// cross-origin frame after the frame is reset (#3119), so its count of bad
// second sign-ins measured the harness. This drives the installed Firefox
// through the standard WebDriver protocol with a fresh default profile (only
// -headless on the command line, no preferences set) and takes exactly a
// person's steps: open the page, sign in at the door, Log out in the app
// (which must end the sign-in server's browser session, so the door opens on
// the login form, #3240), and sign in again at the same door WITHOUT
// reloading and WITHOUT touching the frame. Where consent shows, its Continue
// must be inside the frame without scrolling (#3240). A screenshot of the second login form is saved per run, taken before
// anything is typed. Each run ends with the account signed out everywhere: the
// app's Log out, then the sign-in server's browser session removed from its
// account page, and the device checked gone.
//
// Needs geckodriver on PATH or at GECKODRIVER (vesper: the firefox snap's
// /snap/bin/geckodriver, which drives /snap/bin/firefox). The probe account's
// credentials come from .env.probe and are never printed. No address is
// printed either: paths only.
//
// Exit 0 every run good, 1 a run bad (a page fault: the door did not offer
// the login form again, or the second sign-in did not complete), 2 usage,
// 3 the harness failed before the page could be judged (geckodriver or the
// browser would not start), 4 a sign-out left something live.

import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'

const [base, shots, runsArg] = process.argv.slice(2)
if (!base || !/^https:\/\/.+\/$/.test(base) || !shots) {
  console.error('usage: node tools/probe/door-marionette.mjs <https base with trailing slash> <shots dir> [runs=5]')
  process.exit(2)
}
// 'sweep' instead of a run count: sign in on the account page and end every
// session the probe account has listed, then that browser session (the fix a
// CLEANUP exit names). Prints counts only.
const SWEEP = runsArg === 'sweep'
const RUNS = SWEEP ? 0 : Number(runsArg ?? 5)
mkdirSync(shots, { recursive: true })

const env = Object.fromEntries(readFileSync(new URL('../../.env.probe', import.meta.url), 'utf8').split('\n')
  .map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]))
if (!env.TC_PROBE_USER || !env.TC_PROBE_PASSWORD) {
  console.error('door-marionette: .env.probe lacks TC_PROBE_USER or TC_PROBE_PASSWORD; ask the coordinator for the secret drop (id tcprobe-password)')
  process.exit(2)
}

const ELEM = 'element-6066-11e4-a52e-4f735466cecf'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pathOf = (u) => { try { const x = new URL(u); return x.protocol === 'about:' ? u : x.pathname } catch { return '(no url)' } }
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200)

// --- geckodriver ---------------------------------------------------------
// The snap's Firefox can only write under ~/snap/firefox, so the profile root
// lives there; each run's profile is a fresh one geckodriver makes and removes.
const port = 4600 + Math.floor(Math.random() * 300)
const profileRoot = mkdtempSync(join(homedir(), 'snap/firefox/common/tc-door-mn-'))
const gd = spawn(process.env.GECKODRIVER ?? 'geckodriver', ['--port', String(port), '--profile-root', profileRoot], { stdio: ['ignore', 'ignore', 'pipe'] })
let gdDead = null
gd.on('exit', (c) => { gdDead = c })
// Drain geckodriver's stderr (a full pipe would stall it) and keep its tail,
// so a browser that will not start says why.
let gdErr = ''
gd.stderr.on('data', (d) => { gdErr = (gdErr + d).slice(-2000) })
const gdTail = () => gdErr.trim().split('\n').slice(-3).join(' | ').slice(0, 300)
const W = `http://127.0.0.1:${port}`

async function wd(method, path, body, ms = 60000) {
  let r
  for (let i = 0; ; i++) {
    try {
      r = await fetch(W + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ms) })
      break
    } catch (e) {
      if (i < 20 && gdDead === null && /ECONNREFUSED|fetch failed/.test(String(e?.cause ?? e))) { await sleep(250); continue }
      throw new Error(`webdriver ${method} ${path.replace(/^\/session\/[^/]+/, '')}: ${firstLine(e)}`)
    }
  }
  const j = await r.json()
  if (j.value && j.value.error) throw new Error(`webdriver ${path.replace(/^\/session\/[^/]+/, '')}: ${j.value.error}: ${String(j.value.message).split('\n')[0].slice(0, 160)}`)
  return j.value
}

function session(id) {
  const S = (p) => `/session/${id}${p}`
  const js = (script, ...args) => wd('POST', S('/execute/sync'), { script, args })
  const find = async (css, from) => {
    const r = await wd('POST', S(from ? `/element/${from}/elements` : '/elements'), { using: 'css selector', value: css })
    return r.map((e) => e[ELEM])
  }
  const xfind = async (xpath) => (await wd('POST', S('/elements'), { using: 'xpath', value: xpath })).map((e) => e[ELEM])
  const until = async (ms, what, fn) => {
    const end = Date.now() + ms
    for (;;) {
      const v = await fn().catch(() => null)
      if (v) return v
      if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`)
      await sleep(300)
    }
  }
  return {
    id, js, find, xfind, until,
    go: (url) => wd('POST', S('/url'), { url }, 90000),
    url: () => wd('GET', S('/url')),
    // As Playwright does before a click: wait until the element's box holds
    // still (a popup that is still animating open cannot be scrolled to), then
    // press. A box that never settles is pressed anyway and its error stands.
    click: async (el) => {
      let last = ''
      for (let i = 0; i < 50; i++) {
        const box = await js('var r = arguments[0].getBoundingClientRect(); return [r.left, r.top, r.width, r.height].join(",")', { [ELEM]: el }).catch(() => '')
        if (box && box === last) break
        last = box; await sleep(100)
      }
      return wd('POST', S(`/element/${el}/click`), {})
    },
    type: (el, text) => wd('POST', S(`/element/${el}/value`), { text }),
    displayed: (el) => wd('GET', S(`/element/${el}/displayed`)),
    attr: (el, n) => wd('GET', S(`/element/${el}/attribute/${n}`)),
    toFrame: (el) => wd('POST', S('/frame'), { id: { [ELEM]: el } }),
    toTop: () => wd('POST', S('/frame'), { id: null }),
    shot: () => wd('GET', S('/screenshot')),
    refresh: () => wd('POST', S('/refresh'), {}, 90000),
    newWindow: () => wd('POST', S('/window/new'), { type: 'tab' }),
    toWindow: (handle) => wd('POST', S('/window'), { handle }),
    handle: () => wd('GET', S('/window')),
    closeWindow: () => wd('DELETE', S('/window')),
    end: () => wd('DELETE', S('')),
  }
}

// --- the person's steps ---------------------------------------------------

// Top page only; records each sign-in page's name, nothing else a message carries.
const LISTEN = `if (!window.__tcMasPages) { window.__tcMasPages = [];
  addEventListener('message', (e) => { const d = e.data;
    if (d && typeof d === 'object' && d.source === '41chan-mas')
      window.__tcMasPages.push(typeof d.page === 'string' && /^[a-z]{1,16}$/.test(d.page) ? d.page : '(not a name)') }) }
  return window.__tcMasPages.length`

async function doorFrame(s, ms) {
  return s.until(ms, 'the door frame', async () => (await s.find('iframe.tc-door-frame'))[0] ?? null)
}

/** In the door frame: wait for the login form; optionally screenshot it
 *  before typing; sign in. Answers where the frame was if the form never came. */
async function signInAtDoor(s, label, shotFile) {
  const frame = await doorFrame(s, 30000)
  await s.toFrame(frame)
  let user
  try {
    user = await s.until(30000, 'the login form in the door', async () => (await s.find('input[name="username"]'))[0] ?? null)
  } catch (e) {
    const where = await s.js('return location.pathname').catch(() => '(frame gives no answer)')
    await s.toTop()
    throw new Error(`${label}: no login form in the door; the frame is at ${where}`)
  }
  await s.toTop()
  if (shotFile) writeFileSync(shotFile, Buffer.from(await s.shot(), 'base64'))
  await s.toFrame(frame)
  await s.click(user); await s.type(user, env.TC_PROBE_USER)
  const pw = (await s.find('input[name="password"]'))[0]
  await s.click(pw); await s.type(pw, env.TC_PROBE_PASSWORD + '\uE007')
  await s.toTop()
  // The consent page may follow the password, and it arrives when MAS answers,
  // not on a clock: until the session is stored, look for its Continue and
  // press it once.
  let pressed = false
  const seen = []
  const seenAll = () => seen.filter((x, i) => x !== seen[i - 1]).join(',')
  const stored = () => s.js("return localStorage.getItem('matrix-client:session') !== null")
  try {
    await s.until(45000, `${label}: the app's stored session`, async () => {
      if (await stored()) return true
      if (pressed && seen.length > 40) return false
      const f2 = (await s.find('iframe.tc-door-frame'))[0]
      if (!f2) return false
      let cont = null
      try {
        await s.toFrame(f2)
        // The login page has a Continue of its own (its submit): press only
        // the consent page's, once, and only when that document has loaded.
        const at = await s.js('return location.pathname.split("/")[1] + (document.readyState === "complete" ? "" : "~")').catch(() => '?')
        seen.push(at)
        if (at === 'consent' && !pressed) {
          cont = (await s.xfind("//button[contains(translate(normalize-space(.),'CONTINUE','continue'),'continue')]").catch(() => []))[0] ?? null
          if (cont) {
            // Consent must fit (#3240): measured where it stands, before
            // anything scrolls. Geometry only, no text.
            const fit = await s.js("const d = document.scrollingElement || document.documentElement; return { client: d.clientHeight, scroll: d.scrollHeight, top: d.scrollTop, cont: Math.round(arguments[0].getBoundingClientRect().bottom) }", { [ELEM]: cont }).catch(() => null)
            if (fit) { fit.fits = fit.top === 0 && fit.cont <= fit.client; consentFits.push(fit) }
            // A WebDriver click below a frame's fold answers OK and does not
            // submit (measured 2026-12-24: no submit event fired), so the
            // button is scrolled into view, clicked, and pressed with Enter if
            // the form still has not gone.
            await s.js("window.__sub = 'none'; document.addEventListener('submit', function () { window.__sub = 'fired' }, true); arguments[0].scrollIntoView({ block: 'center' })", { [ELEM]: cont }).catch(() => {})
            await sleep(300)
            await s.click(cont); pressed = true; seen.push('click')
            await sleep(2500)
            if (await s.js('return window.__sub || "gone"').catch(() => 'gone') === 'none') {
              seen.push('enter')
              await s.type(cont, '\uE007').catch((x) => seen.push('?' + firstLine(x)))
              await sleep(2500)
            }
          }
        }
      } catch { /* the frame is between documents; look again */ }
      await s.toTop().catch(() => {})
      return false
    })
  } catch (e) {
    // Say where it stood: the page names the frame posted, the frame's path,
    // and whether the form is still up (counts only; no text, no credentials).
    const names = await s.js('return (window.__tcMasPages || []).slice()').catch(() => '(no answer)')
    const top = await s.js('return location.pathname').catch(() => '(no answer)')
    let inFrame = '(no frame)'
    const f3 = (await s.find('iframe.tc-door-frame').catch(() => []))[0]
    if (f3) {
      inFrame = await s.toFrame(f3).then(() => s.js(`return location.pathname + ' pw=' + document.querySelectorAll('input[type=password]').length + ' alerts=' + document.querySelectorAll('[role=alert],.cpd-form-message--error,.errors,.error').length + ' buttons=' + Array.from(document.querySelectorAll('button')).map((b) => (b.textContent || '').trim().toLowerCase().replace(/[^a-z ]/g, '').slice(0, 20)).join('/')`)).catch((x) => '(frame gives no answer: ' + firstLine(x) + ')')
      await s.toTop().catch(() => {})
    }
    throw new Error(`${firstLine(e)}; names=${JSON.stringify(names)} top=${top} frame=${inFrame} pressed=${pressed} seen=${seenAll()}`)
  }
  trails.push(seenAll())
  const device = await s.js("try { return JSON.parse(localStorage.getItem('matrix-client:session')).deviceId ?? null } catch (e) { return null }")
  await s.until(60000, `${label}: the door to open`, async () => (await s.find('.tc-door')).length === 0)
  return device
}

async function appLogOut(s) {
  // A dead token can sign the app out on its own; then the door is already back.
  if (await s.js("return localStorage.getItem('matrix-client:session') === null") && (await s.find('.tc-door')).length > 0) return 'the app had signed itself out'
  let manage = (await s.find('button.tc-manage-session-btn'))[0]
  if (!manage || !(await s.displayed(manage))) {
    const tab = (await s.find(".tc-pulltab[data-target='sidebar']"))[0]
    if (tab) await s.click(tab)
    manage = await s.until(10000, 'the Manage session button', async () => {
      const m = (await s.find('button.tc-manage-session-btn'))[0]
      return m && await s.displayed(m) ? m : null
    })
  }
  // DOOR_DOCK=<corner> puts the site dock there first, so Log out is pressed
  // with the dock where it covered the button before (board #3605: bottom-left
  // at 1366x682 hid Log out in run 5 of the first batch).
  const dockAt = process.env.DOOR_DOCK
  if (dockAt) { await s.js('var d = document.querySelector("fourier-dock"); if (d) d.place(arguments[0])', dockAt); await sleep(300) }
  if ((await s.attr(manage, 'aria-expanded')) !== 'true') await s.click(manage)
  const logout = await s.until(10000, 'Log out', async () => {
    for (const b of await s.find('.tc-manage-session-foot button.tc-pill')) {
      if ((await s.js('return arguments[0].textContent.trim()', { [ELEM]: b })) === 'Log out') return b
    }
    return null
  })
  const where = dockAt ? ' (dock ' + dockAt + ' at ' + await s.js("var d = document.querySelector('fourier-dock'), r = d && d.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : 'none'") + ', popup at ' + await s.js("var p = document.querySelector('.tc-anchored-pop.tc-manage-session'), r = p && p.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : 'none'") + ')' : ''
  try {
    await s.click(logout)
  } catch (e) {
    // Where the button stood: its box, the viewport, and the nearest ancestor
    // that clips (class name and box only).
    const geo = await s.js(`var b = arguments[0], r = b.getBoundingClientRect(), box = (q) => [q.left, q.top, q.width, q.height].map(Math.round).join(','); var a = b.parentElement, clip = 'none'; while (a) { var cs = getComputedStyle(a); if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') { clip = String(a.className).split(' ')[0] + '@' + box(a.getBoundingClientRect()) + ':' + cs.overflowY; break } a = a.parentElement } var o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), over = o ? o.tagName.toLowerCase() + '.' + String(o.className).split(' ')[0] + '@' + box(o.getBoundingClientRect()) : 'none'; return 'over=' + over + ' btn=' + box(r) + ' vp=' + innerWidth + 'x' + innerHeight + ' clip=' + clip`, { [ELEM]: logout }).catch((x) => '?' + firstLine(x))
    throw new Error(`${firstLine(e)} [${geo}]`)
  }
  await s.until(30000, 'the stored session to go', () => s.js("return localStorage.getItem('matrix-client:session') === null"))
  await s.until(15000, 'the door to come back', async () => (await s.find('.tc-door')).length > 0)
  // Back means closed with its sign-in panel up, not the bare door: the same
  // test door-live.mjs makes. A shot taken before this showed only the shut
  // door in two of five runs (2026-12-24), so it is awaited, and a door that
  // never shows its sign-in is the page's fault.
  const state = "var d = document.querySelector('.tc-door'), p = document.querySelector('.tc-door-panels'); return (d ? d.dataset.closing : 'none') + '/' + (p ? Number(getComputedStyle(p).opacity) : 'none')"
  await s.until(15000, 'the door to stand closed with its sign-in up', async () => (await s.js(state)) === 'false/1')
    .catch(async () => { throw new Error('after Log out the door did not show its sign-in; closing/panel opacity: ' + await s.js(state).catch(() => '?')) })
  await sleep(400)
  return 'logged out, door back' + where
}

/** The sign-in server's side, from a second tab: the browser session removed
 *  (the one marked Current) and the device checked gone. */
async function endServerSide(s, issuer, devices) {
  const home = await s.handle()
  const tab = await s.newWindow()
  await s.toWindow(tab.handle)
  const problems = []
  try {
    const asksSignIn = async () => (await s.find('input[name="username"]')).length > 0
    await s.go(issuer + 'account/sessions/browsers')
    let browser = 'already-gone'
    const ended = []
    // Log out now ends this browser's session, so the account page may open on
    // the session-ended page, which signs itself out and reloads to the sign-in
    // form (synapse-deploy eda76df). Read the page only once it has settled on
    // one of the two shapes; reading it at once took that passage for "signed in".
    const current = "(//*[self::section or self::li or self::article][contains(., 'Current')]//button[normalize-space()='Remove device'])[last()]"
    const settled = await s.until(30000, 'the account page to settle (sign-in form or the Current browser card)', async () =>
      (await asksSignIn()) ? 'asks' : ((await s.xfind(current)).length ? 'open' : null))
    if (settled === 'open') {
      for (const d of devices) {
        try { ended.push(await endDevice(s, issuer, d)) } catch (e) { problems.push('device: ' + firstLine(e)) }
      }
      await s.go(issuer + 'account/sessions/browsers')
      const btn = await s.until(15000, 'the Current browser card', async () => (await s.xfind(current))[0] ?? null)
      await s.click(btn)
      const confirm = await s.until(10000, 'the Remove device confirmation', async () =>
        (await s.xfind("//*[@role='dialog']//button[normalize-space()='Remove device']"))[0] ?? null)
      await s.click(confirm)
      await sleep(2000)
      browser = 'account-page'
    }
    await s.go(issuer + 'account/')
    const gone = await s.until(15000, 'the account page to ask for a sign-in', asksSignIn).then(() => true, () => false)
    if (!gone) problems.push('browser session: the account page still opens signed in')
    return { browser, gone, devices: ended, problems }
  } catch (e) {
    problems.push('browser session: ' + firstLine(e))
    return { browser: 'unknown', gone: false, problems }
  } finally {
    await s.closeWindow().catch(() => {})
    await s.toWindow(home).catch(() => {})
  }
}

const END = "normalize-space()='Remove device' or normalize-space()='Sign out' or normalize-space()='End session'"

/** On the signed-in account page: ends this device if it is still listed and
 *  answers 'log-out' (the app's Log out had ended it) or 'account-page'. A
 *  device id is letters and digits only, so it is safe inside the xpath. */
async function endDevice(s, issuer, device) {
  if (!/^[A-Za-z0-9]+$/.test(device)) throw new Error('a device id that is not letters and digits')
  const card = async () => {
    await s.go(issuer + 'account/sessions'); await sleep(2000)
    if ((await s.find('input[name="username"]')).length) throw new Error('the account page asks for a sign-in, so the device cannot be checked')
    return (await s.xfind(`(//*[self::section or self::li or self::article][contains(., '${device}')]//button[${END}])[last()]`))[0] ?? null
  }
  const btn = await card()
  if (!btn) return 'log-out'
  await s.click(btn)
  const confirm = await s.until(10000, 'the end-session confirmation', async () => (await s.xfind(`//*[@role='dialog']//button[${END}]`))[0] ?? null)
  await s.click(confirm)
  await sleep(2000)
  if (await card()) throw new Error('still listed after ending it on the account page')
  return 'account-page'
}

// --- runs ----------------------------------------------------------------

const results = []
const trails = [] // per sign-in: the frame pages seen and how consent was pressed
const consentFits = [] // per consent shown: the frame's own geometry before any scroll
let harnessFail = null
let cleanupFail = false
// Wait for geckodriver to answer /status, with a deadline and a liveness check:
// the snap's first start can take longer than the fetch retry allows.
async function gdReady(ms = 30000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (gdDead !== null) return `geckodriver exited ${gdDead}: ${gdTail()}`
    try { const r = await fetch(W + '/status', { signal: AbortSignal.timeout(2000) }); if (r.ok) return null } catch { /* not up yet */ }
    await sleep(250)
  }
  return `geckodriver did not answer /status in ${ms / 1000}s: ${gdTail()}`
}
try {
  harnessFail = await gdReady()
  if (!harnessFail && SWEEP) {
    const cap = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'], prefs: {} } } } }, 120000)
    const s = session(cap.sessionId)
    try {
      await s.go(base)
      await s.js("localStorage.setItem('net.41chan.door_opt_in', '1')")
      await s.refresh()
      const issuer = await s.js('const u = new URL(arguments[0].src); return u.origin + "/"', { [ELEM]: await doorFrame(s, 30000) })
      await s.go(issuer + 'account/')
      const user = await s.until(30000, 'the account sign-in form', async () => (await s.find('input[name="username"]'))[0] ?? null)
      await s.click(user); await s.type(user, env.TC_PROBE_USER)
      const pw = (await s.find('input[name="password"]'))[0]
      await s.click(pw); await s.type(pw, env.TC_PROBE_PASSWORD + '\uE007')
      await s.until(30000, 'the account page, signed in', async () => (await s.find('input[name="username"]')).length === 0 && (await s.find('input[name="password"]')).length === 0)
      let ended = 0
      for (let i = 0; i < 30; i++) {
        await s.go(issuer + 'account/sessions'); await sleep(2000)
        const btn = (await s.xfind(`(//*[self::section or self::li or self::article][not(contains(., 'Current'))]//button[${END}])[1]`))[0]
        if (!btn) break
        await s.click(btn)
        await s.click(await s.until(10000, 'the end-session confirmation', async () => (await s.xfind(`//*[@role='dialog']//button[${END}]`))[0] ?? null))
        await sleep(2000); ended++
      }
      const srv = await endServerSide(s, issuer, [])
      console.log('sweep: ended ' + ended + ' session(s); browser ' + srv.browser + ', account page asks for a sign-in: ' + srv.gone)
      if (!srv.gone || srv.problems.length) cleanupFail = true
    } catch (e) { console.log('sweep: ' + firstLine(e)); cleanupFail = true } finally { await s.end().catch(() => {}) }
  }
  for (let n = 1; !harnessFail && n <= RUNS; n++) {
    let s
    try {
      const cap = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'], prefs: {} } } } }, 120000)
      s = session(cap.sessionId)
      // DOOR_WINDOW=WxH sizes the window (consent must fit at 1280x682, #3240).
      const win = /^(\d+)x(\d+)$/.exec(process.env.DOOR_WINDOW ?? '')
      if (win) await wd('POST', `/session/${cap.sessionId}/window/rect`, { width: +win[1], height: +win[2] }, 30000)
      if (n === 1 && win) console.log('window:', JSON.stringify(await wd('GET', `/session/${cap.sessionId}/window/rect`, undefined, 30000)))
      if (n === 1) console.log('engine:', cap.capabilities.browserName, cap.capabilities.browserVersion, 'via geckodriver/Marionette, default profile, -headless')
    } catch (e) { harnessFail = 'browser would not start: ' + firstLine(e) + (gdErr ? ' -- geckodriver: ' + gdTail() : ''); break }
    const r = { run: n, ok: false, steps: [] }
    trails.length = 0
    consentFits.length = 0
    let issuer = null, devices = []
    try {
      await s.go(base)
      await s.js("localStorage.setItem('net.41chan.door_opt_in', '1')")
      await s.refresh()
      const frame = await doorFrame(s, 30000)
      issuer = await s.js('const u = new URL(arguments[0].src); return u.origin + "/"', { [ELEM]: frame })
      await s.js(LISTEN)
      devices.push(await signInAtDoor(s, 'first sign-in', null)); r.steps.push('signed in')
      const urlBefore = await s.url()
      await s.js(LISTEN)
      const before = await s.js('return window.__tcMasPages.length')
      // Signing out is one of a person's steps: Log out in the app. It ends
      // the sign-in server's browser session too (#3240), so the door's new
      // frame must open on the login form, not consent. Until #3240 the app
      // left that session live and this probe removed it on the account page
      // first. Nothing here touches the door's frame.
      r.steps.push(await appLogOut(s))
      // The frame may pass through the session-ended page, which signs itself
      // out and reloads to the login form (synapse-deploy eda76df). The pass
      // is reaching the login form (#3555); what it passed through is kept.
      await s.until(30000, 'the login form in the door after Log out', async () => s.js('return window.__tcMasPages.slice(arguments[0]).includes("login") || null', before)).catch(() => null)
      const passedNames = await s.js('return window.__tcMasPages.slice(arguments[0])', before)
      r.afterLogOut = passedNames.includes('login') ? 'login' : (passedNames[passedNames.length - 1] ?? 'no page name')
      if (passedNames.length && passedNames[0] !== 'login') r.passedThrough = passedNames.slice(0, passedNames.indexOf('login') < 0 ? undefined : passedNames.indexOf('login'))
      if (r.afterLogOut !== 'login') throw new Error(`after Log out the door opens on "${r.afterLogOut}", not the login form (#3240); names seen: ${JSON.stringify(passedNames)}`)
      r.steps.push('door opened on the login form')
      const shot = join(shots, `run-${n}-second-login.png`)
      devices.push(await signInAtDoor(s, 'second sign-in', shot)); r.steps.push('second login form shown (screenshot), signed in again')
      const urlAfter = await s.url()
      const names = await s.js('return window.__tcMasPages.slice(arguments[0])', before)
      const stillSamePage = await s.js('return !!window.__tcMasPages')
      r.noReload = stillSamePage && pathOf(urlBefore) === pathOf(urlAfter)
      r.names = names
      r.distinctDevices = !!devices[0] && !!devices[1] && devices[0] !== devices[1]
      r.shot = shot
      r.consentFits = consentFits.slice()
      const tight = r.consentFits.filter((f) => !f.fits)
      r.ok = r.noReload && !tight.length
      if (!r.noReload) r.why = 'the page reloaded between the sign-ins'
      else if (tight.length) r.why = 'consent does not fit its frame: ' + JSON.stringify(tight)
    } catch (e) {
      r.why = String(e?.message ?? e).split('\n')[0].slice(0, 700)
    }
    // Sign out whatever happened.
    try {
      if (await s.js("return localStorage.getItem('matrix-client:session') !== null").catch(() => false)) { await appLogOut(s); r.steps.push('logged out') }
    } catch (e) { r.cleanup = ['app Log out: ' + firstLine(e)] }
    if (issuer) {
      const srv = await endServerSide(s, issuer, devices.filter(Boolean))
      r.server = { browser: srv.browser, gone: srv.gone, devices: srv.devices }
      if (srv.problems.length) r.cleanup = [...(r.cleanup ?? []), ...srv.problems]
    }
    if (r.cleanup?.length) cleanupFail = true
    await s.end().catch(() => {})
    results.push(r)
    console.log(`run ${n}: ${r.ok ? 'GOOD' : 'BAD'} ` + JSON.stringify({ steps: r.steps, names: r.names, noReload: r.noReload, afterLogOut: r.afterLogOut, consentFits: r.consentFits, newDevice: r.distinctDevices, signedOut: r.server, consent: trails.slice(), why: r.why, cleanup: r.cleanup }))
  }
} finally {
  gd.kill('SIGTERM')
  await sleep(500)
  rmSync(profileRoot, { recursive: true, force: true })
}

if (harnessFail) { console.log('HARNESS', harnessFail); process.exit(3) }
const good = results.filter((r) => r.ok).length
if (!SWEEP) console.log(`${good} of ${results.length} good`)
if (cleanupFail) { console.log('CLEANUP a sign-out left something live: sign in as the probe account on the account page, end every session not in use'); process.exit(4) }
process.exit(good === results.length ? 0 : 1)
