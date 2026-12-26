// tc.146: on the served client, a single picture sent with words shows them
// under the picture, and a plain picture shows none (L26; technetium 556fe89).
// checks/mediaCaption.check.ts proves the rule and the source; this proves the
// page a person is served draws it.
//
//   PLAYWRIGHT_CORE=<playwright-core dir> node tools/probe/caption-live.mjs <origin/> [firefox|chromium]
//
// CAPTION_DIST=<dir> answers the page's own origin from a local build
// (serveDist.mjs), so a build without the caption row can be run red first;
// the sign-in server and the homeserver are the real ones either way.
//
// Signed in as tcprobe (memory tc-headless-test-login), in the one room whose
// only member is tcprobe. It refuses an encrypted room: these events are sent
// through the plain API, and cleartext must never go into an encrypted room.
// It uploads one made-up 48x48 picture, sends it twice (with words, and
// plain), opens the room, reads only its own two rows, and redacts both on the
// way out, on failure too. It prints no message text: the words are compared
// inside the page and only true/false comes back. Signs out at the end.
// Exit 0 PASS, 1 FAIL, 2 could not measure.
import { createRequire } from 'node:module'
import { probeRun } from './tcprobe.mjs'
import { serveDist } from './serveDist.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox'] = process.argv.slice(2)
if (!base || !base.endsWith('/')) { console.error('usage: caption-live.mjs <origin/> [firefox|chromium]'); process.exit(2) }
const dist = process.env.CAPTION_DIST || null
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// One homeserver call from inside the page, with the session the page holds:
// the token never leaves the page. Answers { status, body }.
function api(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const s = JSON.parse(localStorage.getItem('matrix-client:session'))
    const r = await fetch(s.homeserverUrl.replace(/\/$/, '') + path, {
      method, headers: { Authorization: 'Bearer ' + s.accessToken, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const t = await r.text()
    let j; try { j = JSON.parse(t) } catch { j = { raw: t.slice(0, 200) } }
    return { status: r.status, body: j }
  }, { method, path, body })
}

// A made-up picture drawn in the page and uploaded from it. Answers its mxc.
function uploadPicture(page) {
  return page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 48; c.height = 48
    const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 48, 48); g.fillStyle = '#fff'; g.fillRect(12, 12, 24, 24)
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'))
    const s = JSON.parse(localStorage.getItem('matrix-client:session'))
    const r = await fetch(s.homeserverUrl.replace(/\/$/, '') + '/_matrix/media/v3/upload?filename=tc146.png', {
      method: 'POST', headers: { Authorization: 'Bearer ' + s.accessToken, 'Content-Type': 'image/png' }, body: blob,
    })
    const j = await r.json().catch(() => ({}))
    return { status: r.status, mxc: j.content_uri ?? null, size: blob.size }
  })
}

const enc = encodeURIComponent

async function soloRoom(page) {
  const joined = await api(page, 'GET', '/_matrix/client/v3/joined_rooms')
  for (const id of joined.body.joined_rooms ?? []) {
    const c = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/state/m.room.create/`)
    if (c.body.type === 'm.space') continue
    const m = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/joined_members`)
    if (Object.keys(m.body.joined ?? {}).length !== 1) continue
    const e = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/state/m.room.encryption/`)
    return { id, encrypted: e.status === 200 }
  }
  return null
}

// Open the room in the page. Room rows carry no room id in the markup and the
// client has no route to a room, so find the row by what React rendered it
// from: walk each candidate element's fiber a few levels up and take the
// smallest visible one whose key names this room or whose props hold it (a
// `room` object or a `roomId`). This reads no names or text. The solo room may sit in the
// direct-messages section, so if no row shows, open that section and look
// again.
async function openRoom(page, roomId, firstId) {
  const has = () => page.locator('[data-event-id="' + firstId + '"]').count()
  const find = () => page.evaluate((roomId) => {
    const holds = (props) => {
      if (!props || typeof props !== 'object') return false
      if (props.roomId === roomId) return true
      for (const v of Object.values(props)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && v.roomId === roomId) return true
      }
      return false
    }
    // A row drawn in a map is keyed by its room id (the DM faces: `id:n`).
    const keyed = (k) => typeof k === 'string' && (k === roomId || k.startsWith(roomId + ':'))
    let best = null
    for (const e of document.querySelectorAll('button, [role="button"], a, li, [title], [tabindex]')) {
      const b = e.getBoundingClientRect()
      if (b.width <= 0 || b.height <= 0 || b.bottom < 0 || b.top > innerHeight) continue
      const key = Object.keys(e).find((k) => k.startsWith('__reactFiber$'))
      let f = key ? e[key] : null
      let hit = false
      for (let i = 0; f && i < 6 && !hit; i++, f = f.return) hit = keyed(f.key) || holds(f.memoizedProps)
      if (!hit) continue
      const area = b.width * b.height
      if (!best || area < best.area) best = { x: b.x + b.width / 2, y: b.y + b.height / 2, area }
    }
    return best
  }, roomId)
  let row = await find()
  let section = false
  if (!row) {
    const dm = await page.evaluateHandle(() => {
      const hits = [...document.querySelectorAll('button, [role="button"], a, li, div, span')]
        .filter((e) => /direct messages\s*\d*$/i.test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0)
      hits.sort((a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.width * x.height - y.width * y.height })
      return hits[0] || null
    })
    const el = dm.asElement()
    if (el) { await el.click(); section = true; await page.waitForTimeout(1500); row = await find() }
  }
  if (!row) return { opened: false, row: false, section }
  await page.mouse.click(row.x, row.y)
  for (let i = 0; i < 20; i++) { if (await has()) return { opened: true, row: true, section }; await page.waitForTimeout(500) }
  return { opened: false, row: true, section }
}

let verdict = 2
const browserType = pw[engine]
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } } : { headless: true }
let out
try {
// The asset the local build's page names, so a red run can prove it ran that
// build: the sign-in callback is a cross-origin redirect serveDist does not
// answer, so the signed-in page is the SERVED build until it is reloaded.
const distAsset = dist ? (readFileSync(join(dist, 'index.html'), 'utf8').match(/src="(\/assets\/index-[^"]+\.js)"/) ?? [])[1] ?? null : null
if (dist && !distAsset) { console.log(`RESULT NOT MEASURED: no index asset named in ${dist}/index.html`); process.exit(2) }
out = await probeRun(browserType, base, async (page) => {
  if (dist) await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const release = await page.evaluate(() => fetch('/release.json').then((r) => r.json()).catch(() => null))
  const asset = await page.evaluate(() => document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null)
  console.log('engine:', engine, ' dist:', dist ? 'local' : 'served', ' asset:', asset, ' release:', JSON.stringify(release))
  if (dist && asset !== distAsset) return { measured: false, why: `the page runs ${asset}, not the local build's ${distAsset}` }
  const room = await soloRoom(page)
  if (!room) return { measured: false, why: 'no room whose only member is tcprobe' }
  if (room.encrypted) return { measured: false, why: 'the solo room is encrypted; refusing to send cleartext into it' }
  const pic = await uploadPicture(page)
  if (pic.status !== 200 || !pic.mxc) return { measured: false, why: 'upload answered ' + pic.status }
  const nonce = Math.random().toString(36).slice(2, 10)
  const info = { mimetype: 'image/png', w: 48, h: 48, size: pic.size }
  const events = [
    { msgtype: 'm.image', body: 'tc146 caption ' + nonce, filename: 'tc146.png', url: pic.mxc, info },
    { msgtype: 'm.image', body: 'tc146.png', url: pic.mxc, info },
  ]
  const ids = []
  try {
    await sleep(3000)
    for (const [i, c] of events.entries()) {
      const r = await api(page, 'PUT', `/_matrix/client/v3/rooms/${enc(room.id)}/send/m.room.message/tc146-${Date.now()}-${i}`, c)
      ids.push(r.body.event_id ?? null); await sleep(700)
    }
    if (ids.some((x) => !x)) return { measured: false, why: 'a send was refused' }
    const nav = await openRoom(page, room.id, ids[0])
    if (!nav.opened) return { measured: false, why: 'could not open the room in the page', nav }
    // The picture is a placeholder until its fetch lands (AuthedImage): wait
    // for a real <img> in both rows, up to 20 s, rather than a fixed pause.
    const loaded = await page.waitForFunction((ids) => ids.every((id) => {
      const r = document.querySelector('[data-event-id="' + CSS.escape(id) + '"]')
      return !!(r && r.querySelector('img, video, canvas'))
    }), ids, { timeout: 20000 }).then(() => true, () => false)
    await sleep(800) // the row's settle once the picture has its size
    const rows = await page.evaluate(({ ids, nonce }) => ids.map((id) => {
      const r = document.querySelector('[data-event-id="' + CSS.escape(id) + '"]')
      if (!r) return { row: false }
      const pic = r.querySelector('img, video, canvas')
      const caps = [...r.querySelectorAll('.tc-media-caption')]
      const p = pic ? pic.getBoundingClientRect() : null
      const c = caps[0] ? caps[0].getBoundingClientRect() : null
      return {
        row: true, picture: !!pic, captions: caps.length,
        holder: pic ? null : (r.querySelector('.tc-media-ph') ? 'placeholder' : r.querySelector('[class*="error"]') ? 'error' : 'none'),
        words: caps.some((e) => (e.textContent || '').includes(nonce)),
        visible: !!c && c.width > 0 && c.height > 0,
        under: !!(p && c) && c.top >= p.bottom - 1,
      }
    }), { ids, nonce })
    const [cap, plain] = rows
    const pass = cap.row && cap.picture && cap.captions === 1 && cap.words && cap.visible && cap.under
      && plain.row && plain.picture && plain.captions === 0
    verdict = pass ? 0 : 1
    return { measured: true, loaded, captioned: cap, plain, nav }
  } finally {
    let n = 0
    for (const [i, id] of ids.entries()) {
      if (!id) continue
      const r = await api(page, 'PUT', `/_matrix/client/v3/rooms/${enc(room.id)}/redact/${enc(id)}/tc146-r-${Date.now()}-${i}`, { reason: 'probe cleanup' })
      if (r.status === 200) n++
    }
    console.log('redacted:', n, 'of', ids.filter(Boolean).length)
  }
}, { launch, context: { viewport: { width: 1400, height: 900 } }, onContext: dist ? (ctx) => serveDist(ctx, new URL(base).origin, dist) : null })
} catch (e) {
  // A throw is not a verdict about captions: the run could not measure.
  console.error('caption-live:', String(e && e.message || e).split('\n')[0])
  verdict = 2
}
console.log('result:', JSON.stringify(out))
console.log('RESULT', verdict === 0 ? 'PASS' : verdict === 1 ? 'FAIL' : 'NOT MEASURED')
process.exit(verdict)
