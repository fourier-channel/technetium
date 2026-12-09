import { type OptInStore, readFlag } from './e2eeOptIn'

// ---------------------------------------------------------------------------
// Whether Zero mode (client/zero.ts) is offered at all.
//
// HELD, like every unfinished feature (CLAUDE.md "Where it is going" 1): a
// build flag that is off, a dev default that is on, and a per-browser opt-in
// under Settings -> Unfinished features. Only the exact string '1' turns the
// flag on; anything unreadable is OFF. Held because the Developer has not yet
// ruled whether the browsers' own access-time bookkeeping (a cache index, a
// quota record) sits outside Zero's claim (board #834, q-tc0-access-time);
// the tag pills that share its first preview shipped without it (#917).
//
// BOTH routes in are gated, not just the button: the 0 beside Hard refresh
// (ui/SiteReset.tsx) and the #tc-zero fragment main.tsx reads at boot
// (client/zeroBoot.ts bootWantsZero), so a link carrying the fragment opens
// the app on disk when Zero is not offered.
//
// Pure apart from the injected env and store (O-tp9).
// ---------------------------------------------------------------------------

export const ZERO_OPT_IN_KEY = 'net.41chan.zero_opt_in'

export const zeroOptInStore: OptInStore = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(ZERO_OPT_IN_KEY)),
  write: (v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(ZERO_OPT_IN_KEY, v) },
  remove: () => { if (typeof localStorage !== 'undefined') localStorage.removeItem(ZERO_OPT_IN_KEY) },
}

export interface ZeroEnv {
  /** import.meta.env.VITE_ZERO */
  flag?: unknown
  /** import.meta.env.DEV */
  dev?: unknown
}

export function zeroEnabledFrom(env: ZeroEnv, store: Pick<OptInStore, 'read'> | null): boolean {
  if (env.flag === '1') return true
  if (env.dev === true) return true
  if (!store) return false
  return readFlag(store)
}

export function zeroEnabled(): boolean {
  return zeroEnabledFrom({ flag: import.meta.env.VITE_ZERO, dev: import.meta.env.DEV }, zeroOptInStore)
}
