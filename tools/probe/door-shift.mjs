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
  if (trace) console.log(`trace ${phase} t=${rec.t} page=${rec.s.page} painted=${rec.s.painted} op=${rec.s.op} signin=${JSON.stringify(rec.s.signin)} lines=${rec.s.lines}`)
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
  for (const d of docs) {
    const all = mine.filter((x) => x.doc === d)
    const from = all.findIndex((x) => x.s.painted)
    held.push({ doc: docs.indexOf(d), frames: from < 0 ? all.length : from, ms: from <= 0 ? 0 : all[from].t - all[0].t })
    if (from < 0) { changes.push({ doc: docs.indexOf(d), t: 0, part: 'painted', from: false, to: 'never', page: all[all.length - 1].s.page }); continue }
    const seq = all.slice(from)
    const first = seq[0].s
    for (const x of seq.slice(1)) {
      for (const k of Object.keys(first)) {
        if (k === 'page' || k === 'inner' || k === 'dockH' || k === 'op') continue
        if (JSON.stringify(x.s[k]) !== JSON.stringify(first[k])) changes.push({ doc: docs.indexOf(d), t: x.t - seq[0].t, part: k, from: first[k], to: x.s[k], page: x.s.page })
      }
    }
    settled = seq[seq.length - 1].s
  }
  // One entry per part and change, not per frame.
  const seen = new Set()
  const distinct = changes.filter((c) => { const k = `${c.doc}|${c.part}|${JSON.stringify(c.to)}`; if (seen.has(k)) return false; seen.add(k); return true })
  const pages = [...new Set(mine.map((x) => x.s.page))]
  return { phase: name, documents: docs.length, records: mine.length, pages, held, changes: distinct, settled }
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
if (!out.pages.includes('login')) failures.push(`logout: the frame never reported the login page (pages ${out.pages.join(',')})`)
for (const r of report) if (JSON.stringify(r.settled.inner) !== JSON.stringify(r.settled.frame)) failures.push(`${r.phase}: settled, the frame ${JSON.stringify(r.settled.inner)} does not fill its box ${JSON.stringify(r.settled.frame)}`)
// A fresh load and a Log out must show the same parts and the same whole
// lines, with the frame the same size (board post 3712, item 3). Where they
// sit may differ: after a Log out the keys box truly reads Ready, its copy one
// line shorter, and the centred column follows it. That is said as a note.
const shows = (s) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'page').map(([k, v]) => [k, Array.isArray(v) ? (k === 'frame' || k === 'inner' ? v.slice(2) : 'shown') : v])))
const shape = (s) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'page')))
if (shows(fresh.settled) !== shows(out.settled)) failures.push(`settled, a fresh load and a Log out show different things: fresh ${shows(fresh.settled)} vs logout ${shows(out.settled)}`)
else if (shape(fresh.settled) !== shape(out.settled)) {
  const moved = Object.keys(fresh.settled).filter((k) => k !== 'page' && JSON.stringify(fresh.settled[k]) !== JSON.stringify(out.settled[k]))
  console.log(`NOTE: same parts shown; settled positions differ between a fresh load and a Log out in ${moved.join(',')}: keys fresh ${JSON.stringify(fresh.settled.keys)} vs logout ${JSON.stringify(out.settled.keys)}`)
}
if (failures.length) { console.log('FAIL\n  ' + failures.join('\n  ')); process.exit(1) }
console.log(`PASS: nothing on the door appeared, vanished or moved (fresh ${fresh.records} records, logout ${out.records} records over pages ${out.pages.join(',')})`)
