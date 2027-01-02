// Checks for the rescue of room keys left in this browser by the same
// account's earlier sign-ins (#4874 part 1).
//
// What must hold, because the rescue reads stores holding another device's
// keys: only this account's stores are candidates (never another account's,
// never a name that merely starts the same way), only complete stores (both
// databases the SDK writes), never the current device; the keys imported are
// only those the current device lacks; and the sentence says plainly how many
// came back, or that none did, and why a store was left alone.
import {
  countOpened,
  doneDevicesKey,
  earlierDevicesInBrowser,
  freshKeys,
  parseDone,
  parseExportedKeys,
  rescueSentence,
  serialiseDone,
  sessionRef,
} from '../src/client/keyRescue.ts'
import { createRequire } from 'node:module'
import { realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { CRYPTO_STORE_PREFIX } from '../src/client/storeNames.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const ME = '@alice:example.org'
const store = (user: string, dev: string) => [
  `${CRYPTO_STORE_PREFIX}::${user}::${dev}::matrix-sdk-crypto`,
  `${CRYPTO_STORE_PREFIX}::${user}::${dev}::matrix-sdk-crypto-meta`,
]

console.log('\n-- only this account, only complete stores, never this device --')
{
  const names = [
    ...store(ME, 'OLDONE'),
    ...store(ME, 'CURRENT'),
    ...store(ME, 'OLDTWO'),
    ...store('@bob:example.org', 'BOBDEV'),
    ...store('@alice:example.org.evil', 'LOOKALIKE'),
    `${CRYPTO_STORE_PREFIX}::${ME}::HALF::matrix-sdk-crypto`,
    'matrix-js-sdk:riverside-sync',
    'tc-qq-browse',
  ]
  check('lists the earlier devices, sorted', same(earlierDevicesInBrowser(names, ME, 'CURRENT'), ['OLDONE', 'OLDTWO']),
    earlierDevicesInBrowser(names, ME, 'CURRENT'))
  check('another account is never a candidate', !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('BOBDEV'))
  check('a user id that only starts the same is not this account',
    !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('LOOKALIKE'))
  check('a store with only one of its two databases is left alone',
    !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('HALF'))
  check('the current device is never a candidate', !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('CURRENT'))
  check('a device id carrying :: is refused (it would name another store)',
    same(earlierDevicesInBrowser(store(ME, 'A::B'), ME, 'CURRENT'), []))
  check('a device id with odd characters is refused',
    same(earlierDevicesInBrowser(store(ME, 'A B'), ME, 'CURRENT'), []))
  check('a name listed twice counts once',
    same(earlierDevicesInBrowser([...store(ME, 'OLDONE'), ...store(ME, 'OLDONE')], ME, 'CURRENT'), ['OLDONE']))
  check('nothing listed, nothing found', same(earlierDevicesInBrowser([], ME, 'CURRENT'), []))
}

console.log('\n-- only the keys this device lacks --')
{
  const k = (room: string, session: string) => ({ room_id: room, session_id: session, algorithm: 'm.megolm.v1.aes-sha2', session_key: 'x' })
  const exported = [k('!r:x', 's1'), k('!r:x', 's2'), k('!q:x', 's1')]
  const have = new Set([sessionRef('!r:x', 's1')])
  const fresh = freshKeys(exported, have)
  check('a key already held is not imported again', same(fresh.map((f) => f.session_id + f.room_id), ['s2!r:x', 's1!q:x']))
  check('the same session id in another room is a different key', fresh.some((f) => f.room_id === '!q:x'))
  check('a key seen twice across stores is imported once',
    freshKeys([k('!r:x', 's2'), k('!r:x', 's2')], new Set()).length === 1)
  check('sessionRef keeps room and session apart', sessionRef('!a:x', 'b') !== sessionRef('!a:xb', ''))
  check('the export parses', parseExportedKeys(JSON.stringify(exported)).length === 3)
  let threw = false
  try { parseExportedKeys('{"not":"a list"}') } catch { threw = true }
  check('an export that is not a list is an error, not zero keys', threw)
  threw = false
  try { parseExportedKeys(JSON.stringify([{ room_id: 1, session_id: 's' }])) } catch { threw = true }
  check('an entry without string ids is an error', threw)
}

console.log('\n-- messages opened are counted, not guessed --')
{
  const fresh = new Set([sessionRef('!r:x', 's2')])
  const waiting = [
    { roomId: '!r:x', sessionId: 's2' },
    { roomId: '!r:x', sessionId: 's2' },
    { roomId: '!r:x', sessionId: 's9' },
    { roomId: '!q:x', sessionId: 's2' },
  ]
  check('counts each waiting message whose key came back', countOpened(waiting, fresh) === 2)
  check('no keys, no messages', countOpened(waiting, new Set()) === 0)
}

console.log('\n-- what was read is remembered per account and device --')
{
  check('the key names account and device', doneDevicesKey(ME, 'CURRENT').includes(ME) && doneDevicesKey(ME, 'CURRENT').includes('CURRENT'))
  check('another device of this account has its own record', doneDevicesKey(ME, 'A') !== doneDevicesKey(ME, 'B'))
  check('round trip', same([...parseDone(serialiseDone(new Set(['B', 'A'])))].sort(), ['A', 'B']))
  check('nothing stored is nothing done', parseDone(null).size === 0)
  check('garbage stored is nothing done', parseDone('{oops').size === 0 && parseDone('"x"').size === 0)
  check('non-string entries are dropped', same([...parseDone('["A",3,null]')], ['A']))
}

console.log('\n-- the sentence says how many, or none, and why a store was left --')
{
  const done = (o: Partial<{ looked: number; busy: number; failed: number; keys: number; messages: number }>) =>
    rescueSentence({ kind: 'done', looked: 0, busy: 0, failed: 0, keys: 0, messages: 0, ...o })
  const nothing = done({})
  check('no earlier sign-ins: says so', /No earlier sign-ins of yours have left keys in this browser/.test(nothing.text), nothing)
  const none = done({ looked: 2 })
  check('looked and found none: says none came back', /no message keys came back|None of them/i.test(none.text) && /2 earlier sign-ins/.test(none.text), none)
  const some = done({ looked: 1, keys: 3, messages: 2 })
  check('keys came back: how many keys', /3 message keys came back/.test(some.text), some)
  check('keys came back: how many messages it opened', /opening 2 messages/.test(some.text), some)
  check('keys came back: says they go to the backup', /saved to your key backup/.test(some.text), some)
  check('keys came back: good tone', some.tone === 'good')
  const one = done({ looked: 1, keys: 1, messages: 1 })
  check('singular key', /1 message key came back/.test(one.text) && /opening 1 message /.test(one.text + ' '), one)
  const zeroMsgs = done({ looked: 1, keys: 4, messages: 0 })
  check('keys for messages not on screen: says so, not "opening 0"', !/opening 0/.test(zeroMsgs.text) && /4 message keys/.test(zeroMsgs.text), zeroMsgs)
  const busy = done({ looked: 1, busy: 1 })
  check('a busy store: says it is open in another tab and what to do', /open in another tab/.test(busy.text) && /look again/i.test(busy.text), busy)
  check('a busy store is not good news', busy.tone !== 'good')
  const failed = done({ looked: 2, failed: 1 })
  check('a failed store: says it could not be read', /could not be read/.test(failed.text), failed)
  check('a failed store is a warning', failed.tone === 'warn')
  const nb = rescueSentence({ kind: 'no-backup' })
  check('no backup: says why nothing was looked for', /backup/i.test(nb.text) && nb.tone !== 'good', nb)
  const whole = rescueSentence({ kind: 'failed' })
  check('a run that failed as a whole says so, as a warning, without a count', whole.tone === 'warn' && /Could not look/.test(whole.text) && !/\d/.test(whole.text), whole)
  const un = rescueSentence({ kind: 'unsupported', why: 'This browser cannot tell whether another tab holds a sign-in.' })
  check('unsupported: carries the reason', /another tab holds a sign-in/.test(un.text), un)
}

{
  console.log('the crypto engine keyRescueRun imports is the SDK\'s own copy')
  // keyRescueRun.ts imports @matrix-org/matrix-sdk-crypto-wasm to open an
  // ended sign-in's store. It is never pinned directly (DEPENDENCIES.md): if
  // the SDK ever resolved a different copy, the rescue would read stores with
  // an engine the SDK did not write them with.
  const fromApp = createRequire(import.meta.url)
  const sdkDir = dirname(fromApp.resolve('matrix-js-sdk/package.json'))
  const fromSdk = createRequire(sdkDir + '/')
  const name = '@matrix-org/matrix-sdk-crypto-wasm'
  const a = realpathSync(fromApp.resolve(name))
  const b = realpathSync(fromSdk.resolve(name))
  check('one copy, resolved the same from the app and from the SDK', a === b, { a, b })
}

if (failures) { console.log(`\n${failures} FAIL`); process.exit(1) }
