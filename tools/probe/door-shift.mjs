// Does anything on the door appear, vanish or move while it loads? (board post 3712)
//
// Two phases in one browser, each watched from the first frame the door's
// column exists until it has settled:
//   fresh   a first visit, the door opted in, no sign-in yet;
//   logout  tcprobe signs in through the door's frame, then Logs out the way a
//           person does (tcprobe signOut), and the door that comes back is
//           watched through the sign-in server's session-ended page and its
//           login form.
// Every animation frame, the page records, for each part of the door (the
// column, Fourier's area and speech, the sign-in panel, its heading and
// line, the frame, the keys box, the foot, the problem panel), whether it is
// shown and its box, plus which of Fourier's lines are drawn (not cut) and
// the name of the page the frame reports. A record is kept only when one of
// those changed. Settled means no change for 3 s (deadline 30 s).
//
// Judged per document: every part must have the box and the shown state it
// had at the door's first frame, to the pixel; a line of Fourier's may rise
// into place (opacity and a transform, not recorded) but may not be cut or
// uncut. The frame is watched as the box that holds it (.tc-door-slot),
// which the door draws from its first frame; the frame element arriving
// inside that box about a second later, with the form in it, is the one
// change board post 3712 allows, and once settled the frame must fill its box
// exactly. The settled layout of the logout phase must equal the
// fresh phase's: what shows is decided by the window, not by the page.
//
// DOOR_SHIFT_DIST=<dist dir>: serve that build at the given origin instead of
// the deployed one (as door-fit's DOOR_FIT_DIST). DOOR_SHIFT_SHOTS=<dir>: save
// a picture of the door settled on a fresh load, a second after the door
// comes back from Log out, and settled after it.
//
// Prints one `door-shift:` JSON line per phase, then a verdict. Exit 0 held
// still, 1 something changed (each change named with its frame time), 2 usage,
// 3 not measured. Geometry and page names only: no text, address or token.
//
// Two more verdicts (board post 3794):
//   empty   while Fourier's area is shown on a painted door, the time with no
//           line of hers both drawn and at an opacity above 0 (a line still
//           waiting is visible at opacity 0, so visibility alone cannot see an
//           empty panel). No stretch may be longer than her first-bubble delay
//           (FIRST_BUBBLE_MS, read from the source) plus EMPTY_SLACK_MS.
//   notice  the signed-out notice after a Log out may cover no control of the
//           column and no part of the dock, and must lie wholly inside the
//           window, in every record that shows it. The column not moving for
//           it is the main verdict above.
//
// usage: PLAYWRIGHT_CORE=<dir> node tools/probe/door-shift.mjs <origin/> firefox|chromium WxH
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1920x1243'] = process.argv.slice(2)
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims) {
  console.error('usage: door-shift.mjs <origin with trailing slash> firefox|chromium WxH'); process.exit(2)
}
const dist = process.env.DOOR_SHIFT_DIST || null
const shots = process.env.DOOR_SHIFT_SHOTS || null
const trace = process.env.DOOR_SHIFT_TRACE === '1' // print every record, for a diagnosis
const viewport = { width: +dims[1], height: +dims[2] }
const phone = viewport.width <= 760
const quiet = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const launch = engine === 'firefox' ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, ...quiet } : { headless: true, ...quiet }
const context = { viewport, isMobile: phone && engine === 'chromium', hasTouch: phone && engine === 'chromium' }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' }
const FIRST_BUBBLE_MS = +(/export const FIRST_BUBBLE_MS = (\d+)/.exec(readFileSync(new URL('../../src/onboarding/fourierRun.ts', import.meta.url), 'utf8'))?.[1] ?? NaN)
if (!Number.isFinite(FIRST_BUBBLE_MS)) { console.error('FIRST_BUBBLE_MS not found in src/onboarding/fourierRun.ts'); process.exit(2) }
const EMPTY_SLACK_MS = 200 // two frames' sampling and the timer's own lateness
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 240)

const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}; viewport ${size}${dist ? '; local build' : ''}`)
const ctx = await browser.newContext(context)
if (dist) {
  const origin = new URL(base).origin
  await ctx.route((u) => u.origin === origin, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname)
    let file = join(dist, path)
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
      if (extname(path)) return route.fulfill({ status: 404, body: '' })
      file = join(dist, 'index.html')
    }
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) })
  })
}
const page = await ctx.newPage()

let phase = 'none'
const samples = [] // { phase, doc, t, s }
let lastAt = 0
let shotArmed = false
let backShot = null
await page.exposeBinding('__doorShift', (_src, rec) => {
  if (phase === 'none') return
  samples.push({ phase, ...rec })
  if (trace) console.log(`trace ${phase} t=${rec.t} page=${rec.s.page} painted=${rec.s.painted} op=${rec.s.op} lit=${rec.s.lit} notice=${JSON.stringify(rec.s.notice)} signin=${JSON.stringify(rec.s.signin)} lines=${rec.s.lines}`)
  lastAt = Date.now()
  // A second after the door back from Log out is first PAINTED: an unpainted
  // record (the face hold) or the signed-in page would picture nothing.
  if (shots && phase === 'logout' && !shotArmed && rec.s?.painted) {
    shotArmed = true
    backShot = new Promise((done) => setTimeout(() => { page.screenshot({ path: join(shots, `door-${engine}-${size}-logout-1s.png`) }).catch(() => {}).then(done) }, 1000))
  }
})
await page.addInitScript(() => {
  if (window !== window.top) return
  const doc = Math.round(performance.timeOrigin)
  const PARTS = {
    column: '.tc-door-panels',
    fourier: '.tc-door-fourier',
    say: '.tc-door-fourier .fc-say',
    signin: ".tc-door-panel[data-panel='signin']",
    heading: '.tc-door-heading',
    where: '.tc-door-where',
    frame: '.tc-door-slot',
    keys: ".tc-door-panel[data-panel='keys']",
    foot: '.tc-door-foot',
    problem: '.tc-door-problem',
  }
  let last = ''
  // Sampled AFTER each frame is drawn, not in requestAnimationFrame: a frame
  // callback runs before that frame's layout and ResizeObserver callbacks, so
  // it can read a state the page never paints (her lines are cut by a
  // ResizeObserver, board post 3712). A message posted from the frame
  // callback runs once the frame's rendering is done.
  const after = new MessageChannel()
  const tick = () => {
    after.port2.postMessage(0)
    requestAnimationFrame(tick)
  }
  after.port1.onmessage = () => {
    const col = document.querySelector(PARTS.column)
    if (col) {
      // Whether the column is shown at all: the door holds it unpainted until
      // the house face has loaded (board post 3712), and at opacity 0 while its
      // leaves swing shut after a Log out (door.css, data-closing), then fades
      // it in whole. Frames before the first fully shown one are not judged;
      // after it, going unshown (hidden or faded at all) is a change.
      const cs = getComputedStyle(col)
      const s = { page: col.getAttribute('data-page') ?? '(none)', painted: cs.visibility === 'visible' && cs.opacity === '1' }
      for (const [k, sel] of Object.entries(PARTS)) {
        const el = document.querySelector(sel)
        if (!el) { s[k] = null; continue }
        const r = el.getBoundingClientRect()
        const shown = getComputedStyle(el).display !== 'none' && r.height > 0
        s[k] = shown ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : 'hidden'
      }
      // The frame element itself, not judged: it may arrive inside its box.
      const f = document.querySelector('iframe.tc-door-frame')?.getBoundingClientRect()
      s.inner = f ? [Math.round(f.left), Math.round(f.top), Math.round(f.width), Math.round(f.height)] : null
      const lines = [...document.querySelectorAll('.tc-door-fourier .fc-line')]
      s.lines = lines.map((l) => (getComputedStyle(l).visibility === 'visible' && getComputedStyle(l.closest('.tc-door-fourier')).display !== 'none' ? 'd' : '-')).join('')
      // How many of her lines can be SEEN: drawn, not cut, and with the line
      // and its bubble at an opacity above 0 (board post 3794). Not judged as a
      // change: the empty verdict reads it.
      const op = (el) => (el ? +getComputedStyle(el).opacity : 1)
      s.lit = lines.filter((l) => !l.hasAttribute('data-fc-cut') && getComputedStyle(l).visibility === 'visible' && op(l) * op(l.querySelector('.fc-bubble')) > 0).length
      // The signed-out notice: its box, the column controls and the dock it
      // overlaps (named by tag and class, never by text), and whether any of it
      // is outside the window. Not judged as a change: it is meant to arrive.
      const n = document.querySelector('.tc-signout-status')
      const nr = n?.getBoundingClientRect()
      if (n && nr.width > 0 && nr.height > 0 && getComputedStyle(n).visibility === 'visible') {
        const over = (r) => r.width > 0 && r.height > 0 && r.left < nr.right && r.right > nr.left && r.top < nr.bottom && r.bottom > nr.top
        const name = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''}`
        const cover = []
        for (const el of col.querySelectorAll('a[href], button, input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])')) {
          if (n.contains(el) || el.closest('[aria-hidden="true"]')) continue
          if (getComputedStyle(el).visibility !== 'visible') continue
          if (over(el.getBoundingClientRect())) cover.push(name(el))
        }
        const dock = document.querySelector('fourier-dock')
        const dockBoxes = dock ? [dock, ...(dock.shadowRoot?.querySelectorAll('.panel, .corners, .volume') ?? [])] : []
        if (dockBoxes.some((el) => over(el.getBoundingClientRect()))) cover.push('the dock')
        const out = nr.left < 0 || nr.top < 0 || nr.right > innerWidth || nr.bottom > innerHeight
        s.notice = { box: [Math.round(nr.left), Math.round(nr.top), Math.round(nr.width), Math.round(nr.height)], cover, out }
      } else s.notice = null
      // The dock's published height, not judged: it explains a column change.
      s.dockH = getComputedStyle(document.documentElement).getPropertyValue('--fourier-dock-h').trim() || null
      // The column's opacity, for the trace only: painted above judges it.
      s.op = cs.opacity
      const key = JSON.stringify(s)
      if (key !== last) { last = key; window.__doorShift({ doc, t: Math.round(performance.now()), s }) }
    }
  }
  requestAnimationFrame(tick)
})

async function settle(what) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    await page.waitForTimeout(250)
    if (samples.some((x) => x.phase === phase) && Date.now() - lastAt >= 3000) return true
  }
  throw new Error(`${what}: the door did not settle in 30 s`)
}

function judge(name) {
  const mine = samples.filter((x) => x.phase === name)
  const docs = [...new Set(mine.map((x) => x.doc))]
  const changes = []
  const held = []
  let settled = null
  const empties = []
  const notices = []
  let noticeSeen = false
  for (const d of docs) {
    const all = mine.filter((x) => x.doc === d)
    const from = all.findIndex((x) => x.s.painted)
    held.push({ doc: docs.indexOf(d), frames: from < 0 ? all.length : from, ms: from <= 0 ? 0 : all[from].t - all[0].t })
    if (from < 0) { changes.push({ doc: docs.indexOf(d), t: 0, part: 'painted', from: false, to: 'never', page: all[all.length - 1].s.page }); continue }
    const seq = all.slice(from)
    const first = seq[0].s
    for (const x of seq.slice(1)) {
      for (const k of Object.keys(first)) {
        if (k === 'page' || k === 'inner' || k === 'dockH' || k === 'op' || k === 'lit' || k === 'notice') continue
        if (JSON.stringify(x.s[k]) !== JSON.stringify(first[k])) changes.push({ doc: docs.indexOf(d), t: x.t - seq[0].t, part: k, from: first[k], to: x.s[k], page: x.s.page })
      }
    }
    settled = seq[seq.length - 1].s
    // The longest stretch her area is shown with nothing of hers to see. A
    // stretch still open when the door settled runs to the last record and is
    // marked open: an area left empty is a failure however short the run.
    let since = null
    for (const x of seq) {
      const empty = Array.isArray(x.s.fourier) && x.s.lit === 0
      if (empty && since === null) since = x
      if (!empty && since !== null) { empties.push({ doc: docs.indexOf(d), at: since.t - seq[0].t, ms: x.t - since.t, page: since.s.page, open: false }); since = null }
    }
    if (since !== null) empties.push({ doc: docs.indexOf(d), at: since.t - seq[0].t, ms: seq[seq.length - 1].t - since.t, page: since.s.page, open: true })
    for (const x of seq) if (x.s.notice && (x.s.notice.cover.length || x.s.notice.out)) notices.push({ doc: docs.indexOf(d), t: x.t - seq[0].t, ...x.s.notice, page: x.s.page })
    if (seq.some((x) => x.s.notice)) noticeSeen = true
  }
  // One entry per part and change, not per frame.
  const seen = new Set()
  const distinct = changes.filter((c) => { const k = `${c.doc}|${c.part}|${JSON.stringify(c.to)}`; if (seen.has(k)) return false; seen.add(k); return true })
  const pages = [...new Set(mine.map((x) => x.s.page))]
  const longestEmpty = empties.reduce((m, e) => (e.ms > (m?.ms ?? -1) ? e : m), null)
  const seenNotice = new Set()
  const noticeBad = notices.filter((c) => { const k = `${c.doc}|${JSON.stringify(c.box)}|${c.cover.join()}|${c.out}`; if (seenNotice.has(k)) return false; seenNotice.add(k); return true })
  return { phase: name, documents: docs.length, records: mine.length, pages, held, changes: distinct, longestEmpty, empties: empties.filter((e) => e.open || e.ms > FIRST_BUBBLE_MS + EMPTY_SLACK_MS), noticeSeen, noticeBad, settled }
}

let report = []
let unmeasured = null
try {
  phase = 'fresh'
  await page.goto(base)
  await page.evaluate(() => localStorage.setItem('net.41chan.door_opt_in', '1'))
  samples.length = 0
  await page.reload()
  await page.frameLocator('iframe.tc-door-frame').locator('input[name="username"]').waitFor({ timeout: 30000 })
  await settle('fresh')
  if (shots) await page.screenshot({ path: join(shots, `door-${engine}-${size}-fresh-settled.png`) }).catch(() => {})
  report.push(judge('fresh'))

  phase = 'signin'
  await signInFramed(page, base, 3000)
  phase = 'logout'
  try {
    await signOut(page)
  } catch (e) { console.log(`sign-out: ${firstLine(e)}`) }
  await backShot // the 1 s picture, if it was armed, is written before settling ends
  await page.frameLocator('iframe.tc-door-frame').locator('input[name="username"]').waitFor({ timeout: 30000 })
  await settle('logout')
  if (shots) await page.screenshot({ path: join(shots, `door-${engine}-${size}-logout-settled.png`) }).catch(() => {})
  report.push(judge('logout'))
} catch (e) {
  // Where it stopped: the phase, the path the page is on and the last pages
  // the frame reported, by name only.
  const where = await page.evaluate(() => ({ path: location.pathname, mas: (window.__tcMasPages ?? []).slice(-4).map((x) => x.page) })).catch(() => null)
  unmeasured = `${phase}: ${firstLine(e)}${where ? ` (on ${where.path}; frame pages ${where.mas.join(' > ') || 'none'})` : ''}`
}
await browser.close().catch(() => {})

for (const r of report) console.log('door-shift: ' + JSON.stringify(r))
if (unmeasured) { console.log(`UNMEASURED: ${unmeasured}`); process.exit(3) }
const [fresh, out] = report
const failures = []
for (const r of report) for (const c of r.changes) failures.push(`${r.phase} doc ${c.doc} +${c.t} ms: ${c.part} ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)} (page ${c.page})`)
for (const r of report) for (const e of r.empties) failures.push(`${r.phase} doc ${e.doc} +${e.at} ms: Fourier's area shown with no line to see for ${e.ms} ms${e.open ? ' and still empty when settled' : ''} (limit ${FIRST_BUBBLE_MS + EMPTY_SLACK_MS} ms; page ${e.page})`)
for (const r of report) for (const c of r.noticeBad) failures.push(`${r.phase} doc ${c.doc} +${c.t} ms: the signed-out notice ${JSON.stringify(c.box)}${c.cover.length ? ` covers ${c.cover.join(', ')}` : ''}${c.out ? ' runs outside the window' : ''} (page ${c.page})`)
if (!out.noticeSeen) failures.push('logout: the signed-out notice was never seen on the door')
if (!out.pages.includes('login')) failures.push(`logout: the frame never reported the login page (pages ${out.pages.join(',')})`)
for (const r of report) if (JSON.stringify(r.settled.inner) !== JSON.stringify(r.settled.frame)) failures.push(`${r.phase}: settled, the frame ${JSON.stringify(r.settled.inner)} does not fill its box ${JSON.stringify(r.settled.frame)}`)
// A fresh load and a Log out must show the same parts and the same whole
// lines, with the frame the same size (board post 3712, item 3). Where they
// sit may differ: after a Log out the keys box truly reads Ready, its copy one
// line shorter, and the centred column follows it. That is said as a note.
const NOT_LAYOUT = new Set(['page', 'lit', 'notice'])
const shows = (s) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => !NOT_LAYOUT.has(k)).map(([k, v]) => [k, Array.isArray(v) ? (k === 'frame' || k === 'inner' ? v.slice(2) : 'shown') : v])))
const shape = (s) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => !NOT_LAYOUT.has(k))))
if (shows(fresh.settled) !== shows(out.settled)) failures.push(`settled, a fresh load and a Log out show different things: fresh ${shows(fresh.settled)} vs logout ${shows(out.settled)}`)
else if (shape(fresh.settled) !== shape(out.settled)) {
  const moved = Object.keys(fresh.settled).filter((k) => !NOT_LAYOUT.has(k) && JSON.stringify(fresh.settled[k]) !== JSON.stringify(out.settled[k]))
  console.log(`NOTE: same parts shown; settled positions differ between a fresh load and a Log out in ${moved.join(',')}: keys fresh ${JSON.stringify(fresh.settled.keys)} vs logout ${JSON.stringify(out.settled.keys)}`)
}
if (failures.length) { console.log('FAIL\n  ' + failures.join('\n  ')); process.exit(1) }
console.log(`PASS: nothing on the door appeared, vanished or moved; her area never empty past ${FIRST_BUBBLE_MS + EMPTY_SLACK_MS} ms (longest fresh ${fresh.longestEmpty?.ms ?? 0}, logout ${out.longestEmpty?.ms ?? 0}); the notice covered nothing (fresh ${fresh.records} records, logout ${out.records} records over pages ${out.pages.join(',')})`)
