// Checks for how an unreadable message explains itself.
//
// Two failures are guarded here, and the second is the one that bit.
//
// A padlock that never explains itself is D-tp16 unapplied: an unreadable
// message and a lost message look identical from where the user sits, so a
// reason the user can act on has to be distinguishable from one they cannot.
//
// And the taxonomy has to stay level with the SDK. A future version adding a
// failure code would otherwise land silently in the unknown bucket, which is
// honest but useless -- so the enum is read from the installed SDK and
// compared, per D-tc01.
import { readFileSync } from 'node:fs'
import {
  explainDecryptionFailure,
  explainUnreadable,
  isDecryptionPending,
  knownFailureCodes,
  type DecryptionOutlook,
} from '../src/client/decryptionState.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('\n-- the taxonomy covers every code the SDK can produce (D-tc01) --')
{
  // Read the enum out of the installed SDK rather than restating it here: a
  // list maintained by hand in two places is a list that disagrees with itself
  // by the next minor version.
  const dts = readFileSync('node_modules/matrix-js-sdk/lib/crypto-api/index.d.ts', 'utf8')
  const block = dts.match(/export declare enum DecryptionFailureCode \{([\s\S]*?)\n\}/)
  check('the SDK still declares DecryptionFailureCode', !!block)

  const sdkCodes = [...(block?.[1] ?? '').matchAll(/^\s+([A-Z0-9_]+)\s*=/gm)].map((m) => m[1])
  check('the enum parsed to something', sdkCodes.length > 5, sdkCodes.length)

  const known = new Set(knownFailureCodes())
  const missing = sdkCodes.filter((c) => !known.has(c))
  check('every SDK failure code has an explanation', missing.length === 0, missing)

  const stale = knownFailureCodes().filter((c) => !sdkCodes.includes(c))
  check('no explanation refers to a code the SDK no longer has', stale.length === 0, stale)
}

console.log('\n-- fixable and unfixable are never confused --')
{
  // THE distinction. One of these is thirty seconds of work; the other is
  // permanent. They arrive as the same padlock.
  check('an unverified device is actionable',
    explainDecryptionFailure('MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE').outlook === 'actionable')
  check('a deliberate withhold is permanent, not actionable',
    explainDecryptionFailure('MEGOLM_KEY_WITHHELD').outlook === 'permanent')
  check('history with no backup is permanent',
    explainDecryptionFailure('HISTORICAL_MESSAGE_NO_KEY_BACKUP').outlook === 'permanent')
  // The difference between these two is the whole value of the file: same
  // situation, except one has a backup to restore from.
  check('history WITH an unconfigured backup is actionable',
    explainDecryptionFailure('HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED').outlook === 'actionable')
  check('a working backup is pending, not actionable',
    explainDecryptionFailure('HISTORICAL_MESSAGE_WORKING_BACKUP').outlook === 'pending')
  check('missing keys are pending',
    explainDecryptionFailure('MEGOLM_UNKNOWN_INBOUND_SESSION_ID').outlook === 'pending')
}

console.log('\n-- an unknown reason is never dressed up as a known one --')
{
  // A code from a future SDK must not be mapped onto the nearest familiar
  // reason: that produces a confident, possibly untrue sentence about
  // someone's private conversation.
  const future = explainDecryptionFailure('SOME_FUTURE_CODE_WE_DO_NOT_HAVE')
  check('an unrecognised code is unknown', future.outlook === 'unknown')
  check('an unrecognised code still says something', future.text.length > 0)
  check('null is unknown, not pending', explainDecryptionFailure(null).outlook === 'unknown')
  check('undefined is unknown, not pending', explainDecryptionFailure(undefined).outlook === 'unknown')
  check('an empty string is unknown', explainDecryptionFailure('').outlook === 'unknown')
  // Unknown must never imply "wait": a spinner that never stops is G-tc06's
  // family, something waiting forever on an event that will not come.
  check('unknown does not imply pending', isDecryptionPending('SOME_FUTURE_CODE') === false)
  check('null does not imply pending', isDecryptionPending(null) === false)
}

console.log('\n-- every explanation is usable copy --')
{
  const OUTLOOKS: DecryptionOutlook[] = ['pending', 'actionable', 'permanent', 'unknown']
  const bad = knownFailureCodes().filter((c) => {
    const e = explainDecryptionFailure(c)
    return !e.text || e.text.length < 10 || !OUTLOOKS.includes(e.outlook)
  })
  check('no code explains itself with an empty or stub string', bad.length === 0, bad)

  // An actionable reason that does not say what to do is not actionable.
  const actionable = knownFailureCodes().filter((c) => explainDecryptionFailure(c).outlook === 'actionable')
  const noInstruction = actionable.filter((c) => {
    const t = explainDecryptionFailure(c).text.toLowerCase()
    return !(t.includes('verify') || t.includes('recovery key') || t.includes('enter'))
  })
  check('every actionable reason tells the user what to do',
    noInstruction.length === 0, noInstruction)
  check('there is at least one actionable reason', actionable.length > 0)
  // What THIS device must do is done in one place, Manage session (it moved
  // there from Settings, 2026-10-05); the reason says where, or "verify it"
  // leaves the user hunting for the button.
  const ownDevice = ['MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE', 'HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED']
  const unplaced = ownDevice.filter((c) => !/under Manage session below your name/.test(explainDecryptionFailure(c as never).text))
  check('a reason this device can fix says where: Manage session', unplaced.length === 0, unplaced)
}

console.log('\n-- pending is exactly the retryable set --')
{
  const pending = knownFailureCodes().filter(isDecryptionPending)
  const byOutlook = knownFailureCodes().filter((c) => explainDecryptionFailure(c).outlook === 'pending')
  check('isDecryptionPending agrees with the outlook',
    pending.length === byOutlook.length && pending.every((c) => byOutlook.includes(c)),
    { pending, byOutlook })
  check('permanent reasons are never pending',
    knownFailureCodes()
      .filter((c) => explainDecryptionFailure(c).outlook === 'permanent')
      .every((c) => !isDecryptionPending(c)))
}

console.log('\n-- "there is no decryptor" is not "decryption failed" --')
{
  // The flag-off case, and the reason this distinction exists: with the engine
  // absent nothing ever ATTEMPTED to decrypt, so reporting a failure would
  // describe an event that did not happen and imply a fault where there is
  // only an unshipped feature.
  const off = explainUnreadable('MEGOLM_UNKNOWN_INBOUND_SESSION_ID', false)
  check('crypto unavailable short-circuits every per-code reason',
    off.outlook === 'unavailable', off)
  check('it still says the message is encrypted', off.text.includes('Encrypted'))
  check('it says the limitation is THIS CLIENT, not the message',
    off.text.includes('cannot read encrypted messages'))

  // It must not masquerade as any of the four decryption outcomes.
  check('unavailable is not unknown', explainUnreadable(null, false).outlook !== 'unknown')
  check('unavailable is not permanent', off.outlook !== 'permanent')
  // And nothing may spin on it -- there is no retry that helps (G-tc06).
  check('unavailable never implies pending', isDecryptionPending('MEGOLM_KEY_WITHHELD') === false
    && explainUnreadable(null, false).outlook !== 'pending')

  // With crypto present it must defer to the real reason, unchanged.
  for (const c of knownFailureCodes()) {
    if (explainUnreadable(c, true).outlook !== explainDecryptionFailure(c).outlook) failures++
  }
  check('with crypto available it defers to the per-code explanation',
    knownFailureCodes().every((c) =>
      explainUnreadable(c, true).text === explainDecryptionFailure(c).text))
}

console.log('\n-- "Restoring" only while a backup lookup is really running (#4874) --')
{
  // The SDK reports HISTORICAL_MESSAGE_WORKING_BACKUP whenever a backup is set
  // up here, including AFTER the backup has answered that it has no such key.
  // Left alone that is a spinner that never stops (G-tc06's family): two
  // messages sat on "Restoring" for days. The lookup state says what the
  // backup actually answered, and the row says that.
  const W = 'HISTORICAL_MESSAGE_WORKING_BACKUP'
  const absent = explainUnreadable(W, true, 'absent')
  check('a key the backup does not have is not pending', absent.outlook !== 'pending', absent)
  check('a key the backup does not have is permanent', absent.outlook === 'permanent', absent)
  check('it says the key is not in the backup, and what can still help',
    absent.text === "The key to this message isn't in your backup. Ask the sender to send it again.", absent.text)
  check('while the lookup runs it is still restoring',
    explainUnreadable(W, true, 'running').outlook === 'pending'
    && explainUnreadable(W, true, 'running').text.startsWith('Restoring'))
  check('before any lookup has started it is still restoring',
    explainUnreadable(W, true, undefined).outlook === 'pending')
  check('a key the backup has is still restoring (the SDK imports it)',
    explainUnreadable(W, true, 'found').outlook === 'pending')
  const failed = explainUnreadable(W, true, 'failed')
  check('a lookup that could not be made is not dressed as restoring',
    failed.outlook !== 'pending' && !failed.text.startsWith('Restoring'), failed)
  check('a lookup that could not be made does not claim the key is missing',
    !failed.text.includes("isn't in your backup"), failed.text)
  // The lookup answers only for the backup case. Any other reason keeps its
  // own words, whatever a lookup said.
  check('the lookup does not touch any other reason',
    knownFailureCodes().filter((c) => c !== W).every((c) =>
      (['absent', 'failed', 'found', 'running'] as const).every((l) =>
        explainUnreadable(c, true, l).text === explainDecryptionFailure(c).text)))
  // And crypto being off still short-circuits everything.
  check('unavailable still wins over a lookup', explainUnreadable(W, false, 'absent').outlook === 'unavailable')
}

console.log('\n-- while earlier sign-ins are being looked in, the row says so (#4874) --')
{
  const W = 'HISTORICAL_MESSAGE_WORKING_BACKUP'
  const looking = explainUnreadable(W, true, 'absent', true)
  check('an absent key while the rescue runs is pending', looking.outlook === 'pending', looking)
  check('and says what is being looked in', /earlier sign-ins/.test(looking.text), looking.text)
  check('once the rescue has finished, absent is final again', explainUnreadable(W, true, 'absent', false).outlook === 'permanent')
  check('the rescue does not change a failed lookup', explainUnreadable(W, true, 'failed', true).outlook === 'unknown')
  check('the rescue does not touch any other reason',
    knownFailureCodes().filter((c) => c !== W).every((c) =>
      explainUnreadable(c, true, 'absent', true).text === explainDecryptionFailure(c).text))
  check('unavailable still wins over the rescue', explainUnreadable(W, false, 'absent', true).outlook === 'unavailable')
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nALL CHECKS PASSED')
