// The browser half of the key rescue (keyRescueRun.ts), driven with a model
// of the lock manager, the crypto engine and the crypto API.
//
// The rules a store holding another device's keys is read under, each broken
// on purpose by some version of this code and caught here:
// - the device lock is only ever ASKED for, never stolen: a store a live tab
//   holds is left alone;
// - a busy answer means the store is not opened at all;
// - a lock lost mid-read counts the store as busy, not read;
// - the store is read while its lock is held, and only then;
// - without a connected key backup nothing is opened or imported;
// - a store is marked done only once its keys were read AND imported; a busy
//   or failed store, or a run whose import failed, is looked in again;
// - another account's store in the same browser is never opened;
// - a second start finds the stores already looked in and says so, with what
//   that earlier look brought back, instead of "none here";
// - a better copy of a key held (an earlier first index, which opens older
//   messages) is imported, a worse or equal one is not;
// - the lock is given back after every read: after a read, a failed read and
//   a lost lock, no lock is left held, and Look again finds every store free.
import { rescueWith, type RescueDeps, type RescueEngine } from '../src/client/keyRescueRun.ts'
import { rescueSentence, type RescueOutcome } from '../src/client/keyRescue.ts'
import type { LockManagerLike } from '../src/client/deviceLock.ts'
import { CRYPTO_STORE_PREFIX } from '../src/client/storeNames.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const ME = '@alice:example.org'
const BOB = '@bob:example.org'
// One database per sign-in, as the engine really writes it (no passphrase,
// so no "-meta" database): see checks/keyRescue.check.ts.
const store = (user: string, dev: string) => [
  `${CRYPTO_STORE_PREFIX}::${user}::${dev}::matrix-sdk-crypto`,
]

// A session key as the engine exports it: version 1, the first known index
// as a big-endian u32, then the ratchet and the signing key.
function sessionKey(index: number): string {
  const b = Buffer.alloc(1 + 4 + 128 + 32, 7)
  b[0] = 1
  b.writeUInt32BE(index, 1)
  return b.toString('base64').replace(/=+$/, '')
}
const key = (room: string, session: string, index = 0) =>
  ({ algorithm: 'm.megolm.v1.aes-sha2', room_id: room, session_id: session, sender_key: 'sk', session_key: sessionKey(index), sender_claimed_keys: {} })
type Key = ReturnType<typeof key>

interface World {
  deps: RescueDeps
  opened: string[]
  heldWhileRead: boolean[]
  lockOptions: { ifAvailable?: boolean; steal?: boolean }[]
  imported: Key[][]
  storage: Map<string, string>
  listed: number
  held: Set<string>
}

function world(o: {
  stores: Record<string, Key[]>
  otherStores?: string[]
  have?: Key[]
  backup?: string | null
  busy?: string[]
  failing?: string[]
  stolenDuringRead?: string[]
  noAccount?: string[]
  importFails?: boolean
  storage?: Map<string, string>
}): World {
  const held = new Set<string>()
  const w: World = { deps: undefined as unknown as RescueDeps, opened: [], heldWhileRead: [], lockOptions: [], imported: [], storage: o.storage ?? new Map(), listed: 0, held }
  const thieves = new Map<string, () => void>()
  const locks: LockManagerLike = {
    request(name, options, callback) {
      w.lockOptions.push(options)
      if (options.steal) return Promise.reject(new Error('steal asked'))
      const dev = name.split('::').pop() ?? ''
      // Held already (by another tab, or by a read that never gave it back):
      // ifAvailable answers null at once, as the browser does.
      if ((o.busy ?? []).includes(dev) || held.has(name)) return Promise.resolve(callback(null))
      held.add(name)
      return new Promise((resolve, reject) => {
        thieves.set(dev, () => { held.delete(name); reject(new DOMException('stolen', 'AbortError')) })
        Promise.resolve(callback({ name })).then(() => { held.delete(name); resolve(undefined) })
      })
    },
  }
  const engine: RescueEngine = {
    async exportStore(userId, deviceId) {
      // A failing or stolen store fails only the first time it is opened, so
      // a second look can tell a lock left held from a store that is bad.
      const first = !w.opened.includes(`${userId}/${deviceId}`)
      w.opened.push(`${userId}/${deviceId}`)
      w.heldWhileRead.push([...held].some((n) => n.endsWith(`::${userId}::${deviceId}`)))
      if (first && (o.failing ?? []).includes(deviceId)) throw new Error('unreadable store')
      if (first && (o.stolenDuringRead ?? []).includes(deviceId)) thieves.get(deviceId)?.()
      if ((o.noAccount ?? []).includes(deviceId)) return null
      return JSON.stringify(userId === ME ? (o.stores[deviceId] ?? []) : [key('!bob:x', 'bobsession')])
    },
  }
  w.deps = {
    crypto: {
      getActiveSessionBackupVersion: async () => (o.backup === undefined ? '1' : o.backup),
      exportRoomKeysAsJson: async () => JSON.stringify(o.have ?? []),
      importRoomKeysAsJson: async (json: string) => {
        if (o.importFails) throw new Error('import failed')
        w.imported.push(JSON.parse(json) as Key[])
      },
    },
    userId: ME,
    deviceId: 'CURRENT',
    listDatabases: async () => {
      w.listed++
      return [
        ...store(ME, 'CURRENT'),
        ...Object.keys(o.stores).flatMap((d) => store(ME, d)),
        ...(o.otherStores ?? []).flatMap((d) => store(BOB, d)),
      ]
    },
    locks,
    engine,
    storage: { get: (k) => w.storage.get(k) ?? null, set: (k, v) => { w.storage.set(k, v) } },
    waiting: () => [{ roomId: '!r:x', sessionId: 's1' }, { roomId: '!r:x', sessionId: 's2' }],
  }
  return w
}

const done = (o: RescueOutcome) => (o.kind === 'done' ? o : null)

console.log('\n-- the lock is asked for, never stolen; a busy store is not opened --')
{
  const w = world({ stores: { OLDA: [key('!r:x', 's1')], OLDB: [key('!r:x', 's2')] }, busy: ['OLDB'] })
  const out = done(await rescueWith(w.deps, false))
  check('every lock request asks; none steals', w.lockOptions.length === 2 && w.lockOptions.every((x) => x.ifAvailable === true && !x.steal), w.lockOptions)
  check('the busy store is never opened', !w.opened.includes(`${ME}/OLDB`), w.opened)
  check('the busy store is counted as busy', out?.busy === 1, out)
  check('the store that was free is read', w.opened.includes(`${ME}/OLDA`) && out?.keys === 1, { opened: w.opened, out })
  check('each store is read while its lock is held', w.heldWhileRead.length > 0 && w.heldWhileRead.every(Boolean), w.heldWhileRead)
  const again = done(await rescueWith(w.deps, false))
  check('the busy store is looked in again at the next start', again?.looked === 1 && again.busy === 1, again)
}

console.log('\n-- a lock lost mid-read, a failed store: neither is marked done --')
{
  const w = world({ stores: { LOST: [key('!r:x', 's1')], BAD: [key('!r:x', 's2')], GOOD: [key('!r:x', 's3')] }, stolenDuringRead: ['LOST'], failing: ['BAD'] })
  const out = done(await rescueWith(w.deps, false))
  check('a lock lost mid-read counts as busy', out?.busy === 1, out)
  check('a store that could not be read counts as failed', out?.failed === 1, out)
  check('the lost store\'s keys are not imported', !w.imported.flat().some((k) => k.session_id === 's1'), w.imported)
  const next = world({ stores: { LOST: [key('!r:x', 's1')], BAD: [key('!r:x', 's2')], GOOD: [key('!r:x', 's3')] }, storage: w.storage })
  await rescueWith(next.deps, false)
  check('only the store read is skipped next start; busy and failed are looked in again',
    next.opened.join(',') === `${ME}/BAD,${ME}/LOST`, next.opened)
}

console.log('\n-- an import that fails marks nothing done --')
{
  const w = world({ stores: { OLDA: [key('!r:x', 's1')] }, importFails: true })
  let rejected = false
  try { await rescueWith(w.deps, false) } catch { rejected = true }
  check('the run fails as a whole', rejected)
  check('nothing was recorded as done', w.storage.size === 0, [...w.storage])
}

console.log('\n-- no connected backup: nothing is opened, nothing imported --')
{
  const w = world({ stores: { OLDA: [key('!r:x', 's1')] }, backup: null })
  const out = await rescueWith(w.deps, false)
  check('says no backup', out.kind === 'no-backup', out)
  check('no store is listed, locked or opened', w.listed === 0 && w.lockOptions.length === 0 && w.opened.length === 0, w)
  check('nothing is imported or recorded', w.imported.length === 0 && w.storage.size === 0)
}

console.log('\n-- another account\'s store in this browser is never opened --')
{
  const w = world({ stores: { OLDA: [key('!r:x', 's1')] }, otherStores: ['BOBDEV'] })
  await rescueWith(w.deps, false)
  check('only this account\'s stores are opened', w.opened.length === 1 && w.opened.every((x) => x.startsWith(ME + '/')), w.opened)
  check('no lock is asked for the other account', w.lockOptions.length === 1)
  check('none of its keys are imported', !w.imported.flat().some((k) => k.room_id === '!bob:x'))
}

console.log('\n-- a second start: already looked in, and what that look brought back --')
{
  const w = world({ stores: { OLDA: [key('!r:x', 's1'), key('!r:x', 's2')], OLDB: [key('!q:x', 's1')] } })
  const first = done(await rescueWith(w.deps, false))
  check('first start brings back the keys', first?.keys === 3 && first.messages === 2, first)
  const second = done(await rescueWith(w.deps, false))
  check('second start opens nothing', w.opened.length === 2, w.opened)
  check('second start counts the stores already looked in', second?.looked === 0 && second.already === 2 && second.earlier === 2, second)
  check('second start carries what the earlier look brought back', second?.before === 3, second)
  const text = second ? rescueSentence(second).text : ''
  check('second start does not say there are none here', !/No earlier sign-ins/.test(text), text)
  check('second start says they were already looked in, and the count', /already looked in/.test(text) && /3 message keys/.test(text), text)
  // "Look again" reads them once more: the keys are held now, so nothing new.
  const w2 = world({ stores: { OLDA: [key('!r:x', 's1'), key('!r:x', 's2')], OLDB: [key('!q:x', 's1')] }, have: [key('!r:x', 's1'), key('!r:x', 's2'), key('!q:x', 's1')], storage: w.storage })
  const again = done(await rescueWith(w2.deps, true))
  check('look again reads every store', again?.looked === 2 && w2.opened.length === 2, again)
  check('look again finds nothing new and imports nothing', again?.keys === 0 && w2.imported.length === 0, again)
  const againText = again ? rescueSentence(again).text : ''
  check('look again says nothing new came back', /no message keys came back that this sign-in did not already have/.test(againText), againText)
  check('the total brought back is not lost by a look that found nothing', done(await rescueWith(w2.deps, false))?.before === 3)
}

console.log('\n-- a better copy of a held key is taken; a worse or equal one is not --')
{
  const w = world({
    stores: { OLDA: [key('!r:x', 'better', 0), key('!r:x', 'worse', 50), key('!r:x', 'equal', 5)] },
    have: [key('!r:x', 'better', 40), key('!r:x', 'worse', 10), key('!r:x', 'equal', 5)],
  })
  const out = done(await rescueWith(w.deps, false))
  const got = w.imported.flat().map((k) => k.session_id)
  check('the copy with the earlier first index is imported', got.includes('better'), got)
  check('a copy with a later first index is not', !got.includes('worse'), got)
  check('an equal copy is not', !got.includes('equal'), got)
  check('counted as one key come back', out?.keys === 1, out)
  const two = world({ stores: { OLDA: [key('!r:x', 'dup', 30)], OLDB: [key('!r:x', 'dup', 3)] } })
  await rescueWith(two.deps, false)
  const dup = two.imported.flat().filter((k) => k.session_id === 'dup')
  check('two stores with the same key: the earlier index wins, once', dup.length === 1 && dup[0].session_key === sessionKey(3), dup)
}

console.log('\n-- the lock is given back after a read, a failed read and a lost lock --')
{
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const stores = { READ: [key('!r:x', 's1')], BAD: [key('!r:x', 's2')], LOST: [key('!r:x', 's3')] }
  const w = world({ stores, failing: ['BAD'], stolenDuringRead: ['LOST'] })
  const out = done(await rescueWith(w.deps, false))
  await settle()
  check('the three cases ran: one read, one failed, one lost', out?.keys === 1 && out.failed === 1 && out.busy === 1, out)
  check('no lock is left held after the run', w.held.size === 0, [...w.held])
  const again = done(await rescueWith(w.deps, true))
  await settle()
  check('look again finds every store free, none busy', again?.busy === 0 && again.looked === 3, again)
  check('and still leaves no lock held', w.held.size === 0, [...w.held])
}

console.log('\n-- a store with no account is read as empty, never as a failure --')
{
  const w = world({ stores: { EMPTY: [key('!r:x', 'never')], OLD: [key('!r:x', 's1')] }, noAccount: ['EMPTY'] })
  const out = done(await rescueWith(w.deps, false))
  check('the store with keys still gives them', out?.keys === 1 && w.imported.flat().every((k) => k.session_id === 's1'), [out, w.imported])
  check('the empty store is not counted failed or busy', out?.failed === 0 && out.busy === 0 && out.looked === 2, out)
  check('and it is looked in under its lock like any other', w.heldWhileRead.every(Boolean) && w.opened.includes(`${ME}/EMPTY`), w)
  const again = done(await rescueWith(w.deps, false))
  check('a second start does not look in it again', again?.looked === 0 && again.already === 2, again)
}

if (failures) { console.log(`\n${failures} FAIL`); process.exit(1) }
