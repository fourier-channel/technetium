import type { RestoreOutcome } from './recovery'

// One implementation (D-tc01): Encryption options in Manage session and the
// recovery card after a fresh sign-in (onboarding/RecoveryArrival.tsx) say the
// same thing about the same outcome.
//
// What the restore told us, in the user's terms. A key that is not a key and a
// key that is the wrong one are different problems with different fixes, and
// collapsing them into "that didn't work" makes the second one unsolvable.
export const RESTORE_TEXT: Record<RestoreOutcome, string> = {
  restored: 'Restored. Older messages should open now.',
  'bad-key': 'That does not look like a recovery key. Check for missing characters.',
  'wrong-key': 'That is a recovery key, but not the one this backup was made with.',
  'no-backup': 'There is no key backup on the server to restore from.',
  'no-crypto': 'Encryption is not running in this session.',
  'storage-broken': 'Your recovery is set up on the server but its key description is missing, so no key can be checked against it. Fix it from another client -- in Element: Settings, Security & Privacy, Secure Backup -- then try again here.',
  failed: 'That did not work, and the reason was not something this could name.',
}

// Which colour each outcome earns. Green only for the one that worked; amber
// for "your input, try again"; red for "something is broken".
export const RESTORE_TONE: Record<RestoreOutcome, 'ok' | 'warn' | 'bad'> = {
  restored: 'ok',
  'bad-key': 'warn',
  'wrong-key': 'warn',
  'no-backup': 'bad',
  'no-crypto': 'bad',
  'storage-broken': 'bad',
  failed: 'bad',
}
