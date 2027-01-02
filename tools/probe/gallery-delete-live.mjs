// Gallery delete on a live homeserver (technetium afa5040): what the server
// still holds after Delete on a gallery, counted by event id, in a plain room
// and in an encrypted one. checks/galleryDeleteRun.check.ts proves the runner
// against a fake client; this proves the page a person is served, sending
// through its own composer and deleting through its own dialog.
//
//   PLAYWRIGHT_CORE=<playwright-core dir> node tools/probe/gallery-delete-live.mjs <origin/> [firefox|chromium] [plain|encrypted|both]
//
// GALLERY_DIST=<dir> (default dist) answers the page's own origin from a local
// build (serveDist.mjs); the sign-in server and the homeserver are the real
// ones. The page's asset is checked against the build's before anything runs.
// GALLERY_DIST=served measures the page the origin itself serves instead,
// nothing routed: the after-deploy proof. GALLERY_COMMIT=<sha> then requires
// the origin's release.json to name that commit before anything runs.
//
// Signed in as tcprobe (memory tc-headless-test-login). Plain: the room whose
// only member is tcprobe. Encrypted: a solo encrypted DM, made for the run if
// there is none, and left and forgotten at the end. A DM because that is where
// encryption lives here, and because only an admin may make any other room.
// The server's room creation rule takes is_direct only from a room shaped like
// a DM: private, no name, no alias, nothing in initial_state that opens it; a
// name alone gets M_FORBIDDEN. Every picture is drawn in
// the page (a numbered coloured square, nothing of anyone's) and sent through
// the composer's file input, so the gallery fields, the stripping and the
// encryption are the client's own. Each case sends N pictures and reads back,
// for every event id the page's own sends were answered with, whether the
// server still holds it:
//
//   all      Delete, confirm: nothing left.
//   keep     Delete, tap two tiles to keep, confirm: exactly those two left.
//   midsend  every send held back a while; Delete once the first few have
//            landed: nothing the server took is left, and the rest was never
//            sent.
//   retry    the server refuses one picture's redaction: the dialog offers Try
//            again and the server holds that one picture; after Try again,
//            nothing left.
//   open     sends held back as in midsend; the dialog opens after the first
//            few and stays open until two more have landed; then Delete:
//            nothing left, those two included.
//
// Whatever a case leaves is redacted by its recorded id on the way out, on
// failure too. Every id and every room made is also written to a ledger file
// the moment it is known (GALLERY_LEDGER, default ~/.cache/tcprobe/
// gallery-delete.jsonl), so a run that dies, or whose cleanup the server
// rate-limits, is finished by the next one before it sends anything:
//
//   ... gallery-delete-live.mjs <origin/> [engine] cleanup
//
// does only that. A homeserver call answered 429 waits the time the server
// asks (capped) and tries again, a few times. Prints counts and booleans only:
// no room names, no message text. Signs out at the end. Exit 0 PASS, 1 FAIL,
// 2 could not measure.
import { createRequire } from 'node:module'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { probeRun } from './tcprobe.mjs'
import { serveDist } from './serveDist.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', which = 'both'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['plain', 'encrypted', 'both', 'cleanup'].includes(which)) {
  console.error('usage: gallery-delete-live.mjs <origin/> [firefox|chromium] [plain|encrypted|both|cleanup]'); process.exit(2)
}
const LEDGER = process.env.GALLERY_LEDGER || join(homedir(), '.cache', 'tcprobe', 'gallery-delete.jsonl')
const dist = process.env.GALLERY_DIST || 'dist'
const served = dist === 'served'
const wantCommit = process.env.GALLERY_COMMIT || null
// GALLERY_CASES=open,all (default every case) runs only those, in that order.
const CASES_ALL = ['all', 'keep', 'midsend', 'retry', 'open']
const CASES = (process.env.GALLERY_CASES || CASES_ALL.join(',')).split(',').filter((c) => CASES_ALL.includes(c))
const N = 13 // one more than a page of tiles, so the pager is on screen
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const enc = encodeURIComponent

// The ledger: one JSON object per line, {room, id} for a picture the page
// sent, {made} for a room this probe made. Read whole, rewritten whole.
function ledgerAdd(entry) {
  mkdirSync(dirname(LEDGER), { recursive: true })
  appendFileSync(LEDGER, JSON.stringify(entry) + '\n', { mode: 0o600 })
}
function ledgerRead() {
  if (!existsSync(LEDGER)) return []
  return readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}
function ledgerWrite(entries) {
  mkdirSync(dirname(LEDGER), { recursive: true })
  writeFileSync(LEDGER, entries.map((e) => JSON.stringify(e) + '\n').join(''), { mode: 0o600 })
}

// One homeserver call from inside the page, with the session the page holds:
// the token never leaves the page. A 429 waits what the server asks, at most
// 30 s, and tries again; after 6 tries the 429 is the answer.
async function api(page, method, path, body) {
  for (let i = 0; ; i++) {
    const r = await apiOnce(page, method, path, body)
    if (r.status !== 429 || i >= 5) return r
    const ask = Number(r.body?.retry_after_ms)
    await sleep(Math.min(30000, Number.isFinite(ask) && ask > 0 ? ask + 250 : 2000 * 2 ** i))
  }
}
function apiOnce(page, method, path, body) {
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

async function soloRooms(page) {
  const joined = await api(page, 'GET', '/_matrix/client/v3/joined_rooms')
  const out = []
  for (const id of joined.body.joined_rooms ?? []) {
    const c = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/state/m.room.create/`)
    if (c.body.type === 'm.space') continue
    const m = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/joined_members`)
    if (Object.keys(m.body.joined ?? {}).length !== 1) continue
    const e = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(id)}/state/m.room.encryption/`)
    out.push({ id, encrypted: e.status === 200 })
  }
  return out
}

// Open a room in the page by the row React drew from it (see caption-live.mjs:
// room rows carry no room id in the markup). Ready once a composer shows.
async function openRoom(page, roomId) {
  const ready = () => page.locator('textarea').evaluateAll((ts) => ts.some((t) => t.getBoundingClientRect().width > 0))
  const find = () => page.evaluate((roomId) => {
    const holds = (props) => {
      if (!props || typeof props !== 'object') return false
      if (props.roomId === roomId) return true
      for (const v of Object.values(props)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && v.roomId === roomId) return true
      }
      return false
    }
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
  let row = null
  for (let i = 0; i < 20 && !row; i++) { row = await find(); if (!row) await page.waitForTimeout(500) }
  if (!row) {
    const dm = await page.evaluateHandle(() => {
      const hits = [...document.querySelectorAll('button, [role="button"], a, li, div, span')]
        .filter((e) => /direct messages\s*\d*$/i.test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0)
      hits.sort((a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.width * x.height - y.width * y.height })
      return hits[0] || null
    })
    const el = dm.asElement()
    if (el) { await el.click(); await page.waitForTimeout(1500); row = await find() }
  }
  if (!row) return false
  await page.mouse.click(row.x, row.y)
  for (let i = 0; i < 20; i++) { if (await ready()) return true; await page.waitForTimeout(500) }
  return false
}

// N made-up pictures, drawn in the page: a coloured square with its number.
function drawPictures(page, n, tag) {
  return page.evaluate(async ({ n, tag }) => {
    const out = []
    for (let i = 0; i < n; i++) {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64
      const g = c.getContext('2d')
      g.fillStyle = `hsl(${(i * 360) / n}, 60%, 45%)`; g.fillRect(0, 0, 64, 64)
      g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.fillText(String(i + 1), 32, 33)
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'))
      const b = new Uint8Array(await blob.arrayBuffer())
      let s = ''; for (const x of b) s += String.fromCharCode(x)
      out.push({ name: `${tag}-${String(i + 1).padStart(2, '0')}.png`, b64: btoa(s) })
    }
    return out
  }, { n, tag })
}

// The composer's own picture input: the one beside a visible textarea.
async function composerFileInput(page) {
  const inputs = page.locator('input[type="file"][accept="image/*"][multiple]')
  const n = await inputs.count()
  for (let i = 0; i < n; i++) {
    const near = await inputs.nth(i).evaluate((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const t = p.querySelector('textarea')
        if (t) return t.getBoundingClientRect().width > 0
      }
      return false
    })
    if (near) return inputs.nth(i)
  }
  return null
}

async function serverLeft(page, roomId, ids) {
  const left = []
  for (const id of ids) {
    const r = await api(page, 'GET', `/_matrix/client/v3/rooms/${enc(roomId)}/event/${enc(id)}`)
    if (r.status === 404) continue
    const redacted = !!r.body?.unsigned?.redacted_because || Object.keys(r.body?.content ?? {}).length === 0
    if (!redacted) left.push(id)
  }
  return left
}

// Redact what the ledger holds that the server still has, leave and forget the
// rooms it made; keep in the ledger only what could not be finished.
async function cleanLedger(page, rooms = []) {
  const entries = ledgerRead()
  const keep = []
  let n = 0, of = 0
  const byRoom = new Map()
  for (const e of entries) if (e.id) { if (!byRoom.has(e.room)) byRoom.set(e.room, []); byRoom.get(e.room).push(e.id) }
  for (const [room, ids] of byRoom) {
    const left = await serverLeft(page, room, [...new Set(ids)]).catch(() => null)
    if (!left) { for (const id of new Set(ids)) keep.push({ room, id }); continue }
    of += left.length
    for (const [i, id] of left.entries()) {
      const r = await api(page, 'PUT', `/_matrix/client/v3/rooms/${enc(room)}/redact/${enc(id)}/gdl-r-${Date.now()}-${i}`, { reason: 'probe cleanup' })
      if (r.status === 200) n++
      else keep.push({ room, id })
    }
  }
  let roomsLeft = 0, roomsOf = 0
  for (const e of entries) {
    if (!e.made || rooms.includes(e.made)) { if (e.made) keep.push(e); continue }
    roomsOf++
    const l = await api(page, 'POST', `/_matrix/client/v3/rooms/${enc(e.made)}/leave`, {})
    const f = await api(page, 'POST', `/_matrix/client/v3/rooms/${enc(e.made)}/forget`, {})
    console.log('made room left:', l.status, ' forgotten:', f.status)
    if (l.status === 200 && f.status === 200) roomsLeft++
    else keep.push(e)
  }
  ledgerWrite(keep)
  console.log('ledger cleanup: redacted', n, 'of', of, 'still held; rooms left', roomsLeft, 'of', roomsOf, '; ledger now', keep.length)
  return { redacted: n, of, roomsLeft, roomsOf, unfinished: keep.length }
}

// Cleanup the server would not finish is not a gallery delete failing: the
// run is not measured until the ledger is empty.
const ledgerResult = (c) => ({ room: 'ledger', kase: 'cleanup', measured: c.unfinished === 0, pass: c.unfinished === 0, ...c, ...(c.unfinished ? { why: 'cleanup unfinished; run cleanup' } : {}) })

async function main(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 })
  if (which === 'cleanup') {
    await page.waitForTimeout(4000)
    const c = await cleanLedger(page)
    return { measured: true, results: [ledgerResult(c)] }
  }
  const asset = await page.evaluate(() => document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null)
  if (served) {
    const rel = await page.evaluate(async () => { try { return await (await fetch('/release.json', { cache: 'no-store' })).json() } catch { return null } })
    console.log('engine:', engine, ' asset:', asset, ' served commit:', rel?.commit ?? null, ' version:', rel?.version ?? null)
    if (!asset || !rel?.commit) return { measured: false, why: 'the origin did not say what it serves' }
    if (wantCommit && rel.commit !== wantCommit) return { measured: false, why: `the origin serves ${rel.commit}, not ${wantCommit}` }
  } else {
    const distAsset = (readFileSync(join(dist, 'index.html'), 'utf8').match(/src="(\/assets\/index-[^"]+\.js)"/) ?? [])[1] ?? null
    console.log('engine:', engine, ' asset:', asset, ' local build asset:', distAsset)
    if (!distAsset || asset !== distAsset) return { measured: false, why: 'the page does not run the local build' }
  }
  await page.waitForTimeout(4000)

  // A previous run's leftovers first, so nothing of it is counted as this run's.
  const before = await cleanLedger(page)
  if (before.unfinished) return { measured: false, why: 'a previous run left ' + before.unfinished + ' ledger entries the server would not finish; run cleanup' }

  const solos = await soloRooms(page)
  const rooms = []
  if (which !== 'encrypted') {
    const p = solos.find((r) => !r.encrypted)
    if (!p) return { measured: false, why: 'no plain room whose only member is tcprobe' }
    rooms.push({ kind: 'plain', id: p.id, made: false })
  }
  if (which !== 'plain') {
    const e = solos.find((r) => r.encrypted)
    if (e) rooms.push({ kind: 'encrypted', id: e.id, made: false })
    else {
      const r = await api(page, 'POST', '/_matrix/client/v3/createRoom', {
        preset: 'trusted_private_chat', is_direct: true, visibility: 'private',
        initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
      })
      if (r.status !== 200 || !r.body.room_id) return { measured: false, why: 'could not make an encrypted room: ' + r.status + ' ' + String(r.body?.errcode ?? '') + ' ' + String(r.body?.error ?? '').slice(0, 160) }
      rooms.push({ kind: 'encrypted', id: r.body.room_id, made: true })
      ledgerAdd({ made: r.body.room_id })
      await page.waitForTimeout(4000)
    }
  }

  // Every id the page's own sends were answered with, per room.
  const sent = new Map()
  page.on('response', async (res) => {
    const req = res.request()
    if (req.method() !== 'PUT') return
    const m = /\/rooms\/([^/]+)\/send\//.exec(new URL(req.url()).pathname)
    if (!m) return
    const room = decodeURIComponent(m[1])
    const j = await res.json().catch(() => null)
    if (!j?.event_id) return
    if (!sent.has(room)) sent.set(room, [])
    sent.get(room).push(j.event_id)
  })

  const results = []
  const all = [] // [{room, id}] for cleanup
  try {
    for (const room of rooms) {
      const opened = await openRoom(page, room.id)
      if (!opened) { results.push({ room: room.kind, measured: false, why: 'could not open the room' }); continue }
      for (const kase of CASES) {
        const r = await runCase(page, room, kase, sent, all)
        console.log(JSON.stringify({ room: room.kind, ...r }))
        results.push({ room: room.kind, ...r })
        await page.waitForTimeout(1500)
      }
    }
  } finally {
    // Every id is in the ledger already (record() writes it); finish it now.
    const c = await cleanLedger(page)
    results.push(ledgerResult(c))
  }
  return { measured: true, results }
}

async function sendGallery(page, room, tag) {
  const input = await composerFileInput(page)
  if (!input) return { ok: false, why: 'no composer picture input' }
  const pics = await drawPictures(page, N, tag)
  await input.setInputFiles(pics.map((p) => ({ name: p.name, mimeType: 'image/png', buffer: Buffer.from(p.b64, 'base64') })))
  await page.waitForTimeout(2500) // the pictures are cleared and previewed first
  const ta = page.locator('textarea').filter({ visible: true }).first()
  await ta.focus()
  await page.keyboard.press('Enter')
  return { ok: true }
}

async function waitFor(fn, ms, step = 300) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(step)
  }
}

// The Delete on the gallery's row: hover the row that carries one of its ids.
async function openDelete(page, ids) {
  const sel = ids.map((id) => `[data-event-id="${id}"]`).join(', ')
  const row = await waitFor(async () => ((await page.locator(sel).count()) ? page.locator(sel).first() : null), 30000)
  if (!row) return { ok: false, why: 'the gallery row never showed' }
  await row.scrollIntoViewIfNeeded()
  await row.hover()
  await page.waitForTimeout(300)
  let del = row.locator('button[aria-label="Delete"]')
  if (!(await del.count())) del = page.locator('button[aria-label="Delete"]').filter({ visible: true })
  if (!(await del.count())) return { ok: false, why: 'no Delete on the row' }
  await del.first().click()
  const dialog = page.locator('[data-delete-dialog]')
  const tiles = await waitFor(async () => (await dialog.locator('[data-delete-tiles] button[aria-pressed]').count()) || null, 30000)
  if (!tiles) return { ok: false, why: 'the dialog showed no tiles' }
  const pager = await dialog.locator('button', { hasText: /^Next$/ }).count()
  return { ok: true, dialog, tiles, pager: pager > 0 }
}

async function confirm(dialog) {
  const b = dialog.getByRole('button', { name: /^Delete\b/ })
  await b.first().click()
}

// 'closed' once the dialog is gone, 'retry' when it offers Try again.
function settled(page) {
  return waitFor(async () => {
    const d = page.locator('[data-delete-dialog]')
    if (!(await d.count())) return 'closed'
    if (await d.getByRole('button', { name: 'Try again' }).count()) return 'retry'
    return null
  }, 90000, 400)
}

async function runCase(page, room, kase, sent, all) {
  const before = (sent.get(room.id) ?? []).length
  const mine = () => (sent.get(room.id) ?? []).slice(before)
  const record = () => {
    for (const id of mine()) if (!all.some((x) => x.id === id)) { all.push({ room: room.id, id }); ledgerAdd({ room: room.id, id }) }
  }
  const tag = `gdl-${kase}`
  let hold = null
  try {
    if (kase === 'midsend' || kase === 'open') {
      hold = async (route) => {
        if (route.request().method() === 'PUT') await sleep(2500)
        await route.continue()
      }
      await page.route(`**/rooms/${enc(room.id)}/send/**`, hold)
    }
    const s = await sendGallery(page, room, tag)
    if (!s.ok) return { kase, measured: false, why: s.why }

    if (kase === 'open') {
      // Open the dialog while the gallery still sends, hold it open until two
      // more pictures have landed, then Delete: those two must go as well.
      const got = await waitFor(() => mine().length >= 3 || null, 90000)
      record()
      if (!got) return { kase, measured: false, why: 'the first pictures never landed' }
      const d = await openDelete(page, mine())
      if (!d.ok) return { kase, measured: false, why: d.why }
      const atOpen = mine().length
      const more = await waitFor(() => mine().length >= atOpen + 2 || null, 60000)
      record()
      if (!more) return { kase, measured: false, why: 'no two more landed while the dialog was open' }
      const landedWhileOpen = mine().length - atOpen
      await confirm(d.dialog)
      const end = await settled(page)
      let last = mine().length
      for (let quiet = 0; quiet < 8;) { await sleep(1000); record(); if (mine().length === last) quiet++; else { last = mine().length; quiet = 0 } }
      await sleep(3000)
      record()
      const ids = mine()
      const left = await serverLeft(page, room.id, ids)
      const pass = end === 'closed' && left.length === 0 && landedWhileOpen >= 2
      return { kase, measured: true, pass, sent: ids.length, of: N, atOpen, landedWhileOpen, left: left.length, end }
    }

    if (kase === 'midsend') {
      const got = await waitFor(() => mine().length >= 3 || null, 90000)
      record()
      if (!got) return { kase, measured: false, why: 'the first pictures never landed' }
      const d = await openDelete(page, mine())
      if (!d.ok) return { kase, measured: false, why: d.why }
      const sentAtDelete = mine().length
      await confirm(d.dialog)
      const end = await settled(page)
      // Let whatever was in flight land; the delete's watch must take it too.
      let last = mine().length
      for (let quiet = 0; quiet < 8;) { await sleep(1000); record(); if (mine().length === last) quiet++; else { last = mine().length; quiet = 0 } }
      await sleep(3000)
      record()
      const ids = mine()
      const left = await serverLeft(page, room.id, ids)
      const pass = end === 'closed' && left.length === 0 && ids.length < N
      return { kase, measured: true, pass, sent: ids.length, of: N, sentAtDelete, left: left.length, end }
    }

    const got = await waitFor(() => mine().length >= N || null, 180000)
    record()
    if (!got) return { kase, measured: false, why: `only ${mine().length} of ${N} sent` }
    const ids = mine().slice(0, N)
    await page.waitForTimeout(2000)

    if (kase === 'retry') {
      const victim = ids[4]
      const refuse = (route) => route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ errcode: 'M_FORBIDDEN', error: 'probe refusal' }) })
      const pattern = `**/rooms/${enc(room.id)}/redact/${enc(victim)}/**`
      await page.route(pattern, refuse)
      const d = await openDelete(page, ids)
      if (!d.ok) { await page.unroute(pattern, refuse); return { kase, measured: false, why: d.why } }
      // What the server (or the refusal) answered each redaction, as counts by
      // status and errcode, so a failure that is not the forced one names itself.
      const statuses = {}
      const tally = (k) => { statuses[k] = (statuses[k] ?? 0) + 1 }
      const onResponse = (r) => { if (r.url().includes('/redact/')) tally(String(r.status())) }
      const onConsole = (m) => {
        const t = m.text()
        if (!t.startsWith('Redaction failed')) return
        tally('failed:' + ((t.match(/M_[A-Z_]+/) ?? [])[0] ?? (t.match(/\b[A-Z][a-zA-Z]*Error\b/) ?? ['other'])[0]))
      }
      page.on('response', onResponse)
      page.on('console', onConsole)
      await confirm(d.dialog)
      const first = await settled(page)
      page.off('response', onResponse)
      page.off('console', onConsole)
      const leftFailed = await serverLeft(page, room.id, ids)
      await page.unroute(pattern, refuse)
      if (first !== 'retry') return { kase, measured: true, pass: false, firstEnd: first, leftAfterFailure: leftFailed.length, statuses }
      await page.locator('[data-delete-dialog]').getByRole('button', { name: 'Try again' }).click()
      const second = await settled(page)
      const left = await serverLeft(page, room.id, ids)
      const pass = leftFailed.length === 1 && leftFailed[0] === victim && second === 'closed' && left.length === 0
      return { kase, measured: true, pass, firstEnd: first, leftAfterFailure: leftFailed.length, theRefusedOne: leftFailed.includes(victim), statuses, secondEnd: second, left: left.length }
    }

    const d = await openDelete(page, ids)
    if (!d.ok) return { kase, measured: false, why: d.why }
    let kept = []
    if (kase === 'keep') {
      const tiles = d.dialog.locator('[data-delete-tiles] button[aria-pressed]')
      for (const i of [2, 5]) { await tiles.nth(i).click(); await page.waitForTimeout(150) }
      kept = [ids[2], ids[5]]
    }
    await confirm(d.dialog)
    const end = await settled(page)
    const left = await serverLeft(page, room.id, ids)
    const pass = end === 'closed' && (kase === 'all'
      ? left.length === 0
      : left.length === 2 && kept.every((k) => left.includes(k)))
    return { kase, measured: true, pass, sent: ids.length, tilesOnFirstPage: d.tiles, pager: d.pager, left: left.length, keptAreTheTwo: kase === 'keep' ? kept.every((k) => left.includes(k)) : undefined, end }
  } finally {
    if (hold) await page.unroute(`**/rooms/${enc(room.id)}/send/**`, hold).catch(() => {})
    record()
  }
}

let verdict = 2
let out
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } } : { headless: true }
try {
  out = await probeRun(pw[engine], base, main, {
    launch, context: { viewport: { width: 1400, height: 900 } },
    onContext: served ? undefined : (ctx) => serveDist(ctx, new URL(base).origin, dist),
  })
  if (out?.measured) {
    const rs = out.results
    verdict = rs.some((r) => !r.measured) ? 2 : rs.every((r) => r.pass) ? 0 : 1
  }
} catch (e) {
  console.error('gallery-delete-live:', String(e && e.message || e).split('\n')[0])
  verdict = 2
}
console.log('result:', JSON.stringify(out))
console.log('RESULT', verdict === 0 ? 'PASS' : verdict === 1 ? 'FAIL' : 'NOT MEASURED')
process.exit(verdict)
