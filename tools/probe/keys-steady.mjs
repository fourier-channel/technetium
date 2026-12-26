// The keys box on the door holds its place from the login page to consent,
// and consent's Continue is in view with nothing scrolled. Board post 4225.
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/probe/keys-steady.mjs <origin with trailing slash> firefox|chromium [WxH[:none],...]
//
// KEYS_STEADY_DIST=<dir> answers the page's own origin from a local build
// (serveDist.mjs); the sign-in server is the real one either way.
//
// Signs the shared test account (tcprobe) in and out once per size: say so on
// the board before a run (board post 3920). A fresh browser per size, the door
// opted in. On the login page (form up) and on consent (Continue up, the
// column in its consent shape) it records the keys box's rectangle in the
// page, Continue's rectangle in the page, and how far the frame and the
// column are scrolled.
//
// Default sizes: the smallest and largest that show the box (door.css, the
// keys thresholds): 390x950 and 760x1200 on a phone, 761x813 and 2560x1440 on
// a desk. A size marked `:none` is one where the box must be absent on both
// pages (e.g. 390x949, 761x812).
//
// FAIL at a size when: the box is absent on login (or, for `:none`, present on
// either page); the box is on one page and not the other; its rectangle moves
// by more than 1px between the pages; on consent Continue is not wholly inside
// the frame's visible height and the viewport with the frame and the column
// unscrolled. Exit 0 PASS, 1 FAIL, 2 usage, 3 UNMEASURED (a sign-in did not
// reach consent: nothing is known at that size).
import { createRequire } from 'node:module'
import { serveDist } from './serveDist.mjs'
import { signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const dist = process.env.KEYS_STEADY_DIST || null
const [base, engine = 'firefox', sizeArg = '390x950,760x1200,761x813,2560x1440'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: keys-steady.mjs <origin with trailing slash> firefox|chromium [WxH[:none],...]'); process.exit(2)
}
const sizes = sizeArg.split(',').map((s) => {
  const m = /^(\d+)x(\d+)(:none)?$/.exec(s.trim())
  if (!m) { console.error(`bad size ${s}`); process.exit(2) }
  return { w: +m[1], h: +m[2], none: !!m[3] }
})
const MOVE_MAX = 1 // px

const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${dist ? ` (page from ${dist})` : ''}`)

/** In the page: the keys box, Continue in the frame, and what is scrolled. */
async function stage(page) {
  const host = await page.evaluate(() => {
    const keys = document.querySelector(".tc-door-panel[data-panel='keys']")
    const kr = keys && getComputedStyle(keys).display !== 'none' ? keys.getBoundingClientRect() : null
    const col = document.querySelector('.tc-door-panels')
    const fr = document.querySelector('iframe.tc-door-frame')?.getBoundingClientRect()
    return {
      page: col?.dataset.page ?? null,
      keys: kr && kr.height > 0 ? { x: kr.x, y: kr.y, w: kr.width, h: kr.height } : null,
      columnScrollTop: col ? Math.round(col.scrollTop) : null,
      frame: fr ? { x: fr.x, y: fr.y, w: fr.width, h: fr.height } : null,
      // Each part of the column, top and height: what moved, when the box did.
      parts: col ? [...col.children].map((c) => { const r = c.getBoundingClientRect(); return `${c.className.split(' ')[0]}${c.dataset.panel ? `:${c.dataset.panel}` : ''} ${Math.round(r.y)}+${Math.round(r.height)}` }).join(', ') : null,
    }
  })
  const fh = await page.locator('iframe.tc-door-frame').elementHandle()
  const inner = await (await fh.contentFrame()).evaluate(() => {
    const se = document.scrollingElement || document.documentElement
    const b = [...document.querySelectorAll('button, input[type=submit]')].filter((x) => /continue/i.test(x.textContent || x.value || '')).pop()
    const r = b ? b.getBoundingClientRect() : null
    return { scrollTop: Math.round(se.scrollTop), clientHeight: se.clientHeight, cont: r ? { top: r.top, bottom: r.bottom } : null }
  })
  const cont = inner.cont && host.frame ? { y: host.frame.y + inner.cont.top, bottom: host.frame.y + inner.cont.bottom } : null
  return { ...host, frameScrollTop: inner.scrollTop, frameClientHeight: inner.clientHeight, contInFrame: inner.cont, cont }
}

const r1 = (n) => Math.round(n)
const rect = (k) => (k ? `${r1(k.x)},${r1(k.y)} ${r1(k.w)}x${r1(k.h)}` : 'absent')

let fail = false
let unmeasured = false
for (const { w, h, none } of sizes) {
  const size = `${w}x${h}${none ? ':none' : ''}`
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  if (dist) await serveDist(ctx, new URL(base).origin, dist)
  const page = await ctx.newPage()
  if (process.env.KEYS_STEADY_DEBUG === '1') {
    // Paths and statuses only: a query string can carry a sign-in code.
    page.on('console', (m) => { if (m.type() === 'error') console.log(`  console: ${m.text().split('\n')[0].replace(/[?#]\S*/g, '?...').slice(0, 200)}`) })
    page.on('response', (r) => { if (r.status() >= 400) { const u = new URL(r.url()); console.log(`  ${r.status()} ${r.request().method()} ${u.origin}${u.pathname}`) } })
    page.on('requestfailed', (r) => { const u = new URL(r.url()); console.log(`  failed ${u.origin}${u.pathname}: ${r.failure()?.errorText}`) })
  }
  const seen = {}
  let signedIn = false
  try {
    const out = await signInFramed(page, base, 3000, 0, { onStage: async (p, name) => { if (name === 'login') await p.waitForTimeout(2000); seen[name] = await stage(p) } })
    signedIn = true
    if (!seen.consent) {
      unmeasured = true
      console.log(`UNMEASURED ${size}: the sign-in did not stop at consent (${JSON.stringify(out?.consent ?? null)})`)
    } else {
      const L = seen.login, C = seen.consent
      const why = []
      if (C.page !== 'consent') why.push(`the column says page=${C.page} on consent`)
      if (none) {
        if (L.keys) why.push('the box shows on login where it must not')
        if (C.keys) why.push('the box shows on consent where it must not')
      } else {
        if (!L.keys) why.push('the box is absent on login')
        if (L.keys && !C.keys) why.push('the box leaves on consent')
      }
      if (!L.keys && C.keys) why.push('the box arrives on consent')
      if (L.keys && C.keys) {
        const d = Math.max(Math.abs(L.keys.x - C.keys.x), Math.abs(L.keys.y - C.keys.y), Math.abs(L.keys.w - C.keys.w), Math.abs(L.keys.h - C.keys.h))
        if (d > MOVE_MAX) why.push(`the box moves ${r1(d)}px between pages`)
      }
      if (!C.frame) why.push('no frame on consent')
      else if (C.frame.y < -0.5) why.push(`the frame's top is ${r1(-C.frame.y)}px above the window`)
      if (!C.cont) why.push('no Continue on consent')
      else {
        if (C.frameScrollTop !== 0) why.push(`the frame is scrolled ${C.frameScrollTop}px`)
        if (C.columnScrollTop !== 0) why.push(`the column is scrolled ${C.columnScrollTop}px`)
        if (C.contInFrame.bottom > C.frameClientHeight + 0.5) why.push(`Continue ends ${r1(C.contInFrame.bottom - C.frameClientHeight)}px below the frame's view`)
        if (C.cont.bottom > h + 0.5) why.push(`Continue ends ${r1(C.cont.bottom - h)}px below the viewport`)
      }
      const line = `keys login ${rect(L.keys)} consent ${rect(C.keys)}; Continue ${C.cont ? `${r1(C.cont.y)}-${r1(C.cont.bottom)}` : 'none'} of ${h}, frame view ${C.frameClientHeight}; frame login ${rect(L.frame)} consent ${rect(C.frame)}`
      if (why.length) { fail = true; console.log(`FAIL ${size}: ${why.join('; ')} | ${line}`) } else console.log(`PASS ${size}: ${line}`)
      if (why.length) console.log(`  login parts: ${L.parts}\n  consent parts: ${C.parts}`)
    }
  } catch (e) {
    unmeasured = true
    // Where it stopped: the stages measured, the page names MAS posted, the
    // top page's path. Names and a path only, never what a page carries.
    const where = await page.evaluate(() => ({ mas: (window.__tcMasPages ?? []).map((x) => x.page), path: location.pathname }))
      .catch(() => ({ mas: null, path: null }))
    console.log(`UNMEASURED ${size}: ${String(e?.message ?? e).split('\n')[0]} (stages ${Object.keys(seen).join(',') || 'none'}; MAS pages ${JSON.stringify(where.mas)}; at ${where.path})`)
  } finally {
    try {
      const out = await signOut(page)
      if (signedIn) console.log(`  signed out ${JSON.stringify({ revoked: out.revoked, device: out.device, browser: out.browser })}`)
    } catch (e) {
      fail = true
      console.log(`  SIGN-OUT FAILED ${size}: ${String(e?.message ?? e).split('\n')[0]}`)
    }
    await ctx.close().catch(() => {})
  }
}
await browser.close()
console.log(fail ? 'RESULT: FAIL' : unmeasured ? 'RESULT: UNMEASURED' : 'RESULT: PASS')
process.exit(fail ? 1 : unmeasured ? 3 : 0)
