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
  firstKnownIndex,
  heldIndex,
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
// One database per sign-in, as the engine really writes it: Tc passes no
// store passphrase, so there is no "-meta" database beside it. Read off a real
// Firefox profile by tools/probe/key-rescue-live.mjs (KR_DIAG); an earlier
// model of two databases per store passed here while the rescue matched
// nothing in a real browser.
const store = (user: string, dev: string) => [
  `${CRYPTO_STORE_PREFIX}::${user}::${dev}::matrix-sdk-crypto`,
]

console.log('\n-- only this account, never this device --')
{
  const names = [
    ...store(ME, 'OLDONE'),
    ...store(ME, 'CURRENT'),
    ...store(ME, 'OLDTWO'),
    ...store('@bob:example.org', 'BOBDEV'),
    ...store('@alice:example.org.evil', 'LOOKALIKE'),
    `${CRYPTO_STORE_PREFIX}::${ME}::METAONLY::matrix-sdk-crypto-meta`,
    `matrix-js-sdk:matrix-client-sync::${ME}`,
    'matrix-js-sdk:riverside-sync',
    'tc-qq-browse',
  ]
  check('lists the earlier devices, sorted', same(earlierDevicesInBrowser(names, ME, 'CURRENT'), ['OLDONE', 'OLDTWO']),
    earlierDevicesInBrowser(names, ME, 'CURRENT'))
  check('another account is never a candidate', !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('BOBDEV'))
  check('a user id that only starts the same is not this account',
    !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('LOOKALIKE'))
  check('a passphrase store\'s meta database alone is not a store',
    !earlierDevicesInBrowser(names, ME, 'CURRENT').includes('METAONLY'))
  check('the names a real Firefox profile holds list the earlier sign-in',
    same(earlierDevicesInBrowser([
      `${CRYPTO_STORE_PREFIX}::@kralice1:probe.test::mainA1::matrix-sdk-crypto`,
      `${CRYPTO_STORE_PREFIX}::@kralice1:probe.test::mainA2::matrix-sdk-crypto`,
      `${CRYPTO_STORE_PREFIX}::@krbob1:probe.test::mainB1::matrix-sdk-crypto`,
      'matrix-js-sdk:matrix-client-sync::@kralice1:probe.test',
    ], '@kralice1:probe.test', 'mainA2'), ['mainA1']))
  check('a store that also has a meta database still counts once',
    same(earlierDevicesInBrowser([...store(ME, 'OLDONE'), `${CRYPTO_STORE_PREFIX}::${ME}::OLDONE::matrix-sdk-crypto-meta`], ME, 'CURRENT'), ['OLDONE']))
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
  const sk = (index: number) => {
    const b = Buffer.alloc(165, 9)
    b[0] = 1
    b.writeUInt32BE(index, 1)
    return b.toString('base64').replace(/=+$/, '')
  }
  const k = (room: string, session: string, index = 0) => ({ room_id: room, session_id: session, algorithm: 'm.megolm.v1.aes-sha2', session_key: sk(index) })
  const exported = [k('!r:x', 's1'), k('!r:x', 's2'), k('!q:x', 's1')]
  const have = heldIndex([k('!r:x', 's1')])
  const fresh = freshKeys(exported, have)
  check('a key already held is not imported again', same(fresh.map((f) => f.session_id + f.room_id), ['s2!r:x', 's1!q:x']))
  check('the same session id in another room is a different key', fresh.some((f) => f.room_id === '!q:x'))
  check('a key seen twice across stores is imported once',
    freshKeys([k('!r:x', 's2'), k('!r:x', 's2')], new Map()).length === 1)
  check('the first known index is read from the session key', firstKnownIndex(sk(0)) === 0 && firstKnownIndex(sk(70000)) === 70000)
  check('a padded session key reads the same', firstKnownIndex(sk(12) + '=') === 12 || firstKnownIndex(Buffer.from(Buffer.from(sk(12), 'base64')).toString('base64')) === 12)
  check('a session key of another version has no index', firstKnownIndex(Buffer.from([2, 0, 0, 0, 1, 5, 5, 5]).toString('base64')) === null)
  check('garbage has no index', firstKnownIndex('') === null && firstKnownIndex('!!!!!!!!') === null && firstKnownIndex(3) === null)
  const better = freshKeys([k('!r:x', 's1', 0)], heldIndex([k('!r:x', 's1', 9)]))
  check('a held key with a later first index is replaced by the earlier copy', better.length === 1 && firstKnownIndex(better[0].session_key) === 0, better)
  check('a held key with an earlier or equal index is kept',
    freshKeys([k('!r:x', 's1', 9), k('!r:x', 's2', 4)], heldIndex([k('!r:x', 's1', 2), k('!r:x', 's2', 4)])).length === 0)
  check('a held key whose index cannot be read is not replaced (nothing to compare)',
    freshKeys([k('!r:x', 's1', 0)], new Map([[sessionRef('!r:x', 's1'), null]])).length === 0)
  const twice = freshKeys([k('!r:x', 's7', 8), k('!r:x', 's7', 1), k('!r:x', 's7', 4)], new Map())
  check('the same key from several stores: the earliest index, once', twice.length === 1 && firstKnownIndex(twice[0].session_key) === 1, twice)
  check('held copies of one key: the best counts', heldIndex([k('!r:x', 's1', 9), k('!r:x', 's1', 3)]).get(sessionRef('!r:x', 's1')) === 3)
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
  const rt = parseDone(serialiseDone({ devices: new Set(['B', 'A']), keys: 7 }))
  check('round trip', same([...rt.devices].sort(), ['A', 'B']) && rt.keys === 7, rt)
  check('nothing stored is nothing done', parseDone(null).devices.size === 0 && parseDone(null).keys === 0)
  check('garbage stored is nothing done', parseDone('{oops').devices.size === 0 && parseDone('"x"').devices.size === 0)
  check('non-string entries are dropped', same([...parseDone('{"devices":["A",3,null],"keys":1}').devices], ['A']))
  check('a list without a count keeps the devices and says the count is unknown',
    same([...parseDone('["A"]').devices], ['A']) && parseDone('["A"]').keys === null)
  check('a count that is not a whole number is unknown', parseDone('{"devices":["A"],"keys":-1}').keys === null && parseDone('{"devices":["A"],"keys":1.5}').keys === null)
}

console.log('\n-- the sentence says how many, or none, and why a store was left --')
{
  type Done = { earlier: number; already: number; before: number | null; looked: number; busy: number; failed: number; keys: number; messages: number }
  const done = (o: Partial<Done>) =>
    rescueSentence({ kind: 'done', earlier: (o.looked ?? 0) + (o.already ?? 0), already: 0, before: 0, looked: 0, busy: 0, failed: 0, keys: 0, messages: 0, ...o })
  const nothing = done({})
  check('no earlier sign-ins: says so', /No earlier sign-ins of yours have left keys in this browser/.test(nothing.text), nothing)
  check('storage belongs to one address, and the words say so', /at this address/.test(nothing.text), nothing)
  const already = done({ already: 2, before: 5 })
  check('all already looked in: says so, not "none here"', /already looked in/.test(already.text) && !/No earlier sign-ins/.test(already.text), already)
  check('all already looked in: says what that look brought back', /5 message keys/.test(already.text), already)
  check('all already looked in: says how to read them again', /Look again/.test(already.text), already)
  const alreadyNone = done({ already: 1, before: 0 })
  check('already looked in and that brought back none: says none', /1 earlier sign-in/.test(alreadyNone.text) && /no message keys/.test(alreadyNone.text), alreadyNone)
  const unknown = done({ already: 1, before: null })
  check('a count not recorded is said to be unknown, not zero', /not recorded/.test(unknown.text) && !/no message keys/.test(unknown.text), unknown)
  const mixed = done({ looked: 1, already: 1, keys: 2, messages: 1, before: 4 })
  check('a new store and an old one: both said', /2 message keys came back/.test(mixed.text) && /already looked in/.test(mixed.text), mixed)
  for (const o of [rescueSentence({ kind: 'no-backup' }), rescueSentence({ kind: 'failed' }), rescueSentence({ kind: 'unsupported', why: 'x.' }), done({ looked: 2 }), done({ looked: 1, keys: 1, messages: 1 }), already]) {
    check('every sentence names this address: ' + o.text.slice(0, 40), /at this address/.test(o.text), o)
  }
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
