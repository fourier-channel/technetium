// Checks for the key backup lookup behind an unreadable message (#4874).
//
// The SDK never says "the backup answered and it has no such key", so the
// client asks the backup itself, once per key, and the row shows what the
// backup said. Three things must hold: the answer is read correctly (only a
// real M_NOT_FOUND is "absent"; anything else is "could not check"), each key
// is asked about once however many rows show it, and a failed lookup is asked
// again later while an answered one is not.
import { readFileSync } from 'node:fs'
import {
  createLookupStore,
  lookupVerdict,
  type LookupAnswer,
} from '../src/client/backupKeyLookup.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

console.log('\n-- the answer is read, not guessed --')
{
  check('a key returned is found', lookupVerdict({ ok: true }) === 'found')
  check('404 M_NOT_FOUND is absent', lookupVerdict({ ok: false, httpStatus: 404, errcode: 'M_NOT_FOUND' }) === 'absent')
  check('404 with another errcode is failed', lookupVerdict({ ok: false, httpStatus: 404, errcode: 'M_UNRECOGNIZED' }) === 'failed')
  check('404 with no errcode is failed (a proxy, not the homeserver)', lookupVerdict({ ok: false, httpStatus: 404 }) === 'failed')
  check('M_NOT_FOUND without a 404 is failed', lookupVerdict({ ok: false, httpStatus: 500, errcode: 'M_NOT_FOUND' }) === 'failed')
  check('a server error is failed', lookupVerdict({ ok: false, httpStatus: 502 }) === 'failed')
  check('a refusal is failed', lookupVerdict({ ok: false, httpStatus: 403, errcode: 'M_FORBIDDEN' }) === 'failed')
  check('no answer at all is failed', lookupVerdict({ ok: false }) === 'failed')
}

console.log('\n-- each key is asked about once --')
{
  let clock = 1000
  const calls: string[] = []
  const answers = new Map<string, LookupAnswer | 'throw'>()
  const store = createLookupStore(async (room, session) => {
    calls.push(room + '|' + session)
    const a = answers.get(session) ?? { ok: false }
    if (a === 'throw') throw new Error('network down')
    return a
  }, () => clock, 60_000)
  let notes = 0
  const unsub = store.subscribe(() => { notes++ })

  answers.set('s1', { ok: false, httpStatus: 404, errcode: 'M_NOT_FOUND' })
  check('nothing is known before anyone asks', store.state('!r', 's1') === undefined)
  store.ensure('!r', 's1')
  store.ensure('!r', 's1')
  store.ensure('!r', 's1')
  check('while in flight it is running', store.state('!r', 's1') === 'running')
  check('three rows, one request', calls.length === 1, calls)
  await tick()
  check('the answer lands as absent', store.state('!r', 's1') === 'absent')
  check('subscribers heard both changes', notes >= 2, notes)
  clock += 10 * 60_000
  store.ensure('!r', 's1')
  check('an answered key is never asked again', calls.length === 1, calls)

  // The same session id in another room is another key.
  store.ensure('!other', 's1')
  check('the room is part of the key', calls.length === 2, calls)
  await tick()

  answers.set('s2', 'throw')
  store.ensure('!r', 's2')
  await tick()
  check('a thrown request is failed, not running', store.state('!r', 's2') === 'failed')
  store.ensure('!r', 's2')
  check('a failed key is not re-asked at once', calls.length === 3, calls)
  clock += 60_001
  answers.set('s2', { ok: true })
  store.ensure('!r', 's2')
  check('a failed key is re-asked after the interval', calls.length === 4, calls)
  check('and shows running again meanwhile', store.state('!r', 's2') === 'running')
  await tick()
  check('and then the new answer', store.state('!r', 's2') === 'found')

  unsub()
  const before = notes
  store.ensure('!r', 's3')
  await tick()
  check('an unsubscribed listener hears nothing', notes === before)
}

console.log('\n-- the row reads the lookup (wiring) --')
{
  // The pure parts above are worth nothing if the row never asks. The row's
  // words come from one place, UnreadableBody, and it hands the lookup in.
  const row = readFileSync('src/ui/UnreadableBody.tsx', 'utf8')
  check('the row asks the backup', row.includes('useBackupKeyLookup(client, event)'))
  check('the row passes the answer to the words',
    row.includes('explainUnreadable(event.decryptionFailureReason, !!client?.getCrypto(), backup, rescue.running)'))
  check('the row passes whether earlier sign-ins are being looked in',
    row.includes('useKeyRescue(client)'))
  const timeline = readFileSync('src/ui/Timeline.tsx', 'utf8')
  check('the timeline renders an unreadable row through it', timeline.includes('<UnreadableBody '))
  check('the timeline has no second copy of the words', !timeline.includes('explainUnreadable('))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nALL CHECKS PASSED')
