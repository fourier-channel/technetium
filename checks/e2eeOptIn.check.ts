// Checks for the retired per-browser encryption switch (E2EE_EVERYWHERE
// section 11, P0, 2026-12-01: "The opt-out passphrase retires. A browser
// without crypto reads nothing under this design. Users who set it get a
// one-time notice.").
//
// What must hold now:
//   - Nothing can turn encryption off: no passphrase, no control, and crypto
//     is initialised with no condition in front of it.
//   - A browser that HAD turned it off is told once, and the stored opt-out
//     is removed when they acknowledge it, so it is never said again.
//   - Fails towards silence: a store that throws shows no notice, and nothing
//     it answers can turn encryption off.
// The shared OptInStore / readFlag shape the held features use stays.
import { readFileSync } from 'node:fs'
import * as optIn from '../src/client/e2eeOptIn.ts'
import {
  acknowledgeRetiredOptOut,
  hadOptedOut,
  readFlag,
  RETIRED_OPT_OUT_NOTICE,
  E2EE_OPT_OUT_KEY,
  LEGACY_E2EE_OPT_IN_KEY,
  type OptInStore,
} from '../src/client/e2eeOptIn.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

function fakeStore(initial: string | null = null): OptInStore & { value: string | null } {
  return {
    value: initial,
    read() { return this.value },
    write(v: string) { this.value = v },
    remove() { this.value = null },
  }
}
// A store that throws on everything: private mode, storage disabled, quota.
const hostileStore: OptInStore = {
  read() { throw new Error('denied') },
  write() { throw new Error('denied') },
  remove() { throw new Error('denied') },
}

console.log('== the switch is gone')
{
  const exported = Object.keys(optIn)
  for (const name of ['E2EE_PASSPHRASE', 'passphraseAccepted', 'applyOptOut', 'needsReload', 'readOptOut', 'browserOptOutStore']) {
    check(`${name} is no longer exported`, !exported.includes(name))
  }
  const crypto = read('src/client/crypto.ts')
  check('crypto.ts snapshots no opt-out and has no "enabled" question', !/E2EE_AT_STARTUP|e2eeEnabled|readOptOut|from .\.\/e2eeOptIn/.test(crypto))
  check('no build flag reads either', !/import\.meta\.env\.VITE_E2EE/.test(crypto) && !/e2eeFromBuild/.test(crypto))
  check('.env.production does not pin it off', !/^VITE_E2EE=/m.test(read('.env.production')))
  const ctx = read('src/client/ClientContext.tsx')
  const start = ctx.slice(ctx.indexOf('const startSyncedClient = async'))
  check('crypto is initialised with no condition in front of it', /\n    const up = await initCrypto\(c, setCryptoLoad\)\n/.test(start))
  const ui = read('src/ui/EncryptionOptions.tsx')
  // The only password inputs Settings may hold are the key export's two (the
  // passphrase that seals the exported file, cryptoReset.exportRoomKeyFile).
  // Any other is the old opt-out box coming back.
  const passwordInputs = ui.match(/<input\b[^>]*type="password"[^>]*>/g) ?? []
  check('Settings has no opt-out passphrase box and no off button',
    passwordInputs.every((tag) => /value=\{exportPass2?\}/.test(tag)) &&
      !/Turn encryption off/.test(ui) && !/flipOptOut|optedOut|pendingReload/.test(ui),
    passwordInputs.filter((tag) => !/value=\{exportPass2?\}/.test(tag)))
  check('and hides nothing behind an "enabled" question', !/e2eeEnabled/.test(ui))
  check('incoming verification is not gated on it either', !/e2eeEnabled/.test(read('src/ui/IncomingVerification.tsx')))
  const summary = read('src/ui/encryptionSummary.ts')
  check('the summary has no "turned off" state left to say', !/turned off in this browser/i.test(summary) && !/'off'/.test(summary))
  check('nothing in src imports the old names', ![
    'src/client/crypto.ts', 'src/client/ClientContext.tsx', 'src/ui/EncryptionOptions.tsx', 'src/ui/IncomingVerification.tsx',
  ].some((f) => /applyOptOut|browserOptOutStore|passphraseAccepted|needsReload/.test(read(f))))
}

console.log('\n== the one-time notice')
check('a browser that never opted out is told nothing', !hadOptedOut(fakeStore()))
check('junk is not an opt-out', !hadOptedOut(fakeStore('yes')))
check('a browser that had opted out is told', hadOptedOut(fakeStore('1')))
check('a store that THROWS on read shows no notice', !hadOptedOut(hostileStore))
{
  const s = fakeStore('1')
  check('it is said again until acknowledged', hadOptedOut(s) && hadOptedOut(s))
  acknowledgeRetiredOptOut(s)
  check('acknowledging removes the old opt-out, so it is never said again', s.value === null && !hadOptedOut(s))
}
check('a store that refuses the remove does not throw', (() => { try { acknowledgeRetiredOptOut(hostileStore); return true } catch { return false } })())
check('the notice says it is on, and that the setting is gone',
  /always on/.test(RETIRED_OPT_OUT_NOTICE) && /back on/.test(RETIRED_OPT_OUT_NOTICE) && /removed/.test(RETIRED_OPT_OUT_NOTICE))
check('both old keys are named, and distinct', E2EE_OPT_OUT_KEY === 'net.41chan.e2ee_opt_out' && LEGACY_E2EE_OPT_IN_KEY === 'net.41chan.e2ee_opt_in')
{
  const mod = read('src/client/e2eeOptIn.ts')
  check('acknowledging removes both old keys from the browser',
    /localStorage\.removeItem\(E2EE_OPT_OUT_KEY\)/.test(mod) && /localStorage\.removeItem\(LEGACY_E2EE_OPT_IN_KEY\)/.test(mod))
  check('the browser store never writes', !/setItem/.test(mod))
  const notice = read('src/ui/RetiredOptOutNotice.tsx')
  check('the notice reads once at mount and acknowledges on OK',
    /useState\(\(\) => hadOptedOut\(retiredOptOutStore\)\)/.test(notice) &&
    /onDismiss=\{\(\) => \{ acknowledgeRetiredOptOut\(retiredOptOutStore\); setShow\(false\) \}\}/.test(notice))
  check('it is mounted in the signed-in shell', /<RetiredOptOutNotice \/>/.test(read('src/App.tsx')))
}

console.log('\n== the shared opt-in shape the held features use stays')
check('only the exact string 1 is a flag', readFlag(fakeStore('1')) && !readFlag(fakeStore('true')) && !readFlag(fakeStore()))
check('a store that throws is "not set"', !readFlag(hostileStore))

console.log('\n== the hazards stay')
{
  const ss = read('src/client/slidingSync.ts')
  check('m.room.encryption is still in sliding sync\'s required state', /m\.room\.encryption|EventType\.RoomEncryption/.test(ss))
  check('the one-tab lock is taken before any client is built', (() => {
    const ctx = read('src/client/ClientContext.tsx')
    const start = ctx.slice(ctx.indexOf('const startSyncedClient = async'))
    return start.indexOf('acquireDeviceLock(') > 0 && start.indexOf('acquireDeviceLock(') < start.indexOf('await buildClient(')
  })())
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\ne2ee opt-out retired: all ok')
