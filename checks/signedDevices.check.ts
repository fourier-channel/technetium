// Checks for N10 (E2EE_EVERYWHERE, section 11 P0, 2026-12-01): signed devices
// only, and a blocking warning when a contact's identity changes. Held: off in
// production builds, on in dev, opt-in per browser (signedDevices.ts).
import { readFileSync } from 'node:fs'
import {
  acceptanceFor, firstProblem, identityProblem, identityWarningCopy, signedDevicesEnabledFrom,
  SIGNED_DEVICES_OPT_IN_KEY, type ContactProblem, type IdentityFacts,
} from '../src/client/signedDevices.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const store = (v: string | null) => ({ read: () => v })
const throwing = { read: (): string | null => { throw new Error('blocked') } }

console.log('== held: the flag')
check('production build, no opt-in: off', !signedDevicesEnabledFrom({ flag: undefined, dev: false }, store(null)))
check('build flag "1": on', signedDevicesEnabledFrom({ flag: '1', dev: false }, null))
for (const f of ['true', 'yes', '0', '', ' 1', 1, true]) {
  check(`build flag ${JSON.stringify(f)} is not "1": off`, !signedDevicesEnabledFrom({ flag: f, dev: false }, null))
}
check('dev: on', signedDevicesEnabledFrom({ dev: true }, null))
check('dev must be exactly true', !signedDevicesEnabledFrom({ dev: 'true' }, null))
check('opt-in "1": on', signedDevicesEnabledFrom({}, store('1')))
check('opt-in anything else: off', !signedDevicesEnabledFrom({}, store('yes')))
check('a store that throws: off', !signedDevicesEnabledFrom({}, throwing))
check('its own key, not another feature\'s', SIGNED_DEVICES_OPT_IN_KEY === 'net.41chan.signed_devices_opt_in')

console.log('\n== which identity needs accepting, over the whole input space')
{
  let all = true
  for (let i = 0; i < 16; i++) {
    const f: IdentityFacts = { known: !!(i & 1), needsUserApproval: !!(i & 2), verified: !!(i & 4), wasVerified: !!(i & 8) }
    const want = !f.known ? 'none' : f.wasVerified && !f.verified ? 'was-verified' : f.needsUserApproval ? 'changed' : 'none'
    if (identityProblem(f) !== want) { all = false; console.log('   at', f, identityProblem(f), 'want', want) }
  }
  check('16 cases: unknown never warns; a lost verification wins; else a change warns', all)
}
check('a verified, unchanged contact: none', identityProblem({ known: true, needsUserApproval: false, verified: true, wasVerified: true }) === 'none')
check('a contact whose identity changed: warned', identityProblem({ known: true, needsUserApproval: true, verified: false, wasVerified: false }) === 'changed')
check('a contact we verified whose identity changed: warned, the strong case',
  identityProblem({ known: true, needsUserApproval: true, verified: false, wasVerified: true }) === 'was-verified')
check('a change is answered by pinning', acceptanceFor('changed') === 'pin')
check('a lost verification is answered by withdrawing it', acceptanceFor('was-verified') === 'withdraw')

console.log('\n== one at a time, strongest first, stable order')
{
  const a: ContactProblem = { userId: '@a:x', name: 'A', problem: 'changed' }
  const b: ContactProblem = { userId: '@b:x', name: 'B', problem: 'was-verified' }
  const c: ContactProblem = { userId: '@c:x', name: 'C', problem: 'was-verified' }
  check('nobody: nothing to show', firstProblem([]) === null)
  check('a lost verification comes before a change', firstProblem([a, b])?.userId === '@b:x')
  check('then by user id, whatever order they arrived in', firstProblem([c, a, b])?.userId === '@b:x' && firstProblem([b, c])?.userId === '@b:x')
  const input = [c, a, b]
  firstProblem(input)
  check('the caller\'s list is left as it was', input[0] === c && input[1] === a && input[2] === b)
  const one = identityWarningCopy(a, 0)
  check('the warning names the person and says to check another way', one.text.includes('A\'s identity has changed') && /some other way/.test(one.text))
  check('and says nothing about others when there are none', !/more (person|people)/.test(one.text))
  check('others are counted', identityWarningCopy(b, 2).text.includes('2 more people') && identityWarningCopy(b, 1).text.includes('1 more person'))
  check('the lost verification says nothing can be sent until accepted', /Nothing can be sent here until you accept/.test(identityWarningCopy(b, 0).text))
  check('the buttons say what they do', identityWarningCopy(b, 0).button === 'Accept the new identity' && identityWarningCopy(a, 0).button === 'I understand, carry on')
}

console.log('\n== wiring')
{
  const crypto = read('src/client/crypto.ts')
  check('the isolation mode is signed devices only, and only when asked',
    /if \(!signedOnly\) return false/.test(crypto) && /crypto\.setDeviceIsolationMode\(new OnlySignedDevicesIsolationMode\(\)\)/.test(crypto))
  const ctx = read('src/client/ClientContext.tsx')
  check('it is set once crypto is up, before identity work and before the first sync',
    /if \(up\) \{\n\s+applyDeviceIsolation\(c, signedDevicesEnabled\(\)\)\n\s+await settleIdentity\(c\)/.test(ctx) &&
    ctx.indexOf('applyDeviceIsolation(c,') < ctx.indexOf('await startAndWaitForSync(c)'))
  const comp = read('src/ui/Composer.tsx')
  check('the composer asks, under the same flag',
    /useIdentityProblems\(client, room, signedDevicesEnabled\(\)\)/.test(comp))
  check('and while anyone needs accepting, the warning stands where the composer was',
    /if \(client && identityProblems\.length > 0\) return <IdentityWarning client=\{client\} problems=\{identityProblems\} \/>\n\s+return <ComposerBody/.test(comp))
  check('the hook is called before any early return (rules of hooks)',
    comp.indexOf('useIdentityProblems(client') < comp.indexOf('if (!allowed)'))
  const hook = read('src/client/useIdentityProblems.ts')
  check('it re-reads when trust changes, and when members do',
    /client\.on\(CryptoEvent\.UserTrustStatusChanged, kick\)/.test(hook) && /client\.on\(RoomStateEvent\.Members, kick\)/.test(hook))
  check('and goes quiet when the flag is off', /return enabled \? problems : \[\]/.test(hook) && /if \(!client \|\| !enabled\) return/.test(hook))
  check('a failed read is reported, not swallowed (G-tc05)', /reportIgnored\('identity: read status', err\)/.test(hook))
  const warn = read('src/ui/IdentityWarning.tsx')
  check('accepting calls the SDK for the case: withdraw or pin',
    /if \(acceptanceFor\(p\.problem\) === 'withdraw'\) await crypto\.withdrawVerificationRequirement\(p\.userId\)\n\s+else await crypto\.pinCurrentUserIdentity\(p\.userId\)/.test(warn))
  check('the warning does not take itself down; the SDK\'s answer does', !/setProblems|onAccepted|setHidden/.test(warn))
  check('a failed accept is reported and said', /reportIgnored\('identity: accept', err\)/.test(warn) && /setFailed\('That did not go through/.test(warn))
  const settings = read('src/ui/SettingsDialog.tsx')
  check('opt-in lives under Unfinished features', /signedDevicesOptInStore\.write\('1'\)/.test(settings) && settings.indexOf('Signed devices only is not finished') > settings.indexOf("tab === 'features'"))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nsigned devices: all ok')
