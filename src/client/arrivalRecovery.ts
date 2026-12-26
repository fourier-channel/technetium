import type { CryptoPhase } from './cryptoProgress'
import type { IdentityAction } from './cryptoIdentity'
import type { RestoreOutcome } from './recovery'

// ---------------------------------------------------------------------------
// The recovery key card after a fresh sign-in (board posts 4234, 4235).
//
// A new device arrives unverified. When the account keeps its keys in secret
// storage, the after-sign-in card asks for the recovery key once, in a real
// form a password manager can save and fill, and runs the existing restore
// (recovery.ts restoreFromRecoveryKey). Everything the card decides is here, so
// the check suite proves it over every input; the card draws what this says.
//
// Remembered: nothing. "Not now" closes the card for this page's life and the
// device stays unverified, exactly as without the card (the shield says so,
// and Manage session's Encryption options still restores). A reload is not a
// fresh sign-in, so it does not ask again: no nag, and no flag kept anywhere.
// ---------------------------------------------------------------------------

export interface RecoveryOfferFacts {
  // This page completed an OIDC sign-in (ClientContext completeLogin). Held in
  // memory only; deliberately not remembered.
  freshSignIn: boolean
  cryptoPhase: CryptoPhase
  identityAction: IdentityAction | null
  // The card was answered on this page: unlocked, or Not now.
  closed: boolean
  userId: string | null
}

export type RecoveryOffer = { show: false } | { show: true; username: string }

// A full Matrix ID: '@', a localpart, ':', a server name. Password managers
// key the saved key on this, so a bare localpart would file it under a name
// that matches no other sign-in. Anything else yields null and no card.
export function fullMatrixId(userId: string | null): string | null {
  if (!userId) return null
  return /^@[^\s:@]+:[^\s:@]+(?::\d+)?$/.test(userId) ? userId : null
}

export function recoveryOffer(f: RecoveryOfferFacts): RecoveryOffer {
  if (!f.freshSignIn || f.closed) return { show: false }
  // After the engine is up, never over its own box: KeysArrival goes at 'ready'.
  if (f.cryptoPhase !== 'ready') return { show: false }
  // Only when the keys ARE in secret storage. No secret storage on the
  // account means some other action, and the card shows nothing.
  if (f.identityAction !== 'recover-from-secret-storage') return { show: false }
  const username = fullMatrixId(f.userId)
  if (!username) return { show: false }
  return { show: true, username }
}

// What the card does after a restore. Only 'restored' closes it and clears
// the field; every other outcome keeps the card, says why (restoreText.ts) and
// leaves the typed key in place so a typo can be fixed.
export function afterRestore(outcome: RestoreOutcome): { close: boolean; clearKey: boolean } {
  const ok = outcome === 'restored'
  return { close: ok, clearKey: ok }
}
