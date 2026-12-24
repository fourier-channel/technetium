// Log out and Discard end this browser's session at the sign-in server, and
// consent fits its frame (board #3240, #3242, #3243, #3259).
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/logout-live.mjs <base/> firefox|chromium [WxH] [flows]
//
// flows: any of framed,top,discard (default all three, in that order). WxH is
// the viewport (default 1280x682, the shortest screen the door is sized for;
// 390x844 is a phone). Firefox runs with cookieBehavior 5 (Total Cookie
// Protection, its release default), so the door's frame keeps its own cookie.
//
// Each flow signs tcprobe in, ends the session the way a person does, and
// judges what the NEXT person at this browser meets: the sign-in server's
// login form, not its consent page (which would put them in as tcprobe with
// one click). framed: the closed door's panel, then Log out; the door's frame
// must post "login". top: the landing's Log in, a top-level sign-in, then Log
// out; the landing's Log in must lead to the login form, and the account page
// (read before Log out as a control) must ask for a sign-in after it. discard:
// the door's sign-in, Zero on with "End my session when I leave Zero" ticked,
// then Discard; judged as framed. Where consent shows, its Continue must be
// inside the frame without scrolling (measured, geometry only) and a
// screenshot of it is saved to the scratch dir given in LOGOUT_SHOTS. At the
// three short phone sizes (390x664, 375x553, 360x640) it need only be
// reachable (board post 3816): the fold cuts something, and a scroll from the
// frame and from beside it brings Continue whole into view, pressable. The
// scroll is touch in Chromium and wheel in Firefox (tcprobe reachConsent).
// LOGOUT_REACH_CONTROL=1 measures reach at any size and prints it without
// judging it. Where Continue is whole unscrolled, the fold need not cut
// anything; where it needs a scroll, the fold must.
//
// The app's own line "[sign-out] browser session: ..." is printed: it says
// whether the session ended and what ending it took with it (the cascade).
// No address, credential or message text is printed. Every flow ends with
// tcprobe signed out everywhere (tcprobe signOut), whatever happened.
//
// Exit 0 PASS, 1 FAIL, 2 usage, 3 UNMEASURED (the harness, not the page).
// The discard flow leaves tcprobe's Zero settings with end-session ticked.

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { signIn, signInFramed, signOut, judgeLogOut, accountState, witnessAfterLogOut, markBeforeLogOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1280x682', flowArg = 'framed,top,discard'] = process.argv.slice(2)
const dims = /^(\d+)x(\d+)$/.exec(size)
const flows = flowArg.split(',')
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims || flows.some((f) => !['framed', 'top', 'discard'].includes(f))) {
  console.error('usage: logout-live.mjs <origin with trailing slash> firefox|chromium [WxH] [framed,top,discard]'); process.exit(2)
}
const viewport = { width: +dims[1], height: +dims[2] }
const phone = viewport.width <= 760
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}; viewport ${size}`)
const within = (ms, what, p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error(`${what} gave no answer in ${ms / 1000} s`)), ms).unref() })])
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 240)
// Where the site's controls are when a Discard run stops: the Zero button and
// the narrow-screen handle, each counted, its box, and whether it is visible.
// Layout facts only; no text from the page is read.
async function dockInventory(page) {
  const one = async (loc) => {
    const n = await loc.count()
    if (!n) return { n }
    const f = loc.first()
    return { n, visible: await f.isVisible(), box: await f.boundingBox(), expanded: await f.getAttribute('aria-expanded') }
  }
  const top = await page.evaluate(() => {
    const zero = document.querySelector('fourier-dock')
    const b = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    const z = (() => { for (const h of document.querySelectorAll('*')) { const s = h.shadowRoot?.querySelector('[data-button="zero"]'); if (s) return s } return null })()
    const hit = z ? (() => { const r = z.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return at ? `${at.tagName.toLowerCase()}${at.className && typeof at.className === 'string' ? '.' + at.className.split(' ').slice(0, 2).join('.') : ''}` : null })() : null
    return { viewport: { w: innerWidth, h: innerHeight }, dockHost: b(zero), zeroBox: b(z), atZeroCentre: hit, tcZero: document.documentElement.dataset.tcZero ?? null }
  })
  return { ...top, zero: await one(page.locator('[data-button="zero"]')), handle: await one(page.getByRole('button', { name: "this site's controls" })) }
}
const fails = []
const unmeasured = []
// Phone screens with the address bar showing (board post 3815): consent
// need not fit there, only be reachable (board post 3816).
const SHORT = new Set(['390x664', '375x553', '360x640'])

async function freshPage() {
  const ctx = await browser.newContext({ viewport, isMobile: phone && engine === 'chromium', hasTouch: phone && engine === 'chromium' })
  const page = await ctx.newPage()
  const cascade = []
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[sign-out] browser session:')) cascade.push(t) })
  return { ctx, page, cascade }
}

function judgeConsent(flow, consent) {
  if (!consent) { console.log(`${flow}: consent not shown (already given for this client)`); return }
  console.log(`${flow}: consent`, JSON.stringify(consent))
  if (!SHORT.has(size)) {
    if (!consent.fits) fails.push(`${flow}: consent does not fit at ${size}: its Continue is below the fold or the frame scrolled`)
    return
  }
  // A short phone (board post 3816): Continue reachable, not unscrolled.
  const r = consent.reach
  if (!r || r.error) { unmeasured.push(`${flow}: consent reach at ${size}: ${r?.error ?? 'not measured'}`); return }
  if (!(r.harness?.scrolled > 0)) { unmeasured.push(`${flow}: consent reach at ${size}: the ${r.how} gesture did not scroll a plain scroller`); return }
  // Where Continue is whole before any scroll nothing needs finding, so the
  // fold need not say "more" (board post 3816 asks it of a page to scroll).
  const unscrolled = r.frame.gestures === 0 && r.beside.gestures === 0
  if (!unscrolled && !r.moreBelow) fails.push(`${flow}: consent at ${size}: Continue needs a scroll and nothing is cut at the fold, so the page looks like it ends there`)
  for (const where of ['frame', 'beside']) {
    const t = r[where]
    const want = where === 'frame' ? 'frame' : 'column'
    if (t.start !== want) { unmeasured.push(`${flow}: consent at ${size}: the ${where} gesture started on ${t.start}, not the ${want}`); continue }
    if (!t.whole) fails.push(`${flow}: consent at ${size}: ${r.how} from ${where} the ${want} did not bring Continue whole into view in ${t.gestures} gestures`)
    else if (!t.pressable) fails.push(`${flow}: consent at ${size}: Continue in view after ${r.how} from ${where} but its centre is not Continue`)
  }
}

function judgeAfter(flow, out) {
  console.log(`${flow}: signed out`, JSON.stringify(out))
  const j = judgeLogOut(out)
  for (const f of j.fails) fails.push(`${flow}: ${f}`)
  for (const n of j.notes) console.log(`${flow}: note: ${n}`)
}

async function cleanup(flow, page) {
  try { await within(120000, `${flow} cleanup`, signOut(page)) } catch (e) { fails.push(`${flow}: cleanup: ${firstLine(e)}`) }
}

const shotsDir = process.env.LOGOUT_SHOTS
const shot = (flow) => shotsDir ? join(shotsDir, `consent-${engine}-${size}-${flow}.png`) : null

for (const flow of flows) {
  const { ctx, page, cascade } = await freshPage()
  try {
    if (flow === 'framed') {
      const seen = await within(150000, 'framed sign-in', signInFramed(page, base, 3000, 0, { consentShot: shot(flow), reach: SHORT.has(size) || process.env.LOGOUT_REACH_CONTROL === '1' }))
      judgeConsent(flow, seen.consent)
      judgeAfter(flow, await within(120000, 'framed sign-out', signOut(page)))
    } else if (flow === 'top') {
      await within(150000, 'top-level sign-in', signIn(page, base, 3000))
      judgeAfter(flow, await within(120000, 'top-level sign-out', signOut(page)))
    } else {
      const seen = await within(150000, 'framed sign-in', signInFramed(page, base, 3000, 0, { consentShot: shot(flow), reach: SHORT.has(size) || process.env.LOGOUT_REACH_CONTROL === '1' }))
      judgeConsent(flow, seen.consent)
      await page.evaluate(() => localStorage.setItem('net.41chan.zero_opt_in', '1'))
      await page.reload()
      await page.waitForFunction(() => localStorage.getItem('matrix-client:session') !== null, null, { timeout: 30000 })
      const issuer = seen.issuer
      const zeroBtn = page.locator('[data-button="zero"]')
      // The dock renders after the session: wait until EITHER the 0 or the
      // phone's handle is up before choosing. A single isVisible right after
      // the reload saw neither, skipped the handle, and then waited on a 0
      // that a collapsed row never shows (390x844, both engines, 2026-12-24).
      const showDock = async () => {
        const handle = page.getByRole('button', { name: "this site's controls" })
        const vis = (l) => l.isVisible().catch(() => false)
        const until = Date.now() + 30000
        while (!(await vis(zeroBtn)) && !(await vis(handle))) {
          if (Date.now() > until) throw new Error('the dock never showed its 0 or its handle in 30 s')
          await page.waitForTimeout(250)
        }
        if (await vis(zeroBtn)) return
        if ((await handle.getAttribute('aria-expanded')) !== 'true') await handle.click()
        await zeroBtn.waitFor({ state: 'visible', timeout: 15000 })
      }
      await showDock(); await zeroBtn.click()
      const turnOn = page.getByRole('button', { name: 'Turn Zero on' })
      if (await turnOn.waitFor({ timeout: 5000 }).then(() => true, () => false)) await turnOn.click()
      await page.waitForFunction(() => document.documentElement.dataset.tcZero !== undefined, null, { timeout: 60000 })
      console.log(`${flow}: Zero on`)
      await showDock(); await zeroBtn.click()
      await page.getByText('Leave Zero mode?').waitFor({ timeout: 10000 })
      await page.getByRole('button', { name: 'Zero settings' }).click()
      const box = page.locator('label.tc-zero-setting input[type="checkbox"]')
      await box.waitFor({ timeout: 10000 })
      if (!(await box.isChecked())) await box.check()
      // Close the settings, open the leave popup again, and Discard.
      await showDock(); await zeroBtn.click()
      await page.waitForTimeout(500)
      await showDock(); await zeroBtn.click()
      await page.getByText('Leave Zero mode?').waitFor({ timeout: 10000 })
      const accountBefore = issuer ? await accountState(page, issuer) : 'unread'
      await markBeforeLogOut(page)
      await page.getByRole('button', { name: 'Discard', exact: true }).click()
      // Discard ends the session and reloads: the app's own stored session goes.
      await page.waitForFunction(() => localStorage.getItem('matrix-client:session') === null, null, { timeout: 60000 })
      await page.waitForLoadState('load')
      const afterLogOut = issuer ? await within(90000, 'the witness after Discard', witnessAfterLogOut(page, issuer)) : null
      judgeAfter(flow, { accountBefore, afterLogOut })
    }
  } catch (e) {
    // Name the probe line that waited: a bare "locator.waitFor timed out"
    // does not say which step of the flow it was.
    const at = String(e?.stack ?? '').split('\n').find((l) => /tools\/probe\/\w+\.mjs:\d+/.test(l))
    fails.push(`${flow}: ${firstLine(e)}${at ? ` (${at.trim().replace(/^.*tools\/probe\//, '')})` : ''}`)
    // Playwright's call log says which locator waited and why (not visible,
    // another element intercepts the pointer): print it, addresses masked.
    for (const l of String(e?.message ?? '').split('\n').slice(1, 14)) if (l.trim()) console.log(`${flow}: log: ${l.replace(/https?:\/\/\S+/g, '<url>').slice(0, 200)}`)
    if (flow === 'discard') console.log(`${flow}: controls:`, JSON.stringify(await dockInventory(page).catch((x) => ({ error: firstLine(x) }))))
    // A flow that failed part-way may have left tcprobe signed in: end it.
    const live = await page.evaluate(() => localStorage.getItem('matrix-client:session') !== null).catch(() => false)
    if (live && flow !== 'discard') await cleanup(flow, page)
  }
  console.log(`${flow}: app says:`, JSON.stringify(cascade.length ? cascade : ['(no sign-out line)']))
  if (!cascade.length) fails.push(`${flow}: the app printed no "[sign-out] browser session" line, so the browser step is unmeasured`)
  if (flow === 'discard') await cleanup(flow, page)
  await ctx.close().catch(() => {})
}

await within(15000, 'closing the browser', browser.close()).catch((e) => console.log('note:', e.message))
if (fails.length) { for (const f of [...fails, ...unmeasured]) console.log('FAIL', f); process.exit(1) }
if (unmeasured.length) { for (const u of unmeasured) console.log('UNMEASURED', u); process.exit(3) }
console.log('PASS')
