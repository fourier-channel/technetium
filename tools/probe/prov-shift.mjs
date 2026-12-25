// Does a provenance box move while it reads, or when it pages? (board post
// 3853, to the standard of board post 3703)
//
// Opens the dev harness tools/visual/provenance-sizes.html?layer, which mounts
// the REAL ProvenanceLayer (switched on in this browser) over one keyed anchor
// per bundled key. The map is read the way the app reads it: the bundled
// provenance plus the roadmap's status.json, which this probe ANSWERS ITSELF
// from a saved copy (STATUS_SNAPSHOT); the roadmap is never contacted, and any
// other request off this origin is refused and counted.
//
// The pointer rests on anchor <i> and the box opens after the dwell. From the
// page's first frame until the box has settled it records every frame:
//   - the badge (the "Provenance mode" button), from first paint;
//   - the box's own rectangle, from its first placed frame;
//   - every pressable thing in it (the page buttons, any link), from the first
//     frame it is visible, by its LAYOUT box plus the page strip's translate.
// Then, if the box has a second page, it presses Next and records the same
// for another 1.5 s: paging must move nothing but the rows.
//
// modes (when status.json answers):
//   early   at once; the pointer comes to rest after the map is ready.
//   late    after 3 s; the pointer rests at once, so the box opens while it
//           is still reading and the answer lands in an open box.
//   failed  refused after 3 s, the same way: reading, then the failure note.
//
// Exit 0: the box and every control held still (the badge may change width
// only: its left and bottom edges are fixed and it is NAMED). Exit 1: something
// moved, each mover named with how far. Exit 2: not measured.
//
// Only rectangles, counts and states leave the page.
//
// usage: STATUS_SNAPSHOT=<file> PLAYWRIGHT_CORE=<dir> node tools/probe/prov-shift.mjs <dev origin/> firefox|chromium WxH <anchor index> early|late|failed [top|bottom]
//   top|bottom: where the anchors sit; at the bottom a box opens upward.
import { createRequire } from 'node:module'
import fs from 'node:fs'

const core = process.env.PLAYWRIGHT_CORE
const snapPath = process.env.STATUS_SNAPSHOT
if (!core || !snapPath) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory and STATUS_SNAPSHOT to a saved status.json'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1366x682', idx = '0', mode = 'late', at = 'top'] = process.argv.slice(2)
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims || !/^\d+$/.test(idx) || !['early', 'late', 'failed'].includes(mode) || !['top', 'bottom'].includes(at)) {
  console.error('usage: prov-shift.mjs <origin with trailing slash> firefox|chromium WxH <anchor index> early|late|failed [top|bottom]'); process.exit(2)
}
let snap
try { snap = fs.readFileSync(snapPath) } catch (e) { console.error(`cannot read STATUS_SNAPSHOT: ${e.message}. fix: point it at a saved status.json`); process.exit(2) }
const viewport = { width: +dims[1], height: +dims[2] }
const quiet = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const launch = engine === 'firefox' ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, ...quiet } : { headless: true, ...quiet }
const DELAY = 3000

const browser = await pw[engine].launch(launch)
// A pointer, not a touch screen: dwell is a pointer's gesture, so a phone-sized
// window here is a narrow desktop window.
const page = await (await browser.newContext({ viewport })).newPage()
let blocked = 0
let statusAsked = 0
// "This origin" is the one given on the command line, in whatever form it
// was given (numeric loopback or its name); everything else is answered
// here or refused (board post 3875).
const origin = new URL(base).origin
await page.route((u) => /^https?:$/.test(u.protocol) && u.origin !== origin, async (r) => {
  if (!/status\.json/.test(r.request().url())) { blocked++; return r.abort() }
  statusAsked++
  if (mode === 'early') return r.fulfill({ body: snap, contentType: 'application/json' })
  await new Promise((res) => setTimeout(res, DELAY))
  return mode === 'late' ? r.fulfill({ body: snap, contentType: 'application/json' }).catch(() => {}) : r.abort().catch(() => {})
})
// The sampler runs from the first frame, before the app script.
await page.addInitScript(() => {
  const S = { t0: performance.now(), badge: null, pop: null, controls: new Map(), firstFrame: null, lastChange: 0, frames: 0, states: [], pagedAt: null, pages: null, ids: new WeakMap(), nextId: 0 }
  window.__provShift = S
  const r4 = (x, y, w, h) => [Math.round(x), Math.round(y), Math.round(w), Math.round(h)]
  const box = (el) => { const r = el.getBoundingClientRect(); return r4(r.x, r.y, r.width, r.height) }
  const layout = (el, pop, pr) => {
    let x = 0, y = 0, n = el
    while (n && n !== pop) {
      x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent
      if (n && n !== pop && n.classList.contains('tc-prov-pages')) { const m = new DOMMatrix(getComputedStyle(n).transform); x += m.m41; y += m.m42 }
      if (n && n !== pop) { x += n.clientLeft - n.scrollLeft; y += n.clientTop - n.scrollTop }
    }
    if (n !== pop) return null
    return r4(pr.x + pop.clientLeft + x - pop.scrollLeft, pr.y + pop.clientTop + y - pop.scrollTop, el.offsetWidth, el.offsetHeight)
  }
  const same = (a, b) => a.every((v, i) => v === b[i])
  const fresh = () => ({ first: null, last: null, at: null, changes: [], max: [0, 0, 0, 0], edges: [0, 0, 0, 0] })
  const track = (rec, now, b, t) => {
    if (!rec.first) { rec.first = b; rec.last = b; rec.at = t; return }
    if (same(rec.last, b)) return
    if (rec.changes.length < 12) rec.changes.push({ t, box: b })
    rec.last = b; S.lastChange = now
    for (let i = 0; i < 4; i++) rec.max[i] = Math.max(rec.max[i], Math.abs(b[i] - rec.first[i]))
    // left, top, right, bottom edges
    const e = [b[0], b[1], b[0] + b[2], b[1] + b[3]]; const f = [rec.first[0], rec.first[1], rec.first[0] + rec.first[2], rec.first[1] + rec.first[3]]
    for (let i = 0; i < 4; i++) rec.edges[i] = Math.max(rec.edges[i], Math.abs(e[i] - f[i]))
  }
  const nameOf = (el) => {
    const label = el.getAttribute('aria-label')
    if (label === 'Previous page' || label === 'Next page') return label
    // Anything else is named per ELEMENT, in the order it was first seen, so
    // a link on page two is never compared with the one on page one.
    if (!S.ids.has(el)) S.ids.set(el, ++S.nextId)
    const cls = [...el.classList].filter((c) => c.startsWith('tc-prov')).join('.')
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}#${S.ids.get(el)}`
  }
  const tick = () => {
    const now = performance.now(); const t = Math.round(now - S.t0)
    const badge = document.querySelector('.tc-prov-badge')
    if (badge) {
      S.badge ??= fresh(); track(S.badge, now, box(badge), t)
      const st = badge.getAttribute('data-state')
      if (S.states.at(-1)?.[0] !== st) S.states.push([st, t])
    }
    const pop = document.querySelector('.tc-anchored-pop.tc-prov-box')
    if (pop && pop.dataset.placed && getComputedStyle(pop).visibility === 'visible') {
      S.frames++
      if (S.firstFrame === null) { S.firstFrame = t; S.lastChange = now }
      const pr = pop.getBoundingClientRect()
      S.pop ??= fresh(); track(S.pop, now, box(pop), t)
      const label = pop.querySelector('.tc-prov-pager > span')?.textContent ?? ''
      const m = / of (\d+)$/.exec(label); if (m) S.pages = +m[1]
      const seen = new Map()
      const keys = new Set()
      for (const el of pop.querySelectorAll('button, a[href], input, [role="button"]')) {
        const b = layout(el, pop, pr); if (!b || (!b[2] && !b[3])) continue
        if (getComputedStyle(el).visibility !== 'visible' || el.closest('[inert]')) continue
        const k0 = nameOf(el); const n = (seen.get(k0) ?? 0) + 1; seen.set(k0, n)
        const key = n > 1 ? `${k0}#${n}` : k0
        keys.add(key)
        if (!S.controls.has(key)) S.controls.set(key, fresh())
        track(S.controls.get(key), now, b, t)
      }
      // A control seen once and gone before Next is pressed is a change too:
      // it was drawn and then taken away.
      if (!S.pressing) for (const [k, rec] of S.controls) if (!keys.has(k) && rec.vanished == null) { rec.vanished = t; S.lastChange = now }
    }
    if (!S.stop) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})

let report = null
let unmeasured = null
try {
  report = await (async () => {
    await page.goto(`${base}tools/visual/provenance-sizes.html?layer&at=${at}`).catch((e) => {
      throw new Error(`the harness did not load from ${origin} (${String(e?.message ?? e).split('\n')[0]}); is the dev server listening on that exact host? It binds the numeric loopback, so a name that resolves elsewhere (::1) does not reach it`)
    })
    await page.waitForFunction(() => /^anchors \d+$/.test(document.getElementById('result')?.textContent ?? ''), null, { timeout: 30000 })
    const n = +(await page.textContent('#result')).split(' ')[1]
    if (+idx >= n) throw new Error(`anchor ${idx} asked, the harness has ${n}`)
    await page.waitForSelector('.tc-prov-badge', { timeout: 15000 })
    if (mode === 'early') await page.waitForSelector('.tc-prov-badge:not([data-state="loading"])', { timeout: 15000 })
    const a = await page.locator(`.ps-anchor[data-i="${idx}"]`).boundingBox()
    await page.mouse.move(Math.round(a.x + a.width / 2), Math.round(a.y + a.height / 2))
    // Settled: the box exists, the map is no longer loading, and no rectangle
    // changed for 1.5 s; deadline 15 s after the pointer came to rest.
    const settle = async (limit) => {
      const deadline = Date.now() + limit
      while (Date.now() < deadline) {
        const s = await page.evaluate(() => { const S = window.__provShift; const st = document.querySelector('.tc-prov-pop')?.getAttribute('data-state'); return S.firstFrame !== null && st && st !== 'loading' && performance.now() - S.lastChange > 1500 })
        if (s) return true
        await page.waitForTimeout(200)
      }
      return false
    }
    let settled = await settle(15000)
    let paged = null
    const pages = await page.evaluate(() => window.__provShift.pages)
    if (settled && pages > 1) {
      // A press on Next, the way a pointer presses it: the pointer moves onto
      // the box, which keeps it open.
      await page.evaluate(() => { window.__provShift.pressing = true })
      await page.click('.tc-prov-box button[aria-label="Next page"]')
      await page.evaluate(() => { window.__provShift.pagedAt = Math.round(performance.now() - window.__provShift.t0) })
      await page.waitForTimeout(300)
      paged = await page.evaluate(() => document.querySelector('.tc-prov-pager > span')?.textContent ?? '')
      settled = await settle(5000)
    }
    return page.evaluate(({ settled, paged }) => {
      const S = window.__provShift; S.stop = true
      const out = (rec) => rec && ({ appeared: rec.at, vanished: rec.vanished ?? null, first: rec.first, max: rec.max, edges: rec.edges, changes: rec.changes })
      const st = document.querySelector('.tc-prov-pop')?.getAttribute('data-state') ?? null
      return { settled, paged, pages: S.pages, pagedAt: S.pagedAt, finalState: st, states: S.states, firstFrame: S.firstFrame, frames: S.frames, scroll: [document.documentElement.scrollHeight, innerHeight], badge: out(S.badge), pop: out(S.pop), controls: [...S.controls].map(([key, rec]) => ({ key, ...out(rec) })) }
    }, { settled, paged })
  })()
} catch (e) {
  unmeasured = String(e?.message ?? e).split('\n')[0].slice(0, 240)
}
await browser.close().catch(() => {})
console.log(`engine: ${engine}; viewport ${size}; anchor ${idx} at the ${at}; mode ${mode}; status asked ${statusAsked}, other requests refused ${blocked}`)
if (unmeasured && !report) { console.log('prov-shift: unmeasured:', unmeasured); process.exit(2) }
console.log('prov-shift: ' + JSON.stringify(report))
if (!report || report.firstFrame === null) { console.log('VERDICT unmeasured: the box never appeared'); process.exit(2) }
if (!statusAsked) { console.log('VERDICT unmeasured: the map never asked for status.json, so no answer landed'); process.exit(2) }
const want = mode === 'failed' ? 'failed' : 'ready'
if (report.finalState !== want) { console.log(`VERDICT unmeasured: the box ended ${report.finalState}, the mode wants ${want}`); process.exit(2) }
if (mode !== 'early' && report.states[0]?.[0] !== 'loading') { console.log('VERDICT unmeasured: the map was never seen loading'); process.exit(2) }
if (mode !== 'early') {
  const answered = report.states.find(([s]) => s !== 'loading')?.[1]
  if (!(answered > report.firstFrame)) { console.log(`VERDICT unmeasured: the answer landed at ${answered} ms, before the box opened at ${report.firstFrame} ms`); process.exit(2) }
}
if (report.scroll[0] > report.scroll[1]) { console.log('VERDICT unmeasured: the harness page scrolls, so window positions are not the eye\'s'); process.exit(2) }
const moved = (r) => r.max.some((d) => d > 0)
const movers = [
  ...(moved(report.pop) ? [{ key: 'the box itself', ...report.pop }] : []),
  ...report.controls.filter(moved),
  ...report.controls.filter((c) => c.vanished !== null && !moved(c)).map((c) => ({ ...c, key: `${c.key} (vanished at ${c.vanished} ms, before Next)` })),
]
const b = report.badge
const badgeHeld = b && b.edges[0] === 0 && b.edges[3] === 0 && b.max[3] === 0
if (b && !badgeHeld) movers.push({ key: 'the badge (left, top or bottom edge)', ...b })
console.log(`states ${JSON.stringify(report.states)}; box from ${report.firstFrame} ms; pages ${report.pages}${report.paged !== null ? `; after Next: "${report.paged}" at ${report.pagedAt} ms` : ''}; settled ${report.settled}`)
for (const c of [{ key: 'box', ...report.pop }, ...report.controls]) console.log(`  ${moved(c) ? 'MOVED' : c.vanished != null ? 'GONE ' : 'still'}  ${c.key}  appeared ${c.appeared} ms  at ${JSON.stringify(c.first)}${moved(c) ? `  dx,dy,dw,dh ${JSON.stringify(c.max)}  changes ${JSON.stringify(c.changes)}` : ''}`)
if (b && badgeHeld && b.edges[2] > 0) console.log(`NAMED: the badge kept its left and bottom edges; its right edge moved ${b.edges[2]} px as its words changed (${report.states.map((s) => s[0]).join(' -> ')})`)
if (!report.settled) console.log('NOTE: not settled; movement after the cut is not measured')
if (report.pages > 1 && report.paged === null) { console.log('VERDICT unmeasured: the box has pages but Next was never pressed'); process.exit(2) }
if (report.pages > 1 && !/^2 of /.test(report.paged)) { console.log(`VERDICT unmeasured: Next was pressed and the pager says "${report.paged}"`); process.exit(2) }
if (movers.length) { console.log(`VERDICT moved: ${movers.map((m) => `${m.key} ${JSON.stringify(m.max)}`).join('; ')}`); process.exit(1) }
console.log(`VERDICT still: the box and ${report.controls.length} controls held still from first visible frame to settled (mode ${mode}${report.pages > 1 ? ', paged once' : ''})`)
