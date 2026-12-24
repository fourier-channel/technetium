// Does anything in Manage session move while it loads? (board post 3703)
//
// Signs the probe account in, opens Manage session, and from the first frame
// the popup exists until it has settled, records the box of every pressable
// control in it (buttons, links, inputs, anything with role=button), plus
// the popup's own box and its body's scroll extent. Settled means no
// "Reading" left in the popup and no box changed for 3 s (deadline 25 s).
// Then it signs out (tcprobe signOut), whatever happened before.
//
// A control that appears later (the encryption options, once their read
// lands) is measured from the frame it appears in: what matters is that
// nothing moves under a pointer already aimed at it.
//
// Prints one `manage-shift:` line of JSON, then a verdict. Exit 0: every
// control and the popup held still. Exit 1: something moved; each mover is
// named with how far and when. Exit 2: not measured (sign-in failed, no
// popup).
//
// Only geometry and our own control labels (cut to 32 characters) are
// printed: no message text, no address, no token.
//
// usage: PLAYWRIGHT_CORE=<dir> node tools/probe/manage-shift.mjs <origin/> firefox|chromium WxH
import { createRequire } from 'node:module'
import { signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1366x682'] = process.argv.slice(2)
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims) {
  console.error('usage: manage-shift.mjs <origin with trailing slash> firefox|chromium WxH'); process.exit(2)
}
const viewport = { width: +dims[1], height: +dims[2] }
const phone = viewport.width <= 760
const quiet = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const launch = engine === 'firefox' ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, ...quiet } : { headless: true, ...quiet }
const context = { viewport, isMobile: phone && engine === 'chromium', hasTouch: phone && engine === 'chromium' }

const browser = await pw[engine].launch(launch)
const page = await (await browser.newContext(context)).newPage()
let report = null
let unmeasured = null
try {
  report = await (async () => {
    await signInFramed(page, base, 3000)
    const manage = page.locator('button.tc-manage-session-btn')
    if (!(await manage.isVisible().catch(() => false))) {
      const tab = page.locator(".tc-pulltab[data-target='sidebar']")
      if (await tab.count()) await tab.first().click()
      await manage.waitFor({ state: 'visible', timeout: 10000 })
    }
    // The sampler runs in the page, every animation frame, from before the
    // click: the first frame the popup exists is the first sample.
    await page.evaluate(() => {
      const S = { t0: performance.now(), controls: new Map(), pop: null, body: null, lastChange: 0, readingGone: null, firstFrame: null, frames: 0 }
      window.__manageShift = S
      const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
      const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
      const track = (rec, now, b, t) => {
        if (!rec.first) { rec.first = b; rec.last = b; rec.at = t; return }
        if (same(rec.last, b)) return
        rec.changes.push({ t, box: b }); rec.last = b; S.lastChange = now
        for (let i = 0; i < 4; i++) rec.max[i] = Math.max(rec.max[i], Math.abs(b[i] - rec.first[i]))
      }
      const fresh = () => ({ first: null, last: null, at: null, changes: [], max: [0, 0, 0, 0] })
      const tick = () => {
        const now = performance.now(); const t = Math.round(now - S.t0)
        const pop = document.querySelector('.tc-anchored-pop.tc-manage-session')
        if (pop) {
          S.frames++
          if (S.firstFrame === null) { S.firstFrame = t; S.lastChange = now }
          S.pop ??= fresh(); track(S.pop, now, box(pop), t)
          const body = pop.querySelector('.tc-manage-session-body')
          if (body) S.body = { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight }
          const seen = new Map()
          for (const el of pop.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
            const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue
            const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 32)
            const k0 = `${el.tagName.toLowerCase()}:${label}`
            const n = (seen.get(k0) ?? 0) + 1; seen.set(k0, n)
            const key = n > 1 ? `${k0}#${n}` : k0
            if (!S.controls.has(key)) S.controls.set(key, fresh())
            track(S.controls.get(key), now, box(el), t)
          }
          if (S.readingGone === null && !/Reading/.test(pop.textContent ?? '')) S.readingGone = t
          else if (S.readingGone !== null && /Reading/.test(pop.textContent ?? '')) S.readingGone = null
        }
        if (!S.stop) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    if ((await manage.getAttribute('aria-expanded')) !== 'true') await manage.click()
    const deadline = Date.now() + 25000
    let settled = false
    while (Date.now() < deadline) {
      settled = await page.evaluate(() => { const S = window.__manageShift; return S.firstFrame !== null && S.readingGone !== null && performance.now() - S.lastChange > 3000 })
      if (settled) break
      await page.waitForTimeout(250)
    }
    return page.evaluate((settled) => {
      const S = window.__manageShift; S.stop = true
      const out = (rec) => ({ appeared: rec.at, first: rec.first, max: rec.max, changes: rec.changes.slice(0, 12) })
      return {
        settled, firstFrame: S.firstFrame, readingGone: S.readingGone, frames: S.frames, body: S.body,
        pop: S.pop && out(S.pop),
        controls: [...S.controls].map(([key, rec]) => ({ key, ...out(rec) })),
      }
    }, settled)
  })()
} catch (e) {
  unmeasured = String(e?.message ?? e).split('\n')[0].slice(0, 240)
}
try { console.log('signed out', JSON.stringify(await signOut(page))) } catch (e) { console.log('sign-out FAILED:', String(e?.message ?? e).split('\n')[0].slice(0, 240)); unmeasured ??= 'sign-out failed' }
await browser.close().catch(() => {})
if (unmeasured && !report) { console.log('manage-shift: unmeasured:', unmeasured); process.exit(2) }

console.log(`engine: ${engine}; viewport ${size}`)
console.log('manage-shift: ' + JSON.stringify(report))
if (!report || report.firstFrame === null) { console.log('VERDICT unmeasured: the popup never appeared'); process.exit(2) }
const moved = (r) => r.max.some((d) => d > 0)
const movers = [...(report.pop && moved(report.pop) ? [{ key: 'the popup itself', ...report.pop }] : []), ...report.controls.filter(moved)]
console.log(`body: scrollHeight ${report.body?.scrollHeight} in clientHeight ${report.body?.clientHeight}; reading ended at ${report.readingGone} ms; settled ${report.settled}`)
for (const c of report.controls) console.log(`  ${moved(c) ? 'MOVED' : 'still'}  ${c.key}  appeared ${c.appeared} ms  at ${JSON.stringify(c.first)}${moved(c) ? `  max dx,dy,dw,dh ${JSON.stringify(c.max)}  changes ${JSON.stringify(c.changes)}` : ''}`)
if (!report.settled) console.log('NOTE: not settled within 25 s; movement after the cut is not measured')
if (movers.length) { console.log(`VERDICT moved: ${movers.map((m) => `${m.key} ${JSON.stringify(m.max)}`).join('; ')}`); process.exit(1) }
console.log(`VERDICT still: ${report.controls.length} controls and the popup held still from first frame to settled`)
