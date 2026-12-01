// Signed devices only, and a blocking warning when a contact's identity
// changes (E2EE_EVERYWHERE N10, section 11 P0, 2026-12-01).
//
// WHAT IT CLOSES. Room keys go only to devices their owner has cross-signed
// (OnlySignedDevicesIsolationMode). A device the server adds to a real
// person's account receives nothing, because the server does not hold that
// person's self-signing key. The one way left is to REPLACE their identity,
// and that is what the warning is for: when a contact's identity changes, the
// composer in that conversation is replaced by a warning until this person
// accepts the new identity, so nothing goes to the new keys unseen.
//
// HELD (CLAUDE.md "Where it is going" 1). Turning it on for everyone waits on
// Q4: every person must finish cross-signing before their devices can read,
// and whether that setup is required at the door is not yet ruled. So: off in
// production builds, on in dev, opt-in per browser under Settings ->
// Unfinished features. Only the exact string '1' turns the build flag on. The
// isolation mode is read once, when encryption starts, so a change takes a
// reload; the warning follows the same answer.
//
// Pure apart from the injected env and store (O-tp9).
import { type OptInStore, readFlag } from './e2eeOptIn'

export const SIGNED_DEVICES_OPT_IN_KEY = 'net.41chan.signed_devices_opt_in'

export const signedDevicesOptInStore: OptInStore = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(SIGNED_DEVICES_OPT_IN_KEY)),
  write: (v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(SIGNED_DEVICES_OPT_IN_KEY, v) },
  remove: () => { if (typeof localStorage !== 'undefined') localStorage.removeItem(SIGNED_DEVICES_OPT_IN_KEY) },
}

export interface SignedDevicesEnv {
  /** import.meta.env.VITE_SIGNED_DEVICES */
  flag?: unknown
  /** import.meta.env.DEV */
  dev?: unknown
}

export function signedDevicesEnabledFrom(env: SignedDevicesEnv, store: Pick<OptInStore, 'read'> | null): boolean {
  if (env.flag === '1') return true
  if (env.dev === true) return true
  if (!store) return false
  return readFlag(store)
}

export function signedDevicesEnabled(): boolean {
  return signedDevicesEnabledFrom(
    { flag: import.meta.env.VITE_SIGNED_DEVICES, dev: import.meta.env.DEV },
    signedDevicesOptInStore,
  )
}

/** What the SDK says about one contact (UserVerificationStatus, flattened). */
export interface IdentityFacts {
  known: boolean
  needsUserApproval: boolean
  verified: boolean
  wasVerified: boolean
}

// 'changed': their identity changed since we first saw it (needsUserApproval).
// 'was-verified': we had VERIFIED them and the identity now in front of us is
// not the one we verified. Under signed-devices-only the SDK refuses to
// encrypt to them at all until this is answered, so it is the stronger case
// and wins when both hold.
export type IdentityProblem = 'none' | 'changed' | 'was-verified'

export function identityProblem(f: IdentityFacts): IdentityProblem {
  // Never seen: nothing to compare against, so nothing has changed.
  if (!f.known) return 'none'
  if (f.wasVerified && !f.verified) return 'was-verified'
  if (f.needsUserApproval) return 'changed'
  return 'none'
}

/** The SDK call that answers a problem: pin for a change, withdraw for a
 *  lost verification (which also pins). */
export function acceptanceFor(p: Exclude<IdentityProblem, 'none'>): 'pin' | 'withdraw' {
  return p === 'was-verified' ? 'withdraw' : 'pin'
}

export interface ContactProblem {
  userId: string
  name: string
  problem: Exclude<IdentityProblem, 'none'>
}

/** The one to put in front of the person first: a lost verification before a
 *  plain change, then by user id so the order never shuffles. */
export function firstProblem(list: readonly ContactProblem[]): ContactProblem | null {
  if (list.length === 0) return null
  return [...list].sort((a, b) =>
    a.problem === b.problem ? (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0) : a.problem === 'was-verified' ? -1 : 1,
  )[0]
}

export interface WarningCopy {
  text: string
  button: string
}

export function identityWarningCopy(p: ContactProblem, more: number): WarningCopy {
  const also = more > 0 ? ` ${more} more ${more === 1 ? 'person' : 'people'} in this conversation changed too.` : ''
  if (p.problem === 'was-verified') {
    return {
      text:
        `You verified ${p.name}, and their identity has changed since. Nothing can be sent here until you accept the ` +
        `new one. Check with them some other way first: it may be someone else.` + also,
      button: 'Accept the new identity',
    }
  }
  return {
    text:
      `${p.name}'s identity has changed. They may have set up encryption again, or someone may be trying to read ` +
      `this conversation in their place. Check with them some other way before you carry on.` + also,
    button: 'I understand, carry on',
  }
}
