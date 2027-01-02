// The key rescue (client/keyRescueRun.ts, #4874 part 1) in a real browser,
// against a throwaway homeserver: the production build, the real crypto
// engine, a real IndexedDB, two made-up accounts with several devices each,
// cross-signing, secret storage and a real key backup.
//
//   PLAYWRIGHT_CORE=<playwright-core dir> node tools/probe/key-rescue-live.mjs [firefox|chromium]
//
// THE SERVER is a Synapse container this run starts and removes: bound to
// loopback, no federation, no outside key server, open sign-up for made-up
// names only, and a data folder of its own that is deleted at the end, on
// failure too. KR_IMAGE picks the image (default matrixdotorg/synapse:v1.164.1).
// KR_HS=<loopback base> instead reuses a server already running, for working
// on the probe; the run then leaves that server alone.
//
// THE PAGE is dist/ (KR_DIST), answered at a local origin (serveDist.mjs).
// Every request that is neither that origin nor the loopback server is
// aborted and counted, so nothing leaves the machine.
//
// SIGN-IN is NOT through the account service. Each browser sign-in is a
// password sign-in to the throwaway server through its API, stored as the
// session record the app keeps (session.ts) before the page loads, with no
// refresh token. So the sign-in flow itself, and the recovery card a fresh
// sign-in shows, are not exercised here.
//
// WHAT RUNS, in two browser contexts (each its own IndexedDB):
//
//   control  alice signs in (A1), bob sends N messages, alice signs in again
//            (A2), bob sends one more, A1 is signed out on the server, A2
//            unlocks its backup with the recovery key in Settings. The rescue
//            is switched off (the page cannot list its databases, so the
//            rescue says it is unsupported): the N messages must stay locked.
//   rescue   the same start, in a browser where bob signed in first (B1), so
//            another account's store is there too. With the rescue on:
//            - before the unlock, with no backup, the rescue does not start;
//            - after the unlock the N messages open, and the sentence says how
//              many keys came back and how many messages they opened;
//            - the key the backup holds for that session has first index 0:
//              the earlier copy from A1 replaced A2's own later one;
//            - bob's store is never opened and his device lock never asked for;
//            - Look again, and a reload, find nothing new.
//
// Signed-devices-only is as members have it: off unless a person opts in
// (client/signedDevices.ts); KR_SIGNED_DEVICES=1 runs the rescue context with
// the per-browser opt-in set, and its result is reported as that case.
//
// Prints counts, booleans and the app's own sentences; the message texts are
// made up ("kr-probe <case> <n>"). Exit 0 PASS, 1 FAIL, 2 could not measure.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveDist } from './serveDist.mjs'
import * as A from './keyRescueActors.mjs'

const say = A.say
const core = process.env.PLAYWRIGHT_CORE
if (!core) { say('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const engine = process.argv[2] ?? 'firefox'
if (!['firefox', 'chromium'].includes(engine)) { say('engine is firefox or chromium'); process.exit(2) }
const DIST = process.env.KR_DIST ?? 'dist'
const IMAGE = process.env.KR_IMAGE ?? 'matrixdotorg/synapse:v1.164.1'
const SIGNED = process.env.KR_SIGNED_DEVICES === '1'
const ORIGIN = 'http://localhost:5199'
const N = 4
const SERVER_NAME = 'probe.test'
const SESSION_KEY = 'matrix-client:session'
const SIGNED_OPT_IN_KEY = 'net.41chan.signed_devices_opt_in'
const PW = { alice: 'kr-alice-made-up-9', bob: 'kr-bob-made-up-9' }

const results = []
let unmeasured = null
const check = (name, ok, detail = '') => { results.push({ name, ok }); say(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' -- ' + detail : ''}`) }
const note = (s) => say(`     ${s}`)
class NotMeasured extends Error {}
const need = (cond, why) => { if (!cond) throw new NotMeasured(why) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------------------------------------------------------------- the server

function startServer() {
  if (process.env.KR_HS) return { base: process.env.KR_HS, stop() {} }
  const dir = mkdtempSync(join(tmpdir(), 'tc-key-rescue-'))
  const name = `tc-key-rescue-${process.pid}`
  const port = 18100 + (process.pid % 800)
  const ids = ['-e', `UID=${process.getuid()}`, '-e', `GID=${process.getgid()}`]
  let started = false
  const stop = () => {
    if (started) { try { execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' }) } catch { /* already gone */ } }
    // The container wrote as this user (UID/GID above), so the folder is ours to remove.
    rmSync(dir, { recursive: true, force: true })
    say(`     server removed: container ${started ? 'removed' : 'never started'}, data folder ${existsSync(dir) ? 'STILL THERE' : 'deleted'}`)
  }
  try {
    execFileSync('docker', ['run', '--rm', ...ids, '-v', `${dir}:/data`, '-e', `SYNAPSE_SERVER_NAME=${SERVER_NAME}`, '-e', 'SYNAPSE_REPORT_STATS=no', IMAGE, 'generate'], { stdio: 'ignore' })
    const cfgPath = join(dir, 'homeserver.yaml')
    let cfg = readFileSync(cfgPath, 'utf8')
    // Client API only (no federation listener), no outside key server.
    cfg = cfg.replace(/names:\s*\n(\s*)- client\s*\n\s*- federation/, 'names:\n$1- client')
    cfg = cfg.replace(/trusted_key_servers:[\s\S]*?(?=\n\S|$)/, 'trusted_key_servers: []')
    const rc = '{per_second: 1000, burst_count: 1000}'
    cfg += [
      '', 'federation_domain_whitelist: []', 'enable_registration: true', 'enable_registration_without_verification: true',
      `rc_message: ${rc}`, `rc_registration: ${rc}`, `rc_login: {address: ${rc}, account: ${rc}, failed_attempts: ${rc}}`,
      `rc_joins: {local: ${rc}}`, `rc_invites: {per_room: ${rc}, per_user: ${rc}}`, `rc_key_requests: ${rc}`, `rc_room_creation: ${rc}`,
      'url_preview_enabled: false', '',
    ].join('\n')
    writeFileSync(cfgPath, cfg)
    if (/- federation/.test(cfg)) throw new Error('config still lists a federation listener')
    execFileSync('docker', ['run', '-d', '--name', name, '--cpus=1', ...ids, '-p', `127.0.0.1:${port}:8008`, '-v', `${dir}:/data`, IMAGE], { stdio: 'ignore' })
    started = true
  } catch (err) { stop(); throw err }
  return { base: `http://127.0.0.1:${port}`, stop }
}

async function waitHealthy(base) {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(base + '/health'); if (r.ok) return } catch { /* starting */ }
    await sleep(500)
  }
  throw new NotMeasured('the throwaway server did not come up in 60 s')
}

// ---------------------------------------------------------------- the browser

let aborted = 0
// Which device each key-backup upload came from, by device id (tokens are
// looked up here and never printed).
const tokenDevice = new Map()
const uploads = []
async function newContext(browser, base, { rescueOff = false, signedOptIn = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const hs = new URL(base).origin
  await ctx.route(() => true, (route) => {
    const u = new URL(route.request().url())
    if (u.origin === hs) {
      const r = route.request()
      if (r.method() === 'PUT' && u.pathname.includes('/room_keys/keys')) {
        const tok = (r.headers().authorization || '').replace(/^Bearer /, '')
        uploads.push(tokenDevice.get(tok) || 'unknown')
      }
      return route.continue()
    }
    aborted++
    return route.abort()
  })
  await serveDist(ctx, ORIGIN, DIST)
  await ctx.route((u) => u.origin === ORIGIN && u.pathname === '/__probe_blank', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>probe</title>' }))
  // Which stores and device locks the page asks for, by name, reported to the
  // probe as they happen (names only: user and device ids, nothing else).
  const opened = []
  await ctx.exposeBinding('__krNote', (_src, kind, name) => { opened.push({ kind, name: String(name) }) })
  await ctx.addInitScript(({ rescueOff }) => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (name, ...rest) { try { window.__krNote('idb', name) } catch { /* not yet bound */ } return open.call(this, name, ...rest) }
    if (typeof LockManager !== 'undefined') {
      const request = LockManager.prototype.request
      LockManager.prototype.request = function (name, ...rest) { try { window.__krNote('lock', name) } catch { /* not yet bound */ } return request.call(this, name, ...rest) }
    }
    // The control: the rescue needs the list of this address's databases and
    // says "unsupported" without it. Nothing else in the client lists them.
    if (rescueOff) Object.defineProperty(IDBFactory.prototype, 'databases', { value: undefined, configurable: true })
  }, { rescueOff })
  const page = await ctx.newPage()
  // The page's own complaints, kept for a room that does not open. Token-shaped
  // text is masked and each line is cut short; the accounts are made up.
  const clean = (t) => String(t).replace(/syt_[A-Za-z0-9_-]+/g, 'syt_***').replace(/\s+/g, ' ').slice(0, 200)
  page.__krLog = []
  page.on('pageerror', (e) => page.__krLog.push('pageerror: ' + clean(e?.message ?? e)))
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') page.__krLog.push(m.type() + ': ' + clean(m.text())) })
  if (signedOptIn) {
    await page.goto(ORIGIN + '/__probe_blank')
    await page.evaluate(([k]) => localStorage.setItem(k, '1'), [SIGNED_OPT_IN_KEY])
  }
  return { ctx, page, opened }
}

// Sign a device in the way the app would have stored it, then load the app.
// The databases this address holds, for a diagnosis line. Made-up accounts.
async function dbNames(page) {
  return page.evaluate(async () => (typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).map((d) => d.name) : ['(cannot list)']))
}

async function bootAs(page, base, s) {
  tokenDevice.set(s.accessToken, s.deviceId)
  await page.goto(ORIGIN + '/__probe_blank')
  await page.evaluate(([key, rec]) => localStorage.setItem(key, JSON.stringify(rec)), [SESSION_KEY, {
    homeserverUrl: base,
    accessToken: s.accessToken,
    userId: s.userId,
    deviceId: s.deviceId,
    // A stand-in: there is no refresh token, so it is never used.
    oidc: { issuer: 'https://auth.probe.invalid/', clientId: 'kr-probe', redirectUri: ORIGIN + '/', idTokenClaims: {} },
  }])
  await page.goto(ORIGIN + '/')
}

// Open a room by the row React drew from it (as gallery-delete-live.mjs).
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
  for (let i = 0; i < 40 && !row; i++) { row = await find(); if (!row) await page.waitForTimeout(500) }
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
  if (!row) return missed(page, 'no-row')
  await page.mouse.click(row.x, row.y)
  for (let i = 0; i < 20; i++) { if (await ready()) return true; await page.waitForTimeout(500) }
  return missed(page, 'no-composer')
}

// A room that did not open leaves a picture of where the page was.
async function missed(page, why) {
  if (process.env.KR_SHOT) await page.screenshot({ path: `${process.env.KR_SHOT}/noroom-${why}-${Date.now()}.png` }).catch(() => {})
  say(`     the room did not open: ${why}; at ${new URL(page.url()).pathname}`)
  const keys = await page.evaluate(() => Object.keys(localStorage)).catch(() => ['(unreadable)'])
  say(`     localStorage keys: ${keys.join(', ') || '(none)'}`)
  for (const l of (page.__krLog || []).slice(-12)) say(`     ${l}`)
  return false
}

// What the open timeline shows for one case: which numbered messages read as
// text, and how many rows are locked.
function readTimeline(page, label) {
  return page.evaluate((label) => {
    const re = new RegExp(`^kr-probe ${label} (\\d+)$`)
    const opened = new Set()
    let locked = 0
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const s = (t.textContent || '').trim()
      const m = re.exec(s)
      if (m) opened.add(Number(m[1]))
    }
    // The unreadable body (ui/UnreadableBody.tsx) is an italic span; the
    // header's encryption badge carries the same glyph and is not a message.
    for (const e of document.querySelectorAll('span[style*="italic"]')) {
      if (e.children.length === 0 && /^[\u{1F512}\u{1F513}] /u.test(e.textContent || '')) locked++
    }
    return { opened: [...opened].sort((a, b) => a - b), locked }
  }, label)
}

async function waitTimeline(page, label, pred, ms) {
  const end = Date.now() + ms
  let last = await readTimeline(page, label)
  while (!pred(last) && Date.now() < end) { await page.waitForTimeout(500); last = await readTimeline(page, label) }
  return last
}

async function openEncryption(page) {
  const open = await page.locator('.tc-anchored-pop.tc-manage-session').count()
  if (!open) {
    let btn = page.locator('button.tc-manage-session-btn')
    if (!(await btn.isVisible().catch(() => false))) {
      const tab = page.locator(".tc-pulltab[data-target='sidebar']")
      if (await tab.count()) await tab.first().click()
      await page.waitForTimeout(500)
      btn = page.locator('button.tc-manage-session-btn')
    }
    await btn.first().click()
  }
  await page.locator('#tc-manage-tab-encryption').click()
  await page.locator('#tc-manage-page-encryption .tc-settings-headline').waitFor({ timeout: 30000 })
}

async function closeSettings(page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

const RESCUE_LINE = "#tc-manage-page-encryption .tc-settings-rotate:has(h4:text-is('Earlier sign-ins in this browser')) p[role='status']"
async function rescueLine(page) {
  return ((await page.locator(RESCUE_LINE).first().textContent().catch(() => '')) ?? '').trim()
}
async function waitRescueLine(page, pred, ms) {
  const end = Date.now() + ms
  let s = await rescueLine(page)
  while (!pred(s) && Date.now() < end) { await page.waitForTimeout(500); s = await rescueLine(page) }
  return s
}
const looking = (s) => s === '' || s.startsWith('Looking in') || s === 'Not looked in yet.'

async function shieldLabel(page) {
  const s = page.locator('.tc-room-header-shield').first()
  if (!(await s.count())) return null
  return { label: ((await s.textContent()) ?? '').trim(), detail: (await s.getAttribute('title')) ?? '' }
}

// ---------------------------------------------------------------- the people

async function send(actor, roomId, text) {
  await actor.client.sendEvent(roomId, 'm.room.message', { msgtype: 'm.text', body: text })
}

async function waitEncrypted(actor, roomId) {
  for (let i = 0; i < 60; i++) {
    if (actor.client.getRoom(roomId) && (await actor.crypto.isEncryptionEnabledInRoom(roomId))) return
    await sleep(500)
  }
  throw new NotMeasured('bob does not see the room as encrypted')
}

async function makeDm(base, bob, aliceId, aliceToken) {
  const { room_id: roomId } = await bob.client.createRoom({
    is_direct: true, invite: [aliceId], preset: 'trusted_private_chat',
    initial_state: [{ type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } }],
  })
  const j = await A.api(base, 'POST', `/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, aliceToken, {})
  need(j.status === 200, `alice could not join: ${j.status}`)
  await waitEncrypted(bob, roomId)
  return roomId
}

// ---------------------------------------------------------------- one case

async function runCase({ label, browser, base, bob, aliceId, roomId, recoveryKey, backupVersion, rescueOff, withBobStore, signedOptIn }) {
  say(`--- ${label}${rescueOff ? ' (rescue switched off)' : ''}${signedOptIn ? ' (signed devices only, opted in)' : ''}`)
  const { ctx, page, opened } = await newContext(browser, base, { rescueOff, signedOptIn })
  const out = {}
  try {
    let bobB1 = null
    if (withBobStore) {
      bobB1 = await A.login(base, bob.userId, PW.bob, `${label}B1`)
      await bootAs(page, base, bobB1)
      need(await openRoom(page, roomId), 'bob B1: the room did not open')
      await page.waitForTimeout(3000)
      note('bob signed in in this browser first: his store is here too')
    }

    const a1 = await A.login(base, aliceId, PW.alice, `${label}A1`)
    await bootAs(page, base, a1)
    need(await openRoom(page, roomId), 'A1: the room did not open')
    await A.waitForDevice(bob, aliceId, a1.deviceId)
    // One at a time, each seen before the next: this run measures keys, and a
    // burst inside one poll is a separate delivery question (limited sync).
    let onA1
    for (let i = 1; i <= N; i++) {
      await send(bob, roomId, `kr-probe ${label} ${i}`)
      onA1 = await waitTimeline(page, label, (t) => t.opened.includes(i), 30000)
    }
    if (onA1.opened.length !== N && process.env.KR_SHOT) {
      await page.screenshot({ path: `${process.env.KR_SHOT}/${label}-A1.png` })
      await page.reload(); await openRoom(page, roomId)
      const again = await waitTimeline(page, label, (t) => t.opened.length >= N, 30000)
      say(`DIAG after reload: opened ${again.opened.join(',') || 'none'}, locked ${again.locked}`)
    }
    need(onA1.opened.length === N, `A1 reads ${onA1.opened.length} of ${N} (opened ${onA1.opened.join(',') || 'none'}, locked ${onA1.locked}): its store would not hold the keys`)
    note(`A1 (no backup) reads all ${N} messages`)

    if (process.env.KR_DIAG) {
      say(`DIAG databases with A1 up: ${JSON.stringify(await dbNames(page))}`)
      // The layout of A1's store, read without upgrading it: object stores,
      // and the core store's keys (names of records, never their values).
      say(`DIAG A1 store layout: ${JSON.stringify(await page.evaluate((name) => new Promise((res) => {
        const r = indexedDB.open(name)
        r.onupgradeneeded = () => { r.transaction.abort(); res('would be created') }
        r.onerror = () => res('open failed')
        r.onsuccess = () => {
          const db = r.result
          const stores = [...db.objectStoreNames]
          if (!stores.includes('core')) { db.close(); res({ version: db.version, stores }); return }
          const k = db.transaction('core').objectStore('core').getAllKeys()
          k.onsuccess = () => { db.close(); res({ version: db.version, stores, coreKeys: k.result.map((x) => (typeof x === 'string' ? x : Object.prototype.toString.call(x))) }) }
          k.onerror = () => { db.close(); res({ version: db.version, stores, coreKeys: 'unreadable' }) }
        }
      }), `matrix-js-sdk::matrix-sdk-crypto::${aliceId}::${a1.deviceId}::matrix-sdk-crypto`))}`)
    }
    // A database named like an earlier sign-in's store but holding no
    // account, as a sign-in that never finished starting leaves: the rescue
    // must leave it exactly as it is, and never build an account in it.
    const emptyName = `matrix-js-sdk::matrix-sdk-crypto::${aliceId}::${label}A9::matrix-sdk-crypto`
    const layoutOf = (name) => page.evaluate((n) => new Promise((res) => {
      const r = indexedDB.open(n)
      r.onupgradeneeded = () => { r.transaction.abort(); res('absent') }
      r.onerror = () => res('absent')
      r.onsuccess = () => { const db = r.result; const v = { version: db.version, stores: [...db.objectStoreNames] }; db.close(); res(v) }
    }), name)
    if (!rescueOff) {
      await page.evaluate((n) => new Promise((res, rej) => {
        const r = indexedDB.open(n, 1)
        r.onsuccess = () => { r.result.close(); res() }
        r.onerror = () => rej(r.error)
      }), emptyName)
    }
    const a2 = await A.login(base, aliceId, PW.alice, `${label}A2`)
    const mark = opened.length
    await bootAs(page, base, a2)
    need(await openRoom(page, roomId), 'A2: the room did not open')
    // Bob shares his current session with the new device at its current
    // index: A2 holds a LATER copy of the key than A1.
    const devs = await A.waitForDevice(bob, aliceId, a2.deviceId)
    note(`bob sees ${devs} of alice's devices before the last message`)
    await send(bob, roomId, `kr-probe ${label} ${N + 1}`)
    const before = await waitTimeline(page, label, (t) => t.opened.includes(N + 1) && t.locked >= N, 60000)
    need(before.opened.includes(N + 1), 'A2 never read the message sent after it signed in')
    check(`${label}: before the unlock A2 reads only the later message`, before.opened.length === 1 && before.locked >= N,
      `opened ${before.opened.join(',') || 'none'}, locked ${before.locked}`)

    await A.logout(base, a1.accessToken)
    note('A1 signed out on the server; its store stays in this browser')

    const bobSessions = await A.senderSessions(base, a2.accessToken, roomId, bob.userId)
    need(bobSessions.size > 0, 'no session of bob\'s found in the room')
    const idxBefore = await A.backupIndexes(base, a2.accessToken, backupVersion, roomId, bobSessions)
    note(`key-backup uploads so far, by device: ${uploads.join(',') || 'none'}`)
    need(Object.keys(idxBefore).length === 0, `the backup already holds ${Object.keys(idxBefore).length} keys for the room before any unlock`)

    await openEncryption(page)
    const noBackup = await waitRescueLine(page, (s) => !looking(s), 30000)
    if (rescueOff) {
      check(`${label}: the rescue is switched off`, /were not looked at\. This browser cannot list what is stored in it\./.test(noBackup), `says: "${noBackup}"`)
    } else {
      check(`${label}: with no backup the rescue does not start`, /connected to your key backup/.test(noBackup), `says: "${noBackup}"`)
    }

    // Unlock with the recovery key, as a person does in Settings.
    const input = page.locator('#tc-recovery-key')
    need(await input.count(), 'Settings offers no recovery key field')
    await input.fill(recoveryKey)
    await page.getByRole('button', { name: 'Unlock older messages' }).click()
    const fb = page.locator('#tc-manage-page-encryption .tc-settings-feedback')
    await fb.waitFor({ timeout: 60000 })
    note(`unlock: "${((await fb.textContent()) ?? '').trim()}"`)

    if (rescueOff) {
      await page.waitForTimeout(15000)
      const line = await rescueLine(page)
      await closeSettings(page)
      const t = await readTimeline(page, label)
      check(`${label}: without the rescue the ${N} messages stay locked`, t.opened.length === 1 && t.locked >= N, `opened ${t.opened.join(',')}, locked ${t.locked}; rescue line "${line}"`)
      const idx = await A.backupIndexes(base, a2.accessToken, backupVersion, roomId, bobSessions)
      check(`${label}: the backup holds only A2's later copy`, Object.values(idx).every((i) => i === N), `first indexes ${JSON.stringify(Object.values(idx))}`)
      out.lockedAfter = t.locked
    } else {
      const afterUnlock = await waitRescueLine(page, (s) => /came back/.test(s), 30000)
      out.rescueAfterUnlock = /came back from earlier sign-ins/.test(afterUnlock)
      check(`${label}: the rescue runs right after Unlock, without a reload`, out.rescueAfterUnlock, `says: "${afterUnlock}"`)
      let line = afterUnlock
      if (!out.rescueAfterUnlock) {
        await page.reload()
        need(await openRoom(page, roomId), 'A2 after reload: the room did not open')
        await openEncryption(page)
        line = await waitRescueLine(page, (s) => /came back|Looked in/.test(s), 60000)
        note(`after a reload: "${line}"`)
        if (process.env.KR_DIAG) say(`DIAG databases after the reload: ${JSON.stringify(await dbNames(page))}`)
      }
      const m = /^(\d+) message keys? came back from earlier sign-ins in this browser at this address, opening (\d+) messages?/.exec(line)
      check(`${label}: the sentence gives the counts`, !!m, `says: "${line}"`)
      out.keys = m ? Number(m[1]) : null
      out.messages = m ? Number(m[2]) : null
      await closeSettings(page)
      const t = await waitTimeline(page, label, (x) => x.opened.length === N + 1, 30000)
      check(`${label}: all ${N + 1} messages open`, t.opened.length === N + 1 && t.locked === 0, `opened ${t.opened.join(',')}, locked ${t.locked}`)
      out.openedAfter = t.opened.length
      if (m) check(`${label}: the sentence's message count matches the screen`, out.messages === N, `sentence ${out.messages}, newly open ${t.opened.length - before.opened.length}`)

      let idx = {}
      const end = Date.now() + 60000
      for (;;) {
        idx = await A.backupIndexes(base, a2.accessToken, backupVersion, roomId, bobSessions)
        if (Object.values(idx).includes(0) || Date.now() > end) break
        await sleep(1000)
      }
      check(`${label}: the backup now holds the earlier copy (first index 0)`, Object.values(idx).length === 1 && Object.values(idx)[0] === 0, `first indexes ${JSON.stringify(Object.values(idx))}`)

      const sh = await shieldLabel(page)
      note(sh ? `room badge: "${sh.label}" -- ${sh.detail}` : 'room badge: not drawn for this room')
      out.shield = sh

      // A second look finds nothing new; a fresh start says it already looked.
      await openEncryption(page)
      await page.locator('#tc-manage-page-encryption').getByRole('button', { name: 'Look again' }).click()
      const again = await waitRescueLine(page, (s) => !looking(s) && s !== line, 30000)
      check(`${label}: Look again finds nothing new`, /no message keys came back that this sign-in did not already have/.test(again), `says: "${again}"`)
      await closeSettings(page)
      await page.reload()
      need(await openRoom(page, roomId), 'A2 after the second reload: the room did not open')
      await openEncryption(page)
      const restart = await waitRescueLine(page, (s) => !looking(s), 30000)
      check(`${label}: a new start finds nothing new`, /already looked in|did not already have/.test(restart), `says: "${restart}"`)
      await closeSettings(page)
      const t2 = await waitTimeline(page, label, (x) => x.opened.length === N + 1, 30000)
      check(`${label}: after a new start the messages still open`, t2.opened.length === N + 1 && t2.locked === 0, `opened ${t2.opened.length}, locked ${t2.locked}`)
      const emptyAfter = await layoutOf(emptyName)
      check(`${label}: a store holding no account is left as it was`, JSON.stringify(emptyAfter) === JSON.stringify({ version: 1, stores: [] }), JSON.stringify(emptyAfter))
    }

    // What A2's page asked for, by name, from its sign-in on.
    const after = opened.slice(mark)
    const bobHits = after.filter((o) => o.name.includes(bob.userId))
    const a1Hits = after.filter((o) => o.kind === 'idb' && o.name.includes(`::${a1.deviceId}::`))
    check(`${label}: bob's store and device lock were never asked for`, bobHits.length === 0, `${bobHits.length} asks naming bob`)
    if (rescueOff) check(`${label}: A1's store was never opened`, a1Hits.length === 0, `${a1Hits.length} opens`)
    else check(`${label}: A1's store was opened by the rescue`, a1Hits.length > 0, `${a1Hits.length} opens`)
    const lockA1 = after.filter((o) => o.kind === 'lock' && o.name.endsWith(`::${a1.deviceId}`)).length
    if (!rescueOff) check(`${label}: the rescue asked for A1's device lock first`, lockA1 > 0, `${lockA1} asks`)

    await A.logout(base, a2.accessToken)
    if (bobB1) await A.logout(base, bobB1.accessToken)
    return out
  } finally {
    await ctx.close()
  }
}

// ---------------------------------------------------------------- main

let server = null
let code = 2
const actors = []
try {
  need(existsSync(join(DIST, 'index.html')), `no build at ${DIST}`)
  server = startServer()
  const base = server.base
  await waitHealthy(base)
  say(`throwaway server up (${process.env.KR_HS ? 'reused' : 'started for this run'}); engine ${engine}`)

  const tag = String(Date.now() % 1000000)
  const aliceId = await A.register(base, `kralice${tag}`, PW.alice)
  const bobId = await A.register(base, `krbob${tag}`, PW.bob)
  const a0s = await A.login(base, aliceId, PW.alice, 'A0')
  const b0s = await A.login(base, bobId, PW.bob, 'B0')
  const a0 = await A.startActor(base, a0s, PW.alice); actors.push(a0)
  const b0 = await A.startActor(base, b0s, PW.bob); actors.push(b0)
  const { recoveryKey, backupVersion } = await a0.setUpAccount()
  await b0.setUpAccount()
  note(`alice and bob set up: cross-signing, secret storage, key backup (alice's version ${backupVersion})`)
  const bob = { ...b0, userId: bobId }
  const ctlRoom = await makeDm(base, b0, aliceId, a0s.accessToken)
  const mainRoom = await makeDm(base, b0, aliceId, a0s.accessToken)
  // A0 holds the backup key. Ended before bob sends anything, so no device
  // connected to the backup ever receives a key the rescue is meant to find.
  await a0.stop(); actors.splice(actors.indexOf(a0), 1)
  await A.logout(base, a0s.accessToken)
  note('two encrypted DMs made; alice\'s setup device signed out')

  const browser = await pw[engine].launch(engine === 'firefox'
    ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } }
    // Harness measure, not the product: the page is fulfilled by a route and
    // has no address of its own, so Chromium files it as public and refuses its
    // calls to the loopback homeserver (local network access). Production is a
    // public page calling a public homeserver, where the check never applies.
    : { headless: true, args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults'] })
  try {
    const common = { browser, base, bob, aliceId, recoveryKey, backupVersion }
    await runCase({ ...common, label: 'ctl', roomId: ctlRoom, rescueOff: true, withBobStore: false })
    const main = await runCase({ ...common, label: 'main', roomId: mainRoom, rescueOff: false, withBobStore: true, signedOptIn: SIGNED })
    say(`keys came back: ${main.keys ?? 'none said'}; messages opened: ${main.messages ?? 'none said'}; rescue right after Unlock: ${main.rescueAfterUnlock}`)
  } finally {
    await browser.close()
  }
  note(`${aborted} requests to anywhere else were aborted`)
  code = results.every((r) => r.ok) ? 0 : 1
} catch (err) {
  if (err instanceof NotMeasured) unmeasured = err.message
  else unmeasured = `${err?.name ?? 'Error'}: ${err?.message ?? err}`
  say(`could not measure: ${unmeasured}`)
  code = results.some((r) => !r.ok) ? 1 : 2
} finally {
  for (const a of actors) { try { await a.stop() } catch { /* stopping */ } }
  server?.stop()
}
say(`RESULT ${code === 0 ? 'PASS' : code === 1 ? 'FAIL' : 'NOT MEASURED'} (${results.filter((r) => r.ok).length}/${results.length} checks)`)
process.exit(code)
