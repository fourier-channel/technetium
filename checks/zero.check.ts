// Technetium Zero (src/client/zero.ts): the copy into memory, the swap, the
// tripwire, and what each exit writes back. Runs under Node with
// fake-indexeddb standing in for BOTH the disk and the memory side; the
// "disk" factory is a subclass, so the tripwire can tell them apart the way
// it tells a native IDBFactory from fake-indexeddb's in a browser.
//
// WHAT THIS CANNOT SEE: a real browser profile. That a Zero session leaves
// the profile byte-identical is the GO probe's (tools/probe), run in Firefox
// and Chromium; this proves the logic it rests on.
import { readFileSync, readdirSync } from 'node:fs'
import { IDBFactory as FakeFactory } from 'fake-indexeddb'
import {
  MemoryStorage, ZeroRefusal, enterZero, exitPlan, installTripwire, swapGlobals, snapshotDb, writeDb,
  listDatabases, ROOM_KEY_STORE, isCryptoDb, type Win,
} from '../src/client/zero.ts'
import { SESSION_KEY } from '../src/client/session.ts'
import { CRYPTO_STORE_PREFIX } from '../src/client/storeNames.ts'
import { zeroEnabledFrom } from '../src/client/zeroOptIn.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// Own methods, as the native IDBFactory.prototype has them.
class DiskFactory extends FakeFactory {
  open(name: string, version?: number) { return super.open(name, version) }
  deleteDatabase(name: string) { return super.deleteDatabase(name) }
}
class DiskStorage {
  m = new Map<string, string>()
  get length() { return this.m.size }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
  clear() { this.m.clear() }
}

const CRYPTO = `${CRYPTO_STORE_PREFIX}::@u:x::DEV`
const SYNC = 'matrix-js-sdk:riot-web-sync'

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
}
async function put(f: IDBFactory, db: string, store: string, value: unknown, key?: IDBValidKey) {
  const d = await new Promise<IDBDatabase>((res, rej) => { const r = f.open(db); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
  const tx = d.transaction([store], 'readwrite')
  if (key === undefined) tx.objectStore(store).put(value); else tx.objectStore(store).put(value, key)
  await new Promise((res) => { tx.oncomplete = res })
  d.close()
}
async function read(f: IDBFactory, db: string, store: string) {
  const s = await snapshotDb(f, db)
  const st = s.stores.find((x) => x.name === store)
  return st ? st.values : null
}

async function makeDisk() {
  const disk = new DiskFactory() as unknown as IDBFactory
  await writeDb(disk, { name: CRYPTO, version: 3, stores: [
    { name: 'core', keyPath: null, autoIncrement: false, indexes: [], keys: ['account'], values: [{ otk: 1 }] },
    { name: 'inbound_group_sessions3', keyPath: 'id', autoIncrement: false, indexes: [{ name: 'room', keyPath: 'room', unique: false, multiEntry: false }], keys: ['k0'], values: [{ id: 'k0', room: '!a' }] },
    { name: 'outbound_group_sessions', keyPath: null, autoIncrement: false, indexes: [], keys: [], values: [] },
  ] })
  await writeDb(disk, { name: SYNC, version: 1, stores: [
    { name: 'sync', keyPath: null, autoIncrement: true, indexes: [], keys: [1], values: [{ next: 'A' }] },
  ] })
  const local = new DiskStorage()
  local.setItem(SESSION_KEY, '{"t":"old"}')
  local.setItem('net.41chan.pref', 'on')
  const session = new DiskStorage()
  session.setItem('mx_oidc_x', 'state')
  const fetched: RequestInit[] = []
  const win = {
    indexedDB: disk, IDBFactory: DiskFactory, Storage: DiskStorage,
    localStorage: local, sessionStorage: session,
    fetch: (async (_u: unknown, init?: RequestInit) => { fetched.push(init ?? {}); return new Response('') }) as typeof fetch,
  } as unknown as Win
  return { disk, local, session, win, fetched }
}

console.log('1. memory storage')
{
  const d = new DiskStorage(); d.setItem('a', '1'); d.setItem('b', '2')
  const m = MemoryStorage.from(d)
  m.setItem('a', 'x'); m.removeItem('b'); m.setItem('c', '3')
  check('seeded from disk, edits stay in memory', m.getItem('a') === 'x' && m.getItem('b') === null && m.length === 2 && d.getItem('a') === '1' && d.getItem('b') === '2')
  check('key(i) walks the keys', m.key(0) === 'a' && m.key(1) === 'c' && m.key(2) === null)
  const bracket = readdirSync(new URL('../src', import.meta.url), { recursive: true })
    .filter((p) => /\.(ts|tsx)$/.test(String(p)))
    .filter((p) => /(localStorage|sessionStorage)\[/.test(readFileSync(new URL('../src/' + String(p), import.meta.url), 'utf8')))
  check('no call site indexes storage with brackets (MemoryStorage has no index access)', bracket.length === 0, bracket)
}

console.log('2. a database copied whole')
{
  const { disk } = await makeDisk()
  const mem = new FakeFactory() as unknown as IDBFactory
  await writeDb(mem, await snapshotDb(disk, CRYPTO))
  const a = await snapshotDb(disk, CRYPTO), b = await snapshotDb(mem, CRYPTO)
  check('schema and records identical (version, stores, keyPaths, indexes, out-of-line keys)', JSON.stringify(a) === JSON.stringify(b), { a, b })
}

console.log('3. enter: memory seeded, globals swapped, disk untouched')
{
  const { disk, local, win, fetched } = await makeDisk()
  const realLocal = win.localStorage as DiskStorage
  const refused: string[] = []
  const z = await enterZero(win, (r) => refused.push(r.what))
  check('the page now reads memory with the same contents', (win.localStorage as MemoryStorage).getItem(SESSION_KEY) === '{"t":"old"}' && win.localStorage !== realLocal)
  check('indexedDB is the memory factory, with every database', win.indexedDB === z.stores.indexedDB && (await listDatabases(win.indexedDB)).sort().join() === [CRYPTO, SYNC].sort().join())
  ;(win.localStorage as MemoryStorage).setItem('net.41chan.pref', 'off')
  check('a write in Zero lands in memory only', local.getItem('net.41chan.pref') === 'on')
  await win.fetch('https://x/y', { headers: { a: 'b' } })
  check('every fetch goes out no-store, headers kept', fetched[0]?.cache === 'no-store' && (fetched[0]?.headers as Record<string, string>).a === 'b')
  let err: unknown = null
  try { realLocal.setItem('planted', '1') } catch (e) { err = e }
  check('a planted write through a reference kept from before the swap is REFUSED', err instanceof ZeroRefusal && local.getItem('planted') === null && refused.includes('Storage.setItem'))
  err = null
  try { disk.open('another') } catch (e) { err = e }
  check('opening a database on the disk factory is refused', err instanceof ZeroRefusal)
  let memOk = true
  try { await put(z.stores.indexedDB, SYNC, 'sync', { next: 'B' }, 1) } catch { memOk = false }
  check('the memory side is not tripped', memOk)
  await z.leave('discard')
  check('leaving restores the globals', win.localStorage === realLocal && win.indexedDB === disk)
  let after = true
  try { realLocal.setItem('fine', '1') } catch { after = false }
  check('and removes the tripwire', after && local.getItem('fine') === '1')
}

console.log('4. Discard: the session record and the device crypto state, nothing else')
{
  const { disk, local, win } = await makeDisk()
  const z = await enterZero(win, () => {})
  const m = z.stores.indexedDB
  ;(win.localStorage as MemoryStorage).setItem(SESSION_KEY, '{"t":"new"}')
  ;(win.localStorage as MemoryStorage).setItem('net.41chan.pref', 'off')
  await put(m, CRYPTO, 'core', { otk: 9 }, 'account')
  await put(m, CRYPTO, 'inbound_group_sessions3', { id: 'k1', room: '!b' })
  await put(m, CRYPTO, 'outbound_group_sessions', { s: 1 }, 'o1')
  await put(m, SYNC, 'sync', { next: 'Z' }, 1)
  await z.leave('discard')
  check('the live session record is written (the user stays signed in)', local.getItem(SESSION_KEY) === '{"t":"new"}')
  check('other storage keeps its pre-Zero value', local.getItem('net.41chan.pref') === 'on')
  check('crypto device state is written (no one-time-key collision)', JSON.stringify(await read(disk, CRYPTO, 'core')) === '[{"otk":9}]')
  check('room keys received in Zero are NOT written', JSON.stringify(await read(disk, CRYPTO, 'inbound_group_sessions3')) === '[{"id":"k0","room":"!a"}]')
  check('outbound sessions made in Zero are NOT written', JSON.stringify(await read(disk, CRYPTO, 'outbound_group_sessions')) === '[]')
  check('the sync store is untouched', JSON.stringify(await read(disk, SYNC, 'sync')) === '[{"next":"A"}]')
}

console.log('5. Keep: everything, deletions included')
{
  const { disk, local, win } = await makeDisk()
  const z = await enterZero(win, () => {})
  const m = z.stores.indexedDB
  ;(win.localStorage as MemoryStorage).setItem('net.41chan.pref', 'off')
  ;(win.localStorage as MemoryStorage).removeItem(SESSION_KEY)
  await put(m, CRYPTO, 'inbound_group_sessions3', { id: 'k1', room: '!b' })
  await new Promise((res) => { const r = m.deleteDatabase(SYNC); r.onsuccess = res })
  await writeDb(m, { name: 'qq', version: 1, stores: [{ name: 'h', keyPath: null, autoIncrement: false, indexes: [], keys: ['x'], values: [1] }] })
  await z.leave('keep')
  check('storage mirrored, removals included', local.getItem('net.41chan.pref') === 'off' && local.getItem(SESSION_KEY) === null)
  check('room keys kept', ((await read(disk, CRYPTO, 'inbound_group_sessions3')) ?? []).length === 2)
  const names = (await listDatabases(disk)).sort().join()
  check('a database deleted in Zero is deleted, one made in Zero is made', names === [CRYPTO, 'qq'].sort().join(), names)
}

console.log('6. the plan, and the store names it rests on')
{
  const p = exitPlan('discard', [CRYPTO, SYNC], [CRYPTO, SYNC])
  check('discard writes only crypto databases, skipping room keys', p.write.length === 1 && p.write[0].name === CRYPTO && p.write[0].skipRoomKeys && p.storage.length === 1 && p.remove.length === 0)
  check('isCryptoDb is the purge\'s own prefix', isCryptoDb(CRYPTO) && !isCryptoDb(SYNC))
  const wasm = readdirSync(new URL('../node_modules/@matrix-org/matrix-sdk-crypto-wasm/pkg/', import.meta.url)).find((f) => f.endsWith('.wasm'))!
  const bin = readFileSync(new URL('../node_modules/@matrix-org/matrix-sdk-crypto-wasm/pkg/' + wasm, import.meta.url)).toString('latin1')
  const roomKeyNames = ['inbound_group_sessions3', 'outbound_group_sessions', 'received_room_key_bundles']
  check('the installed crypto engine still names its room-key stores as Zero expects (an SDK bump that renames them fails here)',
    roomKeyNames.every((n) => bin.includes(n) && ROOM_KEY_STORE.test(n)), roomKeyNames.filter((n) => !bin.includes(n)))
  check('device-state stores are not room-key stores', !['core', 'session', 'identities', 'devices', 'tracked_users', 'olm_hashes', 'secrets_inbox', 'backup_keys'].some((n) => ROOM_KEY_STORE.test(n)))
}

console.log('7. the tripwire alone, and its undo')
{
  const { win, local } = await makeDisk()
  const undo = installTripwire(win, () => {})
  let err: unknown = null
  try { (win.localStorage as DiskStorage).removeItem(SESSION_KEY) } catch (e) { err = e }
  check('removeItem refused too', err instanceof ZeroRefusal && local.getItem(SESSION_KEY) !== null)
  undo()
  local.removeItem(SESSION_KEY)
  check('undo restores the native method', local.getItem(SESSION_KEY) === null)
  const u2 = swapGlobals(win, { indexedDB: new FakeFactory() as unknown as IDBFactory, local: new MemoryStorage(), session: new MemoryStorage() })
  u2()
  check('swap undo restores every global', win.localStorage === local)
}

console.log('8. wiring')
{
  const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
  const reset = src('ui/SiteReset.tsx'), button = src('ui/ZeroButton.tsx'), player = src('ui/ClipPlayer.tsx'), ctx = src('client/ClientContext.tsx')
  // Board #1647: one control, the dock's 0; the name card's row has none.
  check('the 0 is the dock\'s: Tc lends its press and its state, and draws no 0 of its own',
    /'tc\.zero\.toggle': \(anchor: unknown\) => \{[\s\S]*?zeroApi\.current\?\.press\(/.test(reset) && /'tc\.zero\.on': \(\) => zero\.phase === 'on' \|\| zero\.phase === 'leaving'/.test(reset)
    && !/ZeroSlot|tc-me-reset/.test(src('App.tsx')) && !/aria-pressed|title=\{ZERO_TITLE\}/.test(button)
    && /zero: \{ \.\.\.lent\("tc\.zero\.toggle"\), optional: true, state: "tc\.zero\.on" \}/.test(src('formant-dock.js')))
  // Every dock press goes through Tc's guard first (formant dock.js: a
  // surface's guard runs before any button and returning true stops it).
  check('every dock button asks how to leave while Zero is on',
    /'tc\.guard': \(\) => \{\s*if \(!isZeroOn\(\)\) return false\s*zeroAskLeave\(\)\s*return true/.test(reset)
    && /guard: "tc\.guard"/.test(src('formant-dock.js')))
  // The dock marks a lit 0 (data-on); a right click there is the dock's own
  // menu, so Zero's settings are a button in both of its questions.
  check('its settings are reached from the explainer and the leave question', (button.match(/\{toSettings\}/g) || []).length === 2 && /onClick=\{\(\) => at\('settings'\)\}>Zero settings</.test(button))
  check('Discard is the default (focused) exit', /autoFocus onClick=\{\(\) => \{ setAsk\(null\); void leaveZero\(prefs\.endSession \? 'end' : 'discard'\)/.test(button))
  check('sound and video fetch nothing in Zero', /if \(!client \|\| isZeroOn\(\)\) return/.test(player) && player.indexOf('if (zeroOn)') < player.indexOf("if (st.state === 'ready')"))
  const main = src('main.tsx'), boot = src('client/zeroBoot.ts')
  check('Zero starts at boot, before the app renders: entering reloads, main.tsx copies first', /reloadIntoZero\(\)/.test(ctx) && /if \(bootWantsZero\(\)\) void bootZero\(host, render\)\n  else render\(\)/.test(main) && boot.indexOf('await enterZero(') < boot.lastIndexOf('render()'))
  check('the boot flag is a fragment, dropped as soon as it is read', /ZERO_HASH = '#tc-zero'/.test(boot) && boot.indexOf('history.replaceState(history.state, \'\', location.pathname + location.search)') < boot.indexOf('await enterZero('))
  check('leaving writes, then reloads onto disk', ctx.indexOf('await z.leave(choice') < ctx.indexOf('window.location.reload()', ctx.indexOf('await z.leave(choice')))
  check('the SDK gets its legacy crypto store from the live global, not the one its browser entry captured at load',
    /cryptoStore: new sdk\.IndexedDBCryptoStore\(window\.indexedDB, 'matrix-js-sdk:crypto'\)/.test(src('client/buildClient.ts')))
  const css = src('index.css')
  const zcss = css.slice(css.indexOf('/* Zero mode (client/zero.ts')).replace(/\/\*[\s\S]*?\*\//g, '')
  check('the Zero styles are static: no animation, transition or backdrop-filter', zcss.length > 100 && !/animation|transition|backdrop-filter/.test(zcss))
  // Board #1374: a slashed zero, and a thick, bright glow when on -- held, not animated.
  const zb = src('ui/ZeroButton.tsx')
  check('the icon is a slashed zero: the dock draws formant\'s', /zero: "M12 4c3 0 5\.5 2\.5 5\.5 5\.5v5c0 3-2\.5 5\.5-5\.5 5\.5s-5\.5-2\.5-5\.5-5\.5v-5C6\.5 6\.5 9 4 12 4M15 7\.5L9 16\.5"/.test(src('formant-dock.js')) && !/<rect|<svg/.test(zb))
  check('on, the button glows: a ring and a wide halo, and the glyph a double drop-shadow',
    /button\.tc-zero--on \{[^}]*0 0 14px 3px/.test(zcss) && /tc-zero--on \.tc-zero-icon \{[^}]*drop-shadow\(.*\)\) drop-shadow\(/.test(zcss))
}

console.log('9. held (zeroOptIn.ts; #917: the pills ship, Zero does not)')
{
  const store = (v: string | null, throws = false) => ({ read: () => { if (throws) throw new Error('refused'); return v } })
  check('build flag "1" offers it', zeroEnabledFrom({ flag: '1' }, store(null)))
  check('flag "true", 1, "0", absent do not', !zeroEnabledFrom({ flag: 'true' }, store(null)) && !zeroEnabledFrom({ flag: 1 }, store(null)) && !zeroEnabledFrom({ flag: '0' }, store(null)) && !zeroEnabledFrom({}, store(null)))
  check('a dev server offers it; dev "true" string does not', zeroEnabledFrom({ dev: true }, store(null)) && !zeroEnabledFrom({ dev: 'true' }, store(null)))
  check('the per-browser opt-in is exactly "1"', zeroEnabledFrom({}, store('1')) && !zeroEnabledFrom({}, store('yes')) && !zeroEnabledFrom({}, store('true')))
  check('a store that throws, or none, is off', !zeroEnabledFrom({}, store('1', true)) && !zeroEnabledFrom({}, null))
  const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
  const reset = src('src/ui/SiteReset.tsx'), boot = src('src/client/zeroBoot.ts'), settings = src('src/ui/SettingsDialog.tsx')
  check('the 0 is lent only where Zero is offered', /const ZERO_OFFERED = zeroEnabled\(\)/.test(reset) && /const zeroLent = ZERO_OFFERED && /.test(reset)
    && /\.\.\.\(zeroLent\s*\? \{\s*'tc\.zero\.toggle'/.test(reset) && (reset.match(/<ZeroControl/g) || []).length === 1 && /\{zeroLent && <ZeroControl /.test(reset))
  check('the #tc-zero fragment is ignored where Zero is not offered', /return location\.hash === ZERO_HASH && zeroEnabled\(\)/.test(boot))
  check('Settings -> Unfinished features carries the opt-in', /zeroOptInStore\.write\('1'\)/.test(settings) && /zeroOptInStore\.remove\(\)/.test(settings))
  check('the production build has the flag off', /^VITE_ZERO=0$/m.test(src('.env.production')))
  const state = src('src/client/zeroState.ts')
  check('the explainer states the browser\'s access-time notes as its limit, plainly (#957)',
    /a limit of the browser and the system, not a setting/.test(state) && /noting when it last opened its saved copy of Technetium's own files and this site's storage/.test(state) &&
    /keeping a compiled copy of Technetium's own public code/.test(state) && /\(Cloudflare\) renewing the pass it gives this browser/.test(state))
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
