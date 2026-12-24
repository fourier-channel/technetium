// The closed door, signed out: does the sign-in server's login form fit the
// door's frame unscrolled, and is anything pressable under the site dock in
// each of its corners? Board posts 3613 and 3712.
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/probe/door-fit.mjs <origin with trailing slash> firefox|chromium [WxH,WxH,...]
//
// Default sizes: 1920x1243,2560x1300,1920x1080,1920x950,1440x789,1366x768,
// 1366x650,390x844,390x664,375x553,360x640 (the last three: a phone with its
// address bar showing, board post 3815). No sign-in: a
// fresh browser per size, the door opted in (doorMode.ts DOOR_OPT_IN_KEY) and
// shown after an 8 s dwell, as a person arriving would see it.
//
// FIT: username, password and Continue each end inside the frame's visible
// height with the frame unscrolled. Where all three cannot, the short line
// says which do; the verdict needs all three at every size except those named
// in DOOR_FIT_PASSWORD_ONLY (a comma list of WxH), which need the password.
//
// LAYOUT (board post 3712): the frame is the form's height, not what is left:
// no more than EMPTY_MAX px stand empty under the form's last line. Every
// bubble of Fourier's that is drawn is whole inside her area, and an area that
// draws no bubble draws no box. The keys box, where shown, is whole, and the
// column does not scroll. The line printed is the layout, for the record.
//
// DOOR_FIT_SCALE=<n> (e.g. 1.25): the device scale. At a fractional scale the
// strip under the frame's bottom edge is read off a screenshot and any light
// pixel there (all channels over 160) is a LIGHT LINE, a FAIL.
//
// DOCK: for the dock in each of the four corners, every pressable thing on
// the door (link, button, input, the frame itself) and the door's scrolling
// column are measured against the dock's ground (dockBox's rule: the host
// and its open shadow menus). Any overlap is COVERED: a thing that scrolls
// under the dock is pressable there too, so the column's own box counts.
//
// Exit 0 PASS, 1 FAIL, 2 usage, 3 UNMEASURED (the form or the dock never
// appeared: nothing is known about the fit).
import { createRequire } from 'node:module'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
// DOOR_FIT_DIST=<dir>: answer the page's own origin from a local build
// (npm run build's dist/) instead of the network, so a change is measured at
// the origin the sign-in frame accepts before anything is published. Only
// same-origin requests are answered; the sign-in frame is the real one.
const dist = process.env.DOOR_FIT_DIST || null
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' }
async function serveDist(ctx) {
  const origin = new URL(process.argv[2]).origin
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
const [base, engine = 'firefox', sizeArg = '1920x1243,2560x1300,1920x1080,1920x950,1440x789,1366x768,1366x650,390x844,390x664,375x553,360x640'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: door-fit.mjs <origin with trailing slash> firefox|chromium [WxH,...]'); process.exit(2)
}
const sizes = sizeArg.split(',').map((s) => { const m = /^(\d+)x(\d+)$/.exec(s.trim()); if (!m) { console.error(`bad size ${s}`); process.exit(2) } return [+m[1], +m[2]] })
const passwordOnly = new Set((process.env.DOOR_FIT_PASSWORD_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean))
const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right']
const FAILED_TRY_DROP = 40 // px; Continue's bottom 375 -> 415 after one failed sign-in (board post 3655)
const EMPTY_MAX = 40 // px under the form's last line (board post 3712)
const scale = process.env.DOOR_FIT_SCALE ? Number(process.env.DOOR_FIT_SCALE) : 1
if (!(scale > 0)) { console.error('DOOR_FIT_SCALE must be a positive number'); process.exit(2) }

const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } }
  : { headless: true }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}`)

/** In the page: the dock's ground and every pressable thing on the door it overlaps. */
function dockCover() {
  const dock = document.querySelector('fourier-dock')
  if (!dock) return { error: 'no fourier-dock on the page' }
  const boxes = [dock, ...(dock.shadowRoot?.querySelectorAll('.panel, .corners, .volume') ?? [])]
    .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
  if (!boxes.length) return { error: 'the dock has no box' }
  const d = { l: Math.min(...boxes.map((r) => r.left)), t: Math.min(...boxes.map((r) => r.top)), r: Math.max(...boxes.map((r) => r.right)), b: Math.max(...boxes.map((r) => r.bottom)) }
  const over = (r) => r.width > 0 && r.height > 0 && r.left < d.r && r.right > d.l && r.top < d.b && r.bottom > d.t
  const name = (el) => {
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''
    const t = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 28)
    return `${el.tagName.toLowerCase()}${cls}${t ? ` "${t}"` : ''}`
  }
  const door = document.querySelector('.tc-door')
  if (!door) return { error: 'no door on the page' }
  const covered = []
  // A thing inside the scrolling column shows, and takes a press, only where
  // the column's own box is: past its edge it is clipped. So its box is cut
  // to the column's before the test, and the column's box is tested on its own
  // below. Uncut, a frame taller than a short column (375x553, board post
  // 3815) read as under a dock that only the clipped part reached.
  const col = door.querySelector('.tc-door-panels')
  const cr = col?.getBoundingClientRect()
  const cut = (el, r) => {
    if (!cr || !col.contains(el)) return r
    const left = Math.max(r.left, cr.left), top = Math.max(r.top, cr.top)
    const right = Math.min(r.right, cr.right), bottom = Math.min(r.bottom, cr.bottom)
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
  }
  for (const el of door.querySelectorAll('a[href], button, input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])')) {
    if (el.closest('[aria-hidden="true"]')) continue
    const r = cut(el, el.getBoundingClientRect())
    if (over(r)) covered.push(`${name(el)}@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`)
  }
  if (col && over(col.getBoundingClientRect())) {
    const r = col.getBoundingClientRect()
    covered.push(`the scrolling column@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`)
  }
  return { dock: `${Math.round(d.l)},${Math.round(d.t)} ${Math.round(d.r - d.l)}x${Math.round(d.b - d.t)}`, corner: dock.getAttribute('corner'), covered }
}

let fail = false
let unmeasured = false
// The colour scheme the page is told the system prefers (light, dark or
// no-preference). Playwright's own default is light; the sign-in form follows it.
const SCHEME = process.env.DOOR_FIT_SCHEME || 'light'
if (!['light', 'dark', 'no-preference'].includes(SCHEME)) {
  console.error(`DOOR_FIT_SCHEME must be light, dark or no-preference, not ${SCHEME}`)
  process.exit(2)
}
console.log(`colour scheme: ${SCHEME}`)
for (const [w, h] of sizes) {
  const size = `${w}x${h}`
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: SCHEME })
  if (dist) await serveDist(ctx)
  await ctx.addInitScript(() => { try { localStorage.setItem('net.41chan.door_opt_in', '1') } catch { /* reported by the wait below */ } })
  const page = await ctx.newPage()
  try {
    await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.locator('iframe.tc-door-frame').waitFor({ state: 'attached', timeout: 30000 })
    const fh = await page.locator('iframe.tc-door-frame').elementHandle()
    const frame = await fh.contentFrame()
    await frame.locator('input[name="password"]').waitFor({ state: 'attached', timeout: 30000 })
    await page.waitForTimeout(8000)
    const fit = await frame.evaluate(() => {
      const se = document.scrollingElement
      const bottom = (sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().bottom) : null }
      const cont = [...document.querySelectorAll('button[type="submit"], button')].find((b) => /continue/i.test(b.textContent ?? ''))
      // The form's last line: the lowest drawn LEAF box in the page. A box
      // with children is a container, and its padding is not a line.
      let last = 0
      for (const el of document.body.querySelectorAll('*')) {
        if (el.children.length) continue
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility === 'visible') last = Math.max(last, r.bottom)
      }
      return {
        last: Math.round(last),
        // The frame's page must not scroll: its content is the frame's height.
        docScrolls: !!se && se.scrollHeight > se.clientHeight + 1,
        docHeight: se ? se.scrollHeight : null,
        height: innerHeight,
        scrolled: Math.round(se?.scrollTop ?? 0),
        username: bottom('input[name="username"]'),
        password: bottom('input[name="password"]'),
        continue: cont ? Math.round(cont.getBoundingClientRect().bottom) : null,
      }
    })
    const page_ = await page.evaluate(() => document.querySelector('.tc-door-panels')?.getAttribute('data-page') ?? null)
    const inSight = (v) => v !== null && v <= fit.height && fit.scrolled === 0
    const whole = ['username', 'password', 'continue'].filter((k) => inSight(fit[k]))
    const need = passwordOnly.has(size) ? ['password'] : ['username', 'password', 'continue']
    // A failed try adds MAS's error line above the fields and moves Continue
    // down by its height (#3655: one failed sign-in measured Continue's bottom
    // 40px lower, at desktop and phone widths alike). Judged from this frame
    // without spending a try on the test account, so the probe never trips
    // a rate limit.
    const afterFail = fit.continue === null ? null : fit.continue + FAILED_TRY_DROP
    const okAfterFail = passwordOnly.has(size) || inSight(afterFail)
    const ok = need.every((k) => whole.includes(k)) && okAfterFail
    if (!ok) fail = true
    console.log(`${size} page=${page_} frame=${fit.height} scrolled=${fit.scrolled} username=${fit.username} password=${fit.password} continue=${fit.continue}: ${ok ? 'FITS' : 'CUT'} (in sight: ${whole.join(', ') || 'none'}${passwordOnly.has(size) ? '; password needed here' : ''}; after a failed try Continue ends at ${afterFail}: ${inSight(afterFail) ? 'in sight' : 'CUT'})`)

    // LAYOUT, in the door's own page.
    const lay = await page.evaluate(() => {
      const shown = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0
      const col = document.querySelector('.tc-door-panels')
      const area = document.querySelector('.tc-door-fourier')
      const keys = document.querySelector(".tc-door-panel[data-panel='keys']")
      const c = col.getBoundingClientRect()
      const out = { colH: Math.round(c.height), colScrolls: col.scrollHeight > col.clientHeight + 1, fourier: 'hidden', lines: '', cutBubbles: [], emptyBox: false, keys: 'hidden', keysWhole: true }
      if (shown(area)) {
        const a = area.getBoundingClientRect()
        const lines = [...area.querySelectorAll('.fc-line')]
        const drawn = lines.filter((l) => getComputedStyle(l).visibility === 'visible')
        out.fourier = `${Math.round(a.height)}px`
        out.lines = `${drawn.length}/${lines.length}`
        out.lineH = lines.map((l) => l.offsetHeight).join('+')
        // A drawn line's layout box (its 6px arrival offset aside) inside the area.
        for (const l of drawn) {
          const top = l.getBoundingClientRect().top - (l.hasAttribute('data-fc-pending') ? 6 : 0)
          if (top < a.top - 0.5 || top + l.getBoundingClientRect().height > a.bottom + 0.5) out.cutBubbles.push(`line ${lines.indexOf(l)}`)
        }
        // Shown with no whole line: an empty area holding space, box or no box.
        out.emptyBox = drawn.length === 0
      }
      if (shown(keys)) {
        const k = keys.getBoundingClientRect()
        out.keys = `${Math.round(k.height)}px`
        out.keysWhole = k.top >= c.top - 0.5 && k.bottom <= c.bottom + 0.5 && !out.colScrolls
      }
      // What the column's content needs: its paddings, each shown child and the
      // gaps between them. The size thresholds in door.css are sums of these.
      const cs = getComputedStyle(col)
      const kids = [...col.children].filter((k) => getComputedStyle(k).display !== 'none')
      out.need = Math.ceil(parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + kids.reduce((n, k) => n + k.getBoundingClientRect().height, 0) + Math.max(0, kids.length - 1) * (parseFloat(cs.rowGap) || 0))
      out.parts = kids.map((k) => `${(k.className.match(/tc-door-[a-z]+/) || [k.tagName])[0].replace('tc-door-', '')}${k.dataset.panel ? ':' + k.dataset.panel : ''}=${Math.round(k.getBoundingClientRect().height)}`).join(' ')
      const f = document.querySelector('iframe.tc-door-frame')?.getBoundingClientRect()
      out.frameTop = f ? Math.round(f.top) : null
      out.frameBottom = f ? Math.round(f.bottom) : null
      return out
    })
    const empty = fit.height - fit.last
    const layOk = empty <= EMPTY_MAX && !fit.docScrolls && !lay.cutBubbles.length && !lay.emptyBox && lay.keysWhole
    if (!layOk) fail = true
    console.log(`  layout: column ${lay.colH} needs ${lay.need} (${lay.parts})${lay.colScrolls ? ' SCROLLS' : ''}; fourier ${lay.fourier}${lay.lines ? ` drawing ${lay.lines} lines (${lay.lineH})` : ''}; keys ${lay.keys}; frame ${lay.frameTop}-${lay.frameBottom}, form ends ${fit.last} of ${fit.height}, ${empty}px empty: ${layOk ? 'OK' : 'BAD'}${empty > EMPTY_MAX ? ` (over ${EMPTY_MAX}px empty)` : ''}${fit.docScrolls ? ` (the frame's page scrolls: ${fit.docHeight} in ${fit.height})` : ''}${lay.cutBubbles.length ? ` (cut: ${lay.cutBubbles.join(', ')})` : ''}${lay.emptyBox ? ' (an empty area)' : ''}${lay.keysWhole ? '' : ' (keys box not whole)'}`)
    if (scale !== 1 && lay.frameBottom !== null) {
      // The strip from 3 CSS px above the frame's bottom edge to 3 below.
      const png = await page.screenshot({ clip: { x: 0, y: Math.max(0, lay.frameBottom - 3), width: w, height: 6 }, type: 'png' })
      if (process.env.DOOR_FIT_STRIPS) {
        const { writeFileSync } = await import('node:fs')
        writeFileSync(`${process.env.DOOR_FIT_STRIPS}/edge-${engine}-${w}x${h}-${scale}.png`, png)
        const f = await page.evaluate(() => { const r = document.querySelector('iframe.tc-door-frame').getBoundingClientRect(); return { x: r.left, w: r.width } })
        writeFileSync(`${process.env.DOOR_FIT_STRIPS}/frame-${engine}-${w}x${h}-${scale}.png`, await page.screenshot({ clip: { x: Math.max(0, f.x - 20), y: Math.max(0, lay.frameBottom - 60), width: f.w + 40, height: 80 }, type: 'png' }))
      }
      const light = await page.evaluate(async (b64) => {
        const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
        const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0)
        const d = cx.getImageData(0, 0, img.width, img.height).data
        const lit = (i) => d[i] > 160 && d[i + 1] > 160 && d[i + 2] > 160
        // The form's own background, read in the frame's middle at the strip's
        // top row: a light form (the sign-in page in a light colour scheme) is
        // light to its edge, so only the rows outside the frame are judged.
        const formLight = lit((Math.floor(img.width / 2)) * 4)
        const firstOutside = formLight ? Math.round(img.height / 2) : 0
        let n = 0
        for (let y = firstOutside; y < img.height; y++) for (let x = 0; x < img.width; x++) if (lit((y * img.width + x) * 4)) n++
        return { n, formLight }
      }, png.toString('base64'))
      if (light.n) fail = true
      console.log(`  frame edge at scale ${scale} (${light.formLight ? 'light form: below the frame only' : 'dark form'}): ${light.n ? `LIGHT LINE (${light.n} light pixels)` : 'no light pixel'}`)
    }

    // The dock is moved by its own place(), the path a person's choice takes,
    // so the root's data-fourier-dock-corner (what the door reserves by)
    // follows; setting the host's corner attribute alone moves the dock and
    // leaves the root behind, which measured a reserve nobody would see.
    for (const c of CORNERS) {
      const root = await page.evaluate((c) => { const d = document.querySelector('fourier-dock'); if (!d || typeof d.place !== 'function') return null; d.place(c); return true }, c)
      if (!root) { unmeasured = true; console.log(`  dock ${c}: UNMEASURED the dock has no place()`); continue }
      await page.waitForTimeout(400)
      const m = await page.evaluate(dockCover)
      if (m.error) { unmeasured = true; console.log(`  dock ${c}: UNMEASURED ${m.error}`); continue }
      const published = await page.evaluate(() => document.documentElement.getAttribute('data-fourier-dock-corner'))
      if (published !== c) { unmeasured = true; console.log(`  dock ${c}: UNMEASURED the root says ${published}`); continue }
      if (m.covered.length) fail = true
      console.log(`  dock ${c} at ${m.dock}: ${m.covered.length ? 'COVERED' : 'clear'}`)
      for (const x of m.covered) console.log(`    under it: ${x}`)
    }
    await page.evaluate(() => { const d = document.querySelector('fourier-dock'); if (d && typeof d.placeFromMemory === 'function') d.placeFromMemory() })
  } catch (e) {
    unmeasured = true
    console.log(`${size}: UNMEASURED ${String(e?.message ?? e).split('\n')[0].replace(/https?:\/\/[^ "]+/g, '<url>')}`)
  } finally {
    await ctx.close()
  }
}
await browser.close()
if (dist) console.log(`served from local build ${dist}`)
console.log(unmeasured ? 'UNMEASURED' : fail ? 'FAIL' : 'PASS')
process.exit(unmeasured ? 3 : fail ? 1 : 0)
