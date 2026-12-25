// Does anything in the Tags popup move while it loads? (board post 3708)
//
// Opens the dev harness (tools/visual/tags-harness.html, served by the dev
// server) which mounts the REAL tag line or chip, popup and panel with
// MADE-UP tags: no sign-in, no account, no user data. The harness lands a
// made-up "live read" from the booru 1.2 s after the press, the way a real
// one lands after the popup opens: the rating arrives, tags are
// recategorised from general to creator, character and series, two are
// added and one removed. The probe presses the opener the frame it is
// visible, which is the worst case, and from the first frame the popup
// exists until it has settled (no box changed for 3 s, deadline 20 s) it
// records every frame:
//   - the popup's own box, and its scroll extent;
//   - the box of every pressable thing in it (collapse, edit, rating, each
//     tag, the post link, hide), taken from the LAYOUT box so a hyped tag's
//     tumble (a transform) does not count as moving;
//   - the box of the control that opened it.
//
// Each element is named by its class and, for tags, by the order it first
// appeared in ("tag#3"). Only positions, sizes and counts leave the page, so
// the probe is safe to point at a page with real tags too.
//
// Only what a person can SEE is judged: an element counts from the first
// frame it is visible (computed visibility, not inert-and-hidden while the
// panel waits for the booru, not on another page), and a frame in which it is
// hidden is skipped. The layout box carries the page container's translate,
// so a page that turned on its own would count as movement.
//
// Prints one `tags-shift:` line of JSON, then a verdict. Since board post
// 3841 EVERY tag is judged like any other control: a tag that has been drawn
// does not move while the popup is open. The opening control is judged too,
// on its position; a change of its size alone is named (the probe does not
// say why), since nothing sits after it that the change could push. Exit 0: the popup, every
// control, every tag and the opener held still. Exit 1: something moved; each
// mover is named with how far and when. Exit 2: not measured.
//
// usage: PLAYWRIGHT_CORE=<dir> node tools/probe/tags-shift.mjs <dev origin/> firefox|chromium WxH bubble|chip [top|bottom] [answer=early|fast|late|legacy] [n=N]
//   top|bottom: where the opener sits in the window. Bottom is where the
//   newest picture in a chat is, and makes the popup slide up to fit.
//   answer: when the made-up booru answer lands (the harness says which):
//   before the popup opens, inside the panel's wait, or after it.
//   n: how many tags Matrix carries; 60 is more than any panel holds.
//   answer=legacy runs against a harness from before these modes (a161c6b,
//   the control that must fail): it has no data-answer, answers at 1200 ms
//   and ignores n.
import { createRequire } from 'node:module'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const pos = process.argv.slice(2).filter((a) => !a.includes('='))
const kv = Object.fromEntries(process.argv.slice(2).filter((a) => a.includes('=')).map((a) => a.split('=', 2)))
const [base, engine = 'firefox', size = '1366x682', view = 'bubble', at = 'bottom'] = pos
const answer = kv.answer ?? 'late'
const nTags = kv.n ?? '24'
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims || !['bubble', 'chip'].includes(view) || !['top', 'bottom'].includes(at) || !['early', 'fast', 'late', 'legacy'].includes(answer) || !/^\d+$/.test(nTags)) {
  console.error('usage: tags-shift.mjs <origin with trailing slash> firefox|chromium WxH bubble|chip [top|bottom] [answer=early|fast|late|legacy] [n=N]'); process.exit(2)
}
const viewport = { width: +dims[1], height: +dims[2] }
const phone = viewport.width <= 760
const quiet = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const launch = engine === 'firefox' ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, ...quiet } : { headless: true, ...quiet }
const context = { viewport, isMobile: phone && engine === 'chromium', hasTouch: phone && engine === 'chromium' }
// The control that opens the popup in each view. The bubble's hidden state
// (tags hidden for this image) is also .mtags-expose but has no label span.
const opener = view === 'bubble' ? '.mtags-bubble > .mtags-expose:has(.mtags-expose-label)' : 'button.mtags-chip'

const browser = await pw[engine].launch(launch)
const page = await (await browser.newContext(context)).newPage()
let report = null
let unmeasured = null
try {
  report = await (async () => {
    await page.goto(`${base}tools/visual/tags-harness.html?view=${view}&at=${at}&answer=${answer}&n=${nTags}`)
    await page.waitForSelector('[data-harness="ready"]', { timeout: 30000 })
    // The harness must have understood the mode, or the run measures another.
    const said = await page.evaluate(() => document.querySelector('[data-harness]')?.getAttribute('data-answer'))
    if (said !== (answer === 'legacy' ? null : answer)) throw new Error(`harness answered mode ${said}, asked ${answer}: a stale dev server?`)
    // The sampler is installed before the control exists, and presses it the
    // frame it becomes visible.
    await page.evaluate((opener) => {
      const S = { t0: performance.now(), pressedAt: null, controls: new Map(), ids: new WeakMap(), nextTag: 0, pop: null, anchor: null, anchorEl: null, scroll: null, lastChange: 0, firstFrame: null, frames: 0, tagsFirst: null, tagsLast: null }
      window.__tagsShift = S
      const r4 = (x, y, w, h) => [Math.round(x), Math.round(y), Math.round(w), Math.round(h)]
      const box = (el) => { const r = el.getBoundingClientRect(); return r4(r.x, r.y, r.width, r.height) }
      // Layout box in window coordinates: offsets up to the popup, which is
      // position: fixed and so the root of every chain inside it.
      const layout = (el, pop, pr) => {
        let x = 0, y = 0, n = el
        while (n && n !== pop) {
          x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent
          // The tag pages slide by a translate: that is movement the eye sees.
          if (n && n !== pop && n.classList.contains('mtags-pages')) { const m = new DOMMatrix(getComputedStyle(n).transform); x += m.m41; y += m.m42 }
          // A scrolling box inside the popup (the held tag area) is its own
          // offsetParent: fold in its border and scroll.
          if (n && n !== pop) { x += n.clientLeft - n.scrollLeft; y += n.clientTop - n.scrollTop }
        }
        if (n !== pop) return null
        return r4(pr.x + pop.clientLeft + x - pop.scrollLeft, pr.y + pop.clientTop + y - pop.scrollTop, el.offsetWidth, el.offsetHeight)
      }
      const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
      const fresh = () => ({ first: null, last: null, at: null, changes: [], max: [0, 0, 0, 0], rel: null, relMax: [0, 0, 0, 0] })
      // Absolute and relative to the opening control: a timeline that
      // scrolls carries both together, which is not the popup's doing.
      const track = (rec, now, b, t, a) => {
        const rel = a ? [b[0] - a[0], b[1] - a[1], b[2], b[3]] : b
        if (!rec.first) { rec.first = b; rec.last = b; rec.rel = rel; rec.at = t; return }
        for (let i = 0; i < 4; i++) rec.relMax[i] = Math.max(rec.relMax[i], Math.abs(rel[i] - rec.rel[i]))
        if (same(rec.last, b)) return
        if (rec.changes.length < 12) rec.changes.push({ t, box: b })
        rec.last = b; S.lastChange = now
        for (let i = 0; i < 4; i++) rec.max[i] = Math.max(rec.max[i], Math.abs(b[i] - rec.first[i]))
      }
      // A name from what the element IS, never what it says.
      const nameOf = (el) => {
        if (el.closest('.mtags-tagrow, .mod-pill') && !el.classList.contains('mtags-x')) {
          const pill = el.closest('.mod-pill') ?? el
          if (!S.ids.has(pill)) S.ids.set(pill, ++S.nextTag)
          return `tag#${S.ids.get(pill)}`
        }
        if (el.classList.contains('mtags-x')) {
          const pill = el.closest('.mtags-tagrow')?.querySelector('.mod-pill') ?? el
          if (!S.ids.has(pill)) S.ids.set(pill, ++S.nextTag)
          return `tag#${S.ids.get(pill)}-remove`
        }
        const cls = [...el.classList].filter((c) => c.startsWith('mtags-') || c.startsWith('mod-')).join('.')
        return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`
      }
      const tick = () => {
        const now = performance.now(); const t = Math.round(now - S.t0)
        if (S.pressedAt === null) {
          const el = [...document.querySelectorAll(opener)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth })
          if (el) { S.anchorEl = el; S.pressedAt = t; el.click() }
        }
        const pop = document.querySelector('.tc-anchored-pop:has(> .mtags-pop)')
        if (pop && pop.dataset.placed) {
          S.frames++
          if (S.firstFrame === null) { S.firstFrame = t; S.lastChange = now }
          const a = S.anchorEl?.isConnected ? box(S.anchorEl) : null
          S.anchor ??= fresh(); if (a) track(S.anchor, now, a, t, null)
          const pr = pop.getBoundingClientRect()
          S.pop ??= fresh(); track(S.pop, now, box(pop), t, a)
          S.scroll = { scrollHeight: pop.scrollHeight, clientHeight: pop.clientHeight }
          const seen = new Map()
          let tags = 0
          for (const el of pop.querySelectorAll('button, a[href], input, [role="button"], .mtags-rating, .mod-pill')) {
            const b = layout(el, pop, pr); if (!b || (!b[2] && !b[3])) continue
            if (getComputedStyle(el).visibility !== 'visible' || el.closest('[inert]')) continue
            const k0 = nameOf(el)
            if (k0.startsWith('tag#') && !k0.endsWith('-remove')) tags++
            const n = (seen.get(k0) ?? 0) + 1; seen.set(k0, n)
            const key = n > 1 ? `${k0}#${n}` : k0
            if (!S.controls.has(key)) S.controls.set(key, fresh())
            track(S.controls.get(key), now, b, t, a)
          }
          S.tagsFirst ??= tags; S.tagsLast = tags
        }
        if (!S.stop) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }, opener)
    // Wait until the popup has settled (no box changed for 3 s) or 20 s
    // after it appeared.
    const deadline = Date.now() + 30000
    let settled = false
    while (Date.now() < deadline) {
      const s = await page.evaluate(() => { const S = window.__tagsShift; return { settled: S.firstFrame !== null && performance.now() - S.lastChange > 3000, open: S.firstFrame !== null, since: S.firstFrame === null ? 0 : performance.now() - S.t0 - S.firstFrame } })
      if (s.settled) { settled = true; break }
      if (s.open && s.since > 20000) break
      await page.waitForTimeout(250)
    }
    return page.evaluate((settled) => {
      const S = window.__tagsShift; S.stop = true
      const out = (rec) => ({ appeared: rec.at, first: rec.first, max: rec.max, relMax: rec.relMax, changes: rec.changes })
      return {
        settled, pressedAt: S.pressedAt, firstFrame: S.firstFrame, frames: S.frames, scroll: S.scroll, tags: [S.tagsFirst, S.tagsLast],
        anchor: S.anchor && out(S.anchor), pop: S.pop && out(S.pop),
        controls: [...S.controls].map(([key, rec]) => ({ key, ...out(rec) })),
      }
    }, settled)
  })()
  await page.keyboard.press('Escape').catch(() => {})
} catch (e) {
  unmeasured = String(e?.message ?? e).split('\n')[0].slice(0, 240)
}
await browser.close().catch(() => {})
if (unmeasured && !report) { console.log('tags-shift: unmeasured:', unmeasured); process.exit(2) }

console.log(`engine: ${engine}; viewport ${size}; view ${view}; opener at ${at}; answer ${answer}; ${nTags} tags`)
console.log('tags-shift: ' + JSON.stringify(report))
if (!report || report.firstFrame === null) { console.log('VERDICT unmeasured: the popup never appeared'); process.exit(2) }
// Judged where the eye sees it: the viewport, because the harness page never
// scrolls (checked: scrollHeight against clientHeight). Were it to scroll, the
// judgement falls back to the control that opened the popup. Movement
// relative to the opener is printed beside it either way.
const still = report.scroll && report.scroll.scrollHeight <= report.scroll.clientHeight
const frame = still ? 'viewport' : 'opener'
const span = (r) => (still ? r.max : r.relMax)
const moved = (r) => span(r).some((d) => d > 0)
const isTag = (k) => /^tag#\d+(#\d+)?$/.test(k)
const am = report.anchor?.max ?? [0, 0, 0, 0]
const openerMoved = am[0] > 0 || am[1] > 0
const movers = [
  ...(report.pop && moved(report.pop) ? [{ key: 'the popup itself', ...report.pop }] : []),
  ...(openerMoved ? [{ key: 'the opener under the picture', max: am, relMax: am }] : []),
  ...report.controls.filter((c) => moved(c)),
]
const tagMoves = report.controls.filter((c) => moved(c) && isTag(c.key))
console.log(`judged against the ${frame}`)
console.log(`pressed at ${report.pressedAt} ms; popup from ${report.firstFrame} ms; tags on screen first ${report.tags[0]}, last ${report.tags[1]}; scrollHeight ${report.scroll?.scrollHeight} in clientHeight ${report.scroll?.clientHeight}; opening control moved ${JSON.stringify(am)}; settled ${report.settled}`)
for (const c of [{ key: 'popup', ...report.pop }, ...report.controls]) console.log(`  ${moved(c) ? 'MOVED' : 'still'}  ${c.key}  appeared ${c.appeared} ms  at ${JSON.stringify(c.first)}${moved(c) ? `  vs opener dx,dy,dw,dh ${JSON.stringify(c.relMax)}  absolute ${JSON.stringify(c.max)}  changes ${JSON.stringify(c.changes)}` : ''}`)
if (!report.settled) console.log('NOTE: not settled within 20 s; movement after the cut is not measured')
const tagCount = report.controls.filter((c) => isTag(c.key)).length
if (tagMoves.length) console.log(`TAGS MOVED: ${tagMoves.length} of ${tagCount}; largest ${JSON.stringify(tagMoves.reduce((m, c) => span(c).map((d, i) => Math.max(d, m[i])), [0, 0, 0, 0]))}`)
if (!openerMoved && (am[2] > 0 || am[3] > 0)) console.log(`NAMED: the opener kept its place; its size changed by ${JSON.stringify(am.slice(2))} (cause not measured)`)
if (!tagCount) { console.log('VERDICT unmeasured: no tag was ever visible in the popup'); process.exit(2) }
if (movers.length) { console.log(`VERDICT moved: ${movers.map((m) => `${m.key} ${JSON.stringify(span(m))}`).join('; ')}`); process.exit(1) }
console.log(`VERDICT still: the popup, the opener, ${report.controls.length - tagCount} controls and ${tagCount} tags held still from first visible frame to settled (answer ${answer}, ${nTags} tags)`)
