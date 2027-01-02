// Purge (operator, 2026-10-03): what it deletes from this browser, and the one
// thing it never does -- delete the encryption keys (ruling the same day:
// "keys only via the reset"). Also the hard refresh's file list, and the words
// purge asks with.
import { readFileSync } from 'node:fs'
import {
  browserPurgePlan,
  executePurge,
  keepsDatabase,
  type PurgeWindow,
} from '../src/client/browserPurge.ts'
import { QUESTION, SURFACES, refreshUrls } from '../src/formant-dock.js'
import { E2EE_OPT_OUT_KEY } from '../src/client/e2eeOptIn.ts'
import { CRYPTO_STORE_PREFIX, cryptoStorePrefixFor } from '../src/client/storeNames.ts'
import { SESSION_END_REASONS, planSessionEnd } from '../src/client/sessionEnd.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

// The names as the SDK actually makes them: the rust crypto store and its
// meta store under our per-device prefix, and the sync cache.
const CRYPTO = `${CRYPTO_STORE_PREFIX}::@saber:41chan.net::ABCDEFGH::matrix-sdk-crypto`
const CRYPTO_META = `${CRYPTO_STORE_PREFIX}::@saber:41chan.net::ABCDEFGH::matrix-sdk-crypto-meta`
const SYNC = 'matrix-js-sdk:matrix-client-sync::@saber:41chan.net'

console.log('== the keys stay; everything else goes')
{
  const plan = browserPurgePlan(
    [CRYPTO, CRYPTO_META, SYNC, 'some-other-db', ''],
    ['matrix-client:session', E2EE_OPT_OUT_KEY, 'net.41chan.room_list_settings', 'net.41chan.avatar_shape'],
  )
  check('the device\'s crypto stores are kept', JSON.stringify(plan.keepDatabases) === JSON.stringify([CRYPTO, CRYPTO_META]), plan.keepDatabases)
  check('the sync cache and every other database are deleted', JSON.stringify(plan.deleteDatabases) === JSON.stringify([SYNC, 'some-other-db']), plan.deleteDatabases)
  // Since 2026-10-05 encryption is ON by default and the switch is an
  // opt-OUT: clearing it can only turn encryption back on, so nothing in
  // local storage is kept any more.
  check('no local-storage entry is kept -- the encryption opt-out goes too', plan.keepLocalKeys.length === 0 && plan.removeLocalKeys.includes(E2EE_OPT_OUT_KEY), plan)
  check('the stored session and every setting are removed',
    plan.removeLocalKeys.length === 4 && plan.removeLocalKeys.includes('matrix-client:session'), plan.removeLocalKeys)
  check('a database that merely mentions crypto further in is not a key store', !keepsDatabase('other::matrix-js-sdk::matrix-sdk-crypto'))
  const cryptoSrc = read('src/client/crypto.ts')
  // The name is built in one place, storeNames.ts, and the client is started
  // with it. The SDK appends its own suffixes; both must still be kept.
  const made = cryptoStorePrefixFor('@a:example.org', 'DEVICE')
  check('the crypto store is created under the same prefix the purge keeps',
    made.startsWith(CRYPTO_STORE_PREFIX + '::') &&
    keepsDatabase(made + '::matrix-sdk-crypto') && keepsDatabase(made + '::matrix-sdk-crypto-meta'), made)
  check('and the client is started with that one name',
    /import \{ cryptoStorePrefixFor \} from '\.\/storeNames'/.test(cryptoSrc) &&
    /cryptoDatabasePrefix: cryptoStorePrefixFor\(userId, deviceId\)/.test(cryptoSrc) &&
    !/const cryptoStorePrefixFor/.test(cryptoSrc))
}

console.log('== running it')
{
  const local = new Map<string, string>([['matrix-client:session', '{}'], [E2EE_OPT_OUT_KEY, '1'], ['net.41chan.x', '1']])
  const deleted: string[] = []
  let sessionCleared = false
  const cachesDeleted: string[] = []
  const win: PurgeWindow = {
    localStorage: {
      get length() { return local.size },
      key: (i: number) => [...local.keys()][i] ?? null,
      removeItem: (k: string) => { local.delete(k) },
    },
    sessionStorage: { clear: () => { sessionCleared = true } },
    indexedDB: { databases: async () => [{ name: CRYPTO }, { name: SYNC }], deleteDatabase: (n: string) => { deleted.push(n) } },
    caches: { keys: async () => ['a'], delete: async (k: string) => { cachesDeleted.push(k); return true } },
  }
  const { failed } = await executePurge(win)
  check('nothing failed', failed.length === 0, failed)
  check('local storage is emptied', local.size === 0, [...local.keys()])
  check('the key store was never asked to be deleted', !deleted.includes(CRYPTO) && deleted.includes(SYNC), deleted)
  check('session storage and caches are cleared', sessionCleared && cachesDeleted.join() === 'a')

  const broken: PurgeWindow = {
    ...win,
    sessionStorage: { clear: () => { throw new Error('denied') } },
    indexedDB: { databases: async () => { throw new Error('no') }, deleteDatabase: () => {} },
  }
  const r = await executePurge(broken)
  check('what could not be cleared is named, not hidden', r.failed.includes('session storage') && r.failed.includes('the list of browser databases'), r.failed)
}

console.log('== no way of ending a session deletes the keys, purge included')
{
  check('purge is a reason', SESSION_END_REASONS.includes('purge'))
  check('and like a logout it drops the sync cache and the stored session',
    planSessionEnd('purge').deleteSyncStore && planSessionEnd('purge').clearStoredSession && planSessionEnd('purge').stopClient)
  check('no reason deletes the crypto store', SESSION_END_REASONS.every((r) => planSessionEnd(r).deleteCryptoStore === false))
}

console.log('== hard refresh, and the question: the dock asks them (formant dock.js, board 1488)')
{
  const urls = refreshUrls('https://tc.41chan.net/', [
    { name: 'https://tc.41chan.net/assets/index-abc.js' },
    { name: 'https://tc.41chan.net.evil.example/x.js' },
    { name: 'https://auth.41chan.net/x' },
    { name: 'https://tc.41chan.net/cdn-cgi/rum' },
  ], 'https://tc.41chan.net')
  check('the page and its own files, nothing from another host', JSON.stringify(urls) === JSON.stringify(['https://tc.41chan.net/', 'https://tc.41chan.net/assets/index-abc.js']), urls)
  check('the operator\'s words, the same on every surface', QUESTION ===
    "Are you sure you want to do this? While we're confident that our services are configured to work properly regardless of the age of your access token, that token itself is unique, and you are performing an irreversible action.")
  const tc = SURFACES.tc as { buttons: string[]; guard?: string; words?: { what?: string }; run: Record<string, { needs: string[] }> }
  check('Tc\'s purge is Tc\'s own (it keeps the keys), and its words say so',
    JSON.stringify(tc.run.purge.needs) === JSON.stringify(['tc.purge']) && /except your encryption\s+keys/.test(tc.words?.what ?? '') && /the reset at the bottom of Manage session/.test(tc.words?.what ?? ''))
  check('every press goes through Tc\'s guard first (Zero)', tc.guard === 'tc.guard')
  const ui = read('src/ui/SiteReset.tsx')
  check('Tc lends purge, the guard, the blocklist and the corner', ["'tc.purge'", "'tc.guard'", "'tc.blocklist.open'", "'tc.blocklist.count'", "'dock.corner.load'", "'dock.corner.save'"].every((k) => ui.includes(k)))
  check('no browser popup asks instead', !/window\.confirm|confirm\(/.test(ui))
  const app = read('src/App.tsx')
  check('signed in, the dock is lent the client and the room', /<SiteReset client=\{client\} roomId=\{selectedRoomId\} \/>/.test(app))
}

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nbrowser purge: all checks passed')
