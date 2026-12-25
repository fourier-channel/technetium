// Do the small pager buttons take a finger? (board post 3853, the reply)
//
// On a touch screen (hasTouch, so the page matches pointer: coarse) the
// tags popup's Previous and Next must take a tap across about 40 px, without
// moving anything and without taking a tap meant for anything else. For each
// engine at 390x844 this probe opens the tags harness with N made-up tags,
// pages to every page, and on each page asks the browser itself
// (elementFromPoint) what a tap lands on:
//   - a grid over each pager button's 44x40 area lands on that button;
//   - just past the area (1 px outside each side) it does not;
//   - the centre and four inset corners of every drawn tag, of Hide and of
//     the post link land on that control, never on the pager.
// It also opens the same popup without touch and compares the foot's
// controls: Previous, Next and Hide must sit at the same place in both, so the
// touch area moved nothing. Then the devices pager rule: its markup is added
// to a page that loads the app's stylesheet, and its 40 px area is checked
// the same way (the live devices page needs a sign-in, so its surroundings
// are NOT exercised here; the clearance above is CSS arithmetic, index.css).
//
// Records positions only: the tags are made up (TagsHarness), and no tag is
// printed. Exit 0 every check held, 1 one failed (named), 2 not measured.
//
//   PLAYWRIGHT_CORE=.../playwright-core node tools/probe/touch-targets.mjs [base] [n]
//   TOUCH_CONTROL=1 ... the same run with the areas removed; it must exit 1.
import { createRequire } from 'node:module'
const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.log('NOT MEASURED: set PLAYWRIGHT_CORE to a playwright-core install'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const base = process.argv[2] ?? 'http://127.0.0.1:5173'
const n = Number(process.argv[3] ?? 60)
const fails = []
const fail = (s) => { fails.push(s); console.log('FAIL ' + s) }

async function openTags(browser, touch) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: touch })
  // TOUCH_CONTROL=1 removes the areas: a run that still says ALL HELD
  // proves the probe cannot see them, so this run must fail.
  if (process.env.TOUCH_CONTROL === '1') await ctx.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style'); st.textContent = '.mtags-pager > button::after, .tc-device-pager > button::after { content: none !important }'
    document.head.append(st)
  }))
  const page = await ctx.newPage()
  await page.goto(`${base}/tools/visual/tags-harness.html?answer=early&n=${n}`)
  await page.waitForSelector('[data-harness="ready"]', { timeout: 15000 })
  await page.click('.mtags-bubble > .mtags-expose')
  await page.waitForSelector('.tc-anchored-pop[data-held] .mtags-pager:not([data-idle])', { timeout: 15000 })
  await page.waitForTimeout(1200)
  return { ctx, page }
}

const footBoxes = (page) => page.evaluate(() => {
  const R = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',') }
  const q = (s) => document.querySelector(s)
  const hide = [...document.querySelectorAll('.mtags-foot .mtags-ghost')].find((b) => !b.closest('.mtags-pager'))
  return { prev: R(q('button[aria-label="Previous tags"]')), next: R(q('button[aria-label="Next tags"]')), hide: hide ? R(hide) : 'none' }
})

// Every check for one page of the popup, in the page itself.
const checkPage = (page) => page.evaluate(() => {
  const out = []
  const at = (x, y) => document.elementFromPoint(x, y)
  const owns = (el, x, y) => { const h = at(x, y); return !!h && (h === el || el.contains(h)) }
  const pager = [...document.querySelectorAll('.mtags-pager > button')]
  for (const b of pager) {
    const name = b.getAttribute('aria-label')
    const r = b.getBoundingClientRect()
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    // The held popup clips what overflows it, so the area is what lies
    // inside the popup's padding box (Next sits 11 px from its right edge).
    const pop = b.closest('.tc-anchored-pop'), pr = pop.getBoundingClientRect()
    const cl = pr.left + pop.clientLeft, cr = cl + pop.clientWidth, cb = pr.top + pop.clientTop + pop.clientHeight
    const L = Math.max(cx - 22, cl), Rr = Math.min(cx + 22, cr), T = r.top - 13, B = Math.min(r.bottom + 8, cb)
    const area = Math.round(Rr - L) + 'x' + Math.round(B - T)
    if (Rr - L < 40 || B - T < 39.5) out.push(`${name}: its area is only ${(Rr - L).toFixed(1)}x${(B - T).toFixed(1)} inside the popup`)
    // A point outside the popup's rounded corner is cut by the popup, not
    // missed by the button: it is counted and named, never passed silently.
    let bad = 0, cut = 0
    for (let x = L + 0.5; x <= Rr - 0.5; x += (Rr - L - 1) / 6) for (let y = T + 0.5; y <= B - 0.5; y += (B - T - 1) / 6) {
      if (owns(b, x, y)) continue
      const h = at(x, y)
      if (h && !pop.contains(h)) { cut++; continue }
      bad++; out.push(`${name}: misses ${(x - r.left).toFixed(1)},${(y - r.top).toFixed(1)} from its corner, on ${h ? h.tagName + '.' + h.className : 'nothing'}`)
    }
    if (bad) out.push(`${name}: ${bad} of 49 points in its ${area} area miss it`)
    if (cut) out.push(`named ${name}: ${cut} of 49 points lie past the popup's rounded corner`)
    for (const [x, y, side] of [[cx, T - 1, 'above'], [cx, B + 1, 'below'], [L - 1, cy, 'left'], [Rr + 1, cy, 'right']]) if (owns(b, x, y)) out.push(`${name}: a tap 1 px ${side} its area still lands on it`)
  }
  const others = [...document.querySelectorAll('.mtags-pages .mod-pill, .mtags-foot a, .mtags-foot .mtags-ghost')]
    .filter((el) => !el.closest('.mtags-pager') && !el.closest('[data-off]') && getComputedStyle(el).visibility !== 'hidden')
  let checked = 0
  for (const el of others) {
    const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 1, r.top + 1], [r.right - 1, r.top + 1], [r.left + 1, r.bottom - 1], [r.right - 1, r.bottom - 1]]
    for (const [x, y] of pts) { const h = at(x, y); if (h && h.closest('.mtags-pager')) out.push(`a ${el.className.split(' ')[0]} at ${Math.round(x)},${Math.round(y)} is taken by the pager`) }
    checked++
  }
  return { out, checked, label: document.querySelector('.mtags-pager > span')?.textContent ?? '' }
})

try {
  for (const eng of ['chromium', 'firefox']) {
    const browser = await pw[eng].launch({ headless: true })
    try {
      const fine = await openTags(browser, false)
      const fineFoot = await footBoxes(fine.page)
      await fine.ctx.close()
      const { ctx, page } = await openTags(browser, true)
      if (!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))) { console.log(`NOT MEASURED: ${eng} with touch does not match pointer: coarse`); process.exit(2) }
      const touchFoot = await footBoxes(page)
      for (const k of Object.keys(fineFoot)) if (fineFoot[k] !== touchFoot[k]) fail(`${eng}: ${k} sits at ${touchFoot[k]} with touch, ${fineFoot[k]} without`)
      let pages = 0, controls = 0
      for (;;) {
        const r = await checkPage(page)
        pages++; controls += r.checked
        for (const s of r.out) s.startsWith("named ") ? console.log(`${eng} page ${pages}: NAMED ${s.slice(6)}`) : fail(`${eng} page ${pages}: ${s}`)
        const next = page.locator('button[aria-label="Next tags"]')
        if (await next.isDisabled() || pages > 40) break
        await next.click(); await page.waitForTimeout(250)
      }
      console.log(`${eng}: ${pages} pages, ${controls} other controls checked; foot ${JSON.stringify(touchFoot)}`)
      // The devices pager rule, on the app's stylesheet.
      // A render.sh page: its <!--#head--> marker is filled by render.sh, not
      // by Vite, so the app's stylesheets are added here the same way.
      await page.goto(`${base}/tools/visual/managesession-paged-others.html`)
      await page.evaluate(async () => {
        const hrefs = ['../../node_modules/@vector-im/compound-design-tokens/assets/web/css/compound-design-tokens.css',
          '../../src/index.css', '../../src/formant-tokens.css', '../../src/formant-bridge.css']
        await Promise.all(hrefs.map((h) => new Promise((ok, no) => {
          const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = h
          l.onload = ok; l.onerror = () => no(new Error('stylesheet did not load: ' + h)); document.head.append(l)
        })))
      })
      await page.waitForTimeout(300)
      const dev = await page.evaluate(() => {
        if (![...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.cssText.includes('tc-device-pager')) } catch { return false } }))
          return ['devices: the app stylesheet with the pager rule is not loaded']
        const d = document.createElement('div'); d.className = 'tc-device-pager'
        d.innerHTML = '<button type="button" class="tc-pill">Previous</button><span>1-10 of 31</span><button type="button" class="tc-pill">Next</button>'
        document.querySelector('.tc-settings-devices').after(d)
        const out = []
        for (const b of d.querySelectorAll('button')) {
          const r = b.getBoundingClientRect(), cx = r.left + r.width / 2
          const hit = (y) => { const h = document.elementFromPoint(cx, y); return h === b }
          const top = r.top - 9.5, bot = r.bottom + 9.5
          if (!hit(top + 0.5) || !hit(bot - 0.5)) out.push(`devices ${b.textContent}: its ${Math.round(bot - top)} px area does not reach`)
          if (hit(top - 1) || hit(bot + 1)) out.push(`devices ${b.textContent}: its area reaches past ${Math.round(bot - top)} px`)
          out.push(`ok devices ${b.textContent} ${Math.round(r.width)}x${Math.round(bot - top)}`)
        }
        return out
      })
      for (const s of dev) s.startsWith('ok ') ? console.log(`${eng}: ${s.slice(3)}`) : fail(`${eng}: ${s}`)
      await ctx.close()
    } finally { await browser.close() }
  }
} catch (e) { console.log('NOT MEASURED: ' + (e?.message ?? e).split('\n')[0]); process.exit(2) }
console.log(fails.length ? `MOVED OR MISSED: ${fails.length}` : 'ALL HELD')
process.exit(fails.length ? 1 : 0)
