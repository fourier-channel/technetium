// Technetium Zero, GO / NO-GO in a real browser profile on disk, as tcprobe,
// against the preview (canon TC_ZERO.md section 4).
// Usage: TC_PROBE_ROOM='<room id tcprobe and parity share>' node tools/probe/zero-go.mjs firefox|chromium
//   ZERO_STAY_S=360 stays long enough in Zero for a token refresh.
// Needs playwright-core (resolved from PLAYWRIGHT_FROM, a package.json path).
//  GO     the profile's files, hashed before Zero and again inside Zero after
//         browsing, opening media and receiving a message, are identical in
//         every place Technetium can write (storage, cookies, disk cache,
//         blob spill), apart from the browser's ACCESS-TIME BOOKKEEPING,
//         accepted as a limit of the browser (Developer, 2026-12-09, #957)
//         and listed apart: a CHANGED (never new, never gone) Chromium cache
//         index, Firefox cache index, Firefox origin quota record
//         (.metadata-v2), or Firefox cache entry whose DATA is byte-identical
//         (only the metadata after it moved). Anything else is RED.
//         Browser-own files are listed apart.
//  NO-GO  a write through a reference kept from before Zero is REFUSED; a
//         write that bypasses the tripwire too (the native setter) DOES show
//         in the inventory (proves the inventory can see a write).
//  EXITS  Discard: storage after the reload equals pre-Zero except the session
//         record, and a key set in Zero is gone. Keep: it is there.
//  CPU    Firefox: CPU of the browser's processes over 30 s idle, Zero off vs on.
// Prints no message text and no tokens. Records parity's event id; redacts it.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'

const ENGINE = process.argv[2] || 'firefox'
const BASE = 'https://build.tc.41chan.net/'
const ROOM = process.env.TC_PROBE_ROOM
if (!ROOM) { console.error('zero-go: set TC_PROBE_ROOM to a room tcprobe and parity are both in.'); process.exit(2) }
const HERE = new URL('.', import.meta.url).pathname
const pw = createRequire(process.env.PLAYWRIGHT_FROM || new URL('../../package.json', import.meta.url).pathname)('playwright-core')
const tcp = await import('./tcprobe.mjs')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const out = { engine: ENGINE }
const pmsg = (...a) => execFileSync(HERE + 'zero-pmsg.sh', a, { encoding: 'utf8' }).trim()

// Where Technetium can write, per engine (relative to the profile).
const TC = ENGINE === 'firefox'
  ? [/^storage\//, /^cookies\.sqlite/, /^webappsstore\.sqlite/, /^cache2\//, /^storage\.sqlite/]
  : [/IndexedDB\//, /Local Storage\//, /Session Storage\//, /\/Cache\//, /Cookies/, /Service Worker\//, /File System\//, /blob_storage\//, /Shared Dictionary\//]

// A Firefox cache2 entry is its data, then metadata; the last 4 bytes are the
// metadata's offset (big-endian). The data's hash tells a read (metadata only:
// fetch count, last-fetched time, frecency) from a write.
const entryData = new Map()
const entryAlt = new Map()
// Firefox keeps a script's compiled bytecode as the entry's ALT-DATA, named by a
// metadata element "alt-data" whose value starts "1;<offset>,<type>". Only the
// type is read back (e.g. javascript/moz-script-bytecode-...): no content.
function altDataType(buf) {
  const tail = buf.subarray(Math.max(0, buf.length - 65536))
  const i = tail.indexOf('alt-data\0')
  if (i < 0) return null
  const v = tail.subarray(i + 9, tail.indexOf(0, i + 9)).toString('latin1')
  const m = /^\d+;\d+,(.+)$/.exec(v)
  return m ? m[1] : 'unreadable'
}
function cacheDataHash(buf) {
  if (buf.length < 4) return null
  const off = buf.readUInt32BE(buf.length - 4)
  return off <= buf.length - 4 ? createHash('sha256').update(buf.subarray(0, off)).digest('hex') : null
}
// Access-time bookkeeping: what a browser rewrites to note that it READ.
const ACCESS_TIME = ENGINE === 'firefox'
  ? [/^cache2\/index$/, /^storage\/default\/[^/]+\/\.metadata-v2$/]
  : [/\/Cache\/Cache_Data\/index$/, /\/Cache\/Cache_Data\/index-dir\/the-real-index$/]
// The Firefox cache index may first be written inside Zero: new is accepted too.
const ACCESS_TIME_NEW = ENGINE === 'firefox' ? [/^cache2\/index$/] : []
function accessTimeOnly(c, a, b) {
  const n = /^new (.+)$/.exec(c)
  if (n) return ACCESS_TIME_NEW.some((r) => r.test(n[1]))
  const m = /^changed (.+)$/.exec(c)
  if (!m) return false
  const rel = m[1]
  if (ACCESS_TIME.some((r) => r.test(rel))) return true
  if (ENGINE === 'firefox' && /^cache2\/entries\//.test(rel)) {
    const x = entryData.get(a + rel), y = entryData.get(b + rel)
    return !!x && x === y
  }
  return false
}

let invN = 0
function inventory(dir) {
  const m = new Map()
  m.tag = 'inv' + (invN++) + ':'
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile()) {
        const rel = relative(dir, p)
        try {
          const buf = readFileSync(p)
          m.set(rel, createHash('sha256').update(buf).digest('hex'))
          if (/^cache2\/entries\//.test(rel)) { entryData.set(m.tag + rel, cacheDataHash(buf)); entryAlt.set(m.tag + rel, altDataType(buf)) }
        } catch { m.set(rel, 'unreadable') }
      }
    }
  }
  walk(dir)
  return m
}
function logical(dir, rel) {
  const f = join(dir, rel.replace(/-wal$/, ''))
  try { return JSON.parse(execFileSync('python3', ['-I', HERE + 'zero-sqlhash.py', f], { encoding: 'utf8' })) } catch (e) { return { error: String(e).slice(0, 80) } }
}
function logicalOf(dir, changes) {
  const o = {}
  for (const c of changes) { const rel = c.replace(/^\w+ /, ''); if (/\.sqlite(-wal)?$/.test(rel)) o[rel.replace(/-wal$/, '')] = logical(dir, rel) }
  return o
}
// A Firefox cache2 entry ends with its key; the URL, query cut off.
function cacheKey(dir, rel) {
  try {
    const b = readFileSync(join(dir, rel)).toString('latin1')
    const m = b.match(/:(https?:\/\/[\x21-\x7e]+)/)
    return m ? m[1].split('?')[0].slice(0, 120) : '(no key)'
  } catch { return '(unreadable)' }
}
function cookieChange(a, b) {
  const o = []
  for (const [k, cols] of Object.entries(b?.cookieCols ?? {})) {
    const was = a?.cookieCols?.[k]
    if (!was) { o.push('new ' + k); continue }
    const ch = Object.keys(cols).filter((c) => cols[c] !== was[c])
    if (ch.length) o.push(k + ': ' + ch.join(','))
  }
  for (const k of Object.keys(a?.cookieCols ?? {})) if (!b?.cookieCols?.[k]) o.push('gone ' + k)
  return o
}
// Firefox's quota store: which table, row and column moved (hashes only).
function tableChange(a, b) {
  const ch = []
  for (const [t, rows] of Object.entries(b?.tables ?? {})) {
    for (const [k, cols] of Object.entries(rows)) {
      const was = a?.tables?.[t]?.[k]
      if (!was) { ch.push(`${t} new row`); continue }
      const moved = Object.keys(cols).filter((c) => was[c] !== cols[c])
      if (moved.length) ch.push(`${t}: ${moved.join(',')}`)
    }
  }
  return ch
}
function diff(a, b) {
  const ch = []
  for (const [k, v] of b) if (a.get(k) !== v) ch.push((a.has(k) ? 'changed ' : 'new ') + k)
  for (const k of a.keys()) if (!b.has(k)) ch.push('gone ' + k)
  const inTc = ch.filter((c) => TC.some((r) => r.test(c.replace(/^\w+ /, ''))))
  const accessTime = inTc.filter((c) => accessTimeOnly(c, a.tag, b.tag))
  const tc = inTc.filter((c) => !accessTime.includes(c))
  return { tc, accessTime, other: ch.filter((c) => !inTc.includes(c)) }
}
function cpuTicks(dir) {
  const procs = []
  for (const pid of readdirSync('/proc').filter((p) => /^\d+$/.test(p))) {
    try {
      const f = readFileSync(`/proc/${pid}/stat`, 'latin1').split(') ')[1].split(' ')
      procs.push({ pid, ppid: f[1], ticks: Number(f[11]) + Number(f[12]), root: readFileSync(`/proc/${pid}/cmdline`, 'latin1').includes(dir) })
    } catch { /* gone */ }
  }
  const tree = new Set(procs.filter((p) => p.root).map((p) => p.pid))
  for (let grew = true; grew;) { grew = false; for (const p of procs) if (!tree.has(p.pid) && tree.has(p.ppid)) { tree.add(p.pid); grew = true } }
  return { ticks: procs.filter((p) => tree.has(p.pid)).reduce((t, p) => t + p.ticks, 0), n: tree.size }
}
async function cpuOver(dir, ms) { const a = cpuTicks(dir); await sleep(ms); const b = cpuTicks(dir); return { ticks: b.ticks - a.ticks, procs: b.n, seconds: ms / 1000 } }
const dumpStorage = (page) => page.evaluate(async () => {
  const ls = {}
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = createHashless(localStorage.getItem(k)) }
  function createHashless(v) { let h = 0; for (let i = 0; i < v.length; i++) h = (h * 31 + v.charCodeAt(i)) | 0; return v.length + ':' + h }
  const dbs = (await indexedDB.databases()).map((d) => d.name).sort()
  return { ls, dbs }
})
const screen = (page) => page.evaluate(() => ({
  roomButtons: document.querySelectorAll('button[title^="under construction"]').length,
  zeroButtons: document.querySelectorAll('button.tc-zero').length,
  shape: Array.from(document.querySelectorAll('#root > *, #root > * > *')).map((e) => String(e.className).split(' ')[0]).filter(Boolean).slice(0, 12),
}))
const ONLY_ENTER = process.env.ZERO_ONLY_ENTER === '1'
const STAY_MS = Number(process.env.ZERO_STAY_S || 10) * 1000
const zeroPhase = (page) => page.evaluate(() => document.documentElement.dataset.tcZero ?? 'off')
const zeroBtn = (page) => page.locator('button.tc-zero')
async function waitReady(page) {
  await page.waitForSelector('button.tc-zero', { timeout: 90000 })
  await sleep(8000)
}

const dir = mkdtempSync(join(tmpdir(), 'tczero-'))
const ctx = await pw[ENGINE].launchPersistentContext(dir, { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
await ctx.addInitScript(() => {
  window.__realLS = window.localStorage
  window.__nativeSet = Storage.prototype.setItem
  window.__nativeRemove = Storage.prototype.removeItem
})
const page = ctx.pages()[0] ?? await ctx.newPage()
const consoleZero = []
const pageErrors = []
let zeroStarted = false
page.on('pageerror', (e) => { if (zeroStarted && pageErrors.length < 6) pageErrors.push('pageerror: ' + String(e.stack || e).slice(0, 700)) })
page.on('console', (m) => { if (zeroStarted && m.type() === 'error' && !/\[zero\]/.test(m.text()) && pageErrors.length < 6) pageErrors.push('console: ' + m.text().slice(0, 700)) })
page.on('console', (m) => { if (/\[zero\]/.test(m.text())) consoleZero.push(m.type() + ': ' + m.text().slice(0, 1500)) })
let eventId = null
try {
  await tcp.signIn(page, BASE)
  // Zero is held (client/zeroOptIn.ts): this browser opts in, on disk, before
  // the pre-Zero inventory is taken.
  await page.evaluate(() => localStorage.setItem('net.41chan.zero_opt_in', '1'))
  await page.reload()
  await waitReady(page)
  // Open the room once in disk mode, so the pre-Zero state already knows it.
  await page.locator('button[title^="under construction"]').first().click().catch(() => {})
  await sleep(6000)
  out.screenBefore = await screen(page)
  const pre = await dumpStorage(page)
  await sleep(5000)
  const A = inventory(dir)
  out.step = 'idle-off'; await sleep(20000); if (ENGINE === 'firefox') out.cpuIdleOff = await cpuOver(dir, 30000)

  // ENTER
  zeroStarted = true
  await zeroBtn(page).click()
  const turnOn = page.getByRole('button', { name: 'Turn Zero on' })
  if (await turnOn.count()) { out.explainerShown = true; await turnOn.click() }
  await page.waitForFunction(() => document.documentElement.dataset.tcZero === 'on', null, { timeout: 120000 })
  out.pressed = await zeroBtn(page).getAttribute('aria-pressed')
  await waitReady(page)
  await sleep(5000)
  out.screenInZero = await screen(page)
  if (ONLY_ENTER) throw new Error('stopping after enter (ZERO_ONLY_ENTER)')
  const A1 = inventory(dir)
  const COOKIES = ENGINE === 'firefox' ? 'cookies.sqlite' : 'Default/Cookies'
  const cookiesA1 = logical(dir, COOKIES)
  const quotaA1 = ENGINE === 'firefox' ? logical(dir, 'storage.sqlite') : null
  const d0 = diff(A, A1)
  out.enteringWrites = d0.tc.slice(0, 10)
  out.enteringLogical = logicalOf(dir, d0.tc)
  out.step = 'idle-on'; await sleep(20000); if (ENGINE === 'firefox') out.cpuIdleOn = await cpuOver(dir, 30000)

  // BROWSE in Zero: the room, a message arriving, media on screen.
  await page.locator('button[title^="under construction"]').first().click().catch(() => {})
  await sleep(5000)
  eventId = pmsg('send', ROOM, 'Zero mode check from the Technetium desk. Please ignore; this will be removed.')
  out.sent = eventId ? 'sent' : 'not sent'
  await sleep(STAY_MS)
  out.screenAfterBrowse = await screen(page)
  out.roomOpen = await page.locator('.tc-dock, .tc-timeline, [class*="timeline"]').count()
  out.clipsNotAvailable = await page.locator('.tc-clip--zero').count()
  out.clipPlayers = await page.locator('audio, video').count()
  out.imgs = await page.locator('img').count()
  await page.evaluate(() => localStorage.setItem('net.41chan.zero_probe', 'discard-me'))
  await sleep(8000)
  out.step = 'inventory-B'
  const B = inventory(dir)
  const d1 = diff(A1, B)
  out.goLogical = logicalOf(dir, d1.tc)
  out.goCookieChanges = cookieChange(cookiesA1, logical(dir, COOKIES))
  out.goCacheKeys = d1.tc.filter((c) => /^new cache2\/entries\//.test(c)).map((c) => cacheKey(dir, c.replace(/^new /, '')))
  // A changed entry: which URL, and did its DATA move or only its metadata?
  out.goCacheChanged = [...d1.tc, ...d1.accessTime].filter((c) => /^changed cache2\/entries\//.test(c)).map((c) => {
    const rel = c.replace(/^changed /, '')
    const x = entryData.get(A1.tag + rel), y = entryData.get(B.tag + rel)
    return { rel, key: cacheKey(dir, rel), data: x == null || y == null ? 'unparsed' : x === y ? 'same' : 'CHANGED',
      altBefore: entryAlt.get(A1.tag + rel) ?? null, altAfter: entryAlt.get(B.tag + rel) ?? null }
  })
  if (quotaA1) out.goQuotaChanges = tableChange(quotaA1, logical(dir, 'storage.sqlite'))
  // Stated limits and bookkeeping, as ruled (#957, #997); everything else stays RED.
  const limits = [], move = (pred, to, why) => { for (const c of d1.tc.filter(pred)) { d1.tc.splice(d1.tc.indexOf(c), 1); to.push(c + ' -- ' + why) } }
  const COOKIE_FILE = (c) => /(cookies\.sqlite(-wal)?|Default\/Cookies(-journal)?)$/.test(c)
  const accessCols = /^(lastAccessed|last_access_utc)$/
  const cookieRows = out.goCookieChanges.map((s) => {
    const m = /^(.+?): (.+)$/.exec(s)
    return m ? { who: m[1], cols: m[2].split(','), s } : { who: s, cols: null, s }
  })
  const accessOnly = (r) => r.cols && r.cols.every((c) => accessCols.test(c))
  const clearance = (r) => / cf_clearance$/.test(r.who) && !/^gone /.test(r.who)
  if (cookieRows.every((r) => accessOnly(r) || clearance(r))) {
    if (cookieRows.some((r) => !accessOnly(r))) move(COOKIE_FILE, limits, "Cloudflare's clearance cookie renewed (stated limit, #997): " + cookieRows.filter((r) => !accessOnly(r)).map((r) => r.s).join('; '))
    else move(COOKIE_FILE, d1.accessTime, 'cookies read, not written: ' + (cookieRows.map((r) => r.s).join('; ') || 'no row moved'))
  }
  const quotaCols = /^(usage|client_usages|metadata_flags|last_access_time|accessed)$/
  if ((out.goQuotaChanges ?? []).every((s) => /^origin: /.test(s) && s.slice(8).split(',').every((c) => quotaCols.test(c))))
    move((c) => c === 'changed storage.sqlite', d1.accessTime, 'quota usage figures (bookkeeping, #997): ' + (out.goQuotaChanges ?? []).join('; '))
  for (const e of out.goCacheChanged) {
    const ours = e.key.startsWith(BASE) && /\.js$/.test(e.key)
    if (ours && /bytecode/.test(e.altAfter ?? '') && e.data !== 'same')
      move((c) => c === 'changed ' + e.rel, limits, `compiled bytecode of our own public script ${e.key} (alt-data ${e.altAfter}; stated limit, #997)`)
  }
  out.goStatedLimits = limits
  out.goAccessTimeLimit = d1.accessTime.slice(0, 20)
  out.GO = d1.tc.length === 0 ? 'GO' : 'RED'
  out.goTcDiffs = d1.tc.slice(0, 20)
  out.goBrowserOwnDiffs = d1.other.slice(0, 20)

  // NO-GO
  out.tripwire = await page.evaluate(() => { try { window.__realLS.setItem('zero-mutant', '1'); return 'NOT refused' } catch (e) { return e.name } })
  await page.evaluate(() => window.__nativeSet.call(window.__realLS, 'zero-mutant', 'x'.repeat(5000)))
  await sleep(6000)
  const C = inventory(dir)
  const d2 = diff(A1, C)
  out.mutantSeen = d2.tc.length > 0 ? 'seen (inventory red, as it must be)' : 'NOT SEEN'
  out.mutantDiffs = d2.tc.slice(0, 5)
  await page.evaluate(() => window.__nativeRemove.call(window.__realLS, 'zero-mutant'))
  out.refusalsLogged = consoleZero.length

  // DISCARD
  out.step = 'discard'
  await zeroBtn(page).click()
  out.askOpen = await page.locator('.tc-zero-ask').count()
  await page.locator('.tc-zero-ask button', { hasText: 'Discard' }).click()
  await page.waitForLoadState('load')
  await waitReady(page)
  out.afterDiscardPhase = await zeroPhase(page)
  const post = await dumpStorage(page)
  const lsDiff = Object.keys({ ...pre.ls, ...post.ls }).filter((k) => pre.ls[k] !== post.ls[k])
  out.discardStorageDiff = lsDiff
  out.discardOk = lsDiff.every((k) => k === 'matrix-client:session') && !('net.41chan.zero_probe' in post.ls) && pre.dbs.join() === post.dbs.join()

  // KEEP
  out.step = 'keep'
  await zeroBtn(page).click()
  await page.waitForFunction(() => document.documentElement.dataset.tcZero === 'on', null, { timeout: 120000 })
  await waitReady(page)
  await page.evaluate(() => localStorage.setItem('net.41chan.zero_probe', 'kept'))
  await zeroBtn(page).click()
  await page.locator('.tc-zero-ask button', { hasText: 'Keep' }).click()
  await page.waitForLoadState('load')
  await waitReady(page)
  out.keepOk = (await page.evaluate(() => localStorage.getItem('net.41chan.zero_probe'))) === 'kept'
  await page.evaluate(() => localStorage.removeItem('net.41chan.zero_probe'))
  out.consoleZero = consoleZero.slice(0, 5)
} catch (e) {
  out.error = String(e).slice(0, 900)
  out.askOpenAtError = await page.locator('.tc-zero-ask').count().catch(() => -1)
  out.screenAtError = await screen(page).catch(() => null)
  out.phaseAtError = await zeroPhase(page).catch(() => '?')
} finally {
  out.consoleZeroAll = consoleZero.slice(0, 8)
  out.pageErrors = pageErrors
  try { out.signOut = await tcp.signOut(page) } catch (e) { out.signOut = 'FAILED ' + String(e).split('\n')[0] }
  await ctx.close().catch(() => {})
  if (eventId) out.redact = pmsg('redact', ROOM, eventId)
  rmSync(dir, { recursive: true, force: true })
}
console.log(JSON.stringify(out, null, 1))
