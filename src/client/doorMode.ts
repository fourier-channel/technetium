import { type OptInStore, readFlag } from './e2eeOptIn'

// ---------------------------------------------------------------------------
// Whether the signed-out landing is the closed door (canon
// docs/design/TC_LANDING.md; board #2258), or the landing as it ships today.
//
// HELD, like every unfinished feature (CLAUDE.md "Where it is going" 1): the
// build flag VITE_TC_DOOR that is off, a dev default that is on, and a
// per-browser opt-in under Settings -> Unfinished features. Only the exact
// string '1' turns the flag on; anything unreadable is OFF, so the worst a bug
// here can do is leave today's landing in place.
//
// No passphrase, unlike domain mode: this changes only what THIS browser shows
// while signed out, and turning it on cannot expose anything to anyone.
//
// Pure apart from the injected env and store (O-tp9).
// ---------------------------------------------------------------------------

export const DOOR_OPT_IN_KEY = 'net.41chan.door_opt_in'

export const doorOptInStore: OptInStore = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(DOOR_OPT_IN_KEY)),
  write: (v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(DOOR_OPT_IN_KEY, v) },
  remove: () => { if (typeof localStorage !== 'undefined') localStorage.removeItem(DOOR_OPT_IN_KEY) },
}

export interface DoorEnv {
  /** import.meta.env.VITE_TC_DOOR */
  flag?: unknown
  /** import.meta.env.DEV */
  dev?: unknown
}

export function doorEnabledFrom(env: DoorEnv, store: Pick<OptInStore, 'read'> | null): boolean {
  if (env.flag === '1') return true
  if (env.dev === true) return true
  if (!store) return false
  return readFlag(store)
}

export function doorEnabled(): boolean {
  return doorEnabledFrom({ flag: import.meta.env.VITE_TC_DOOR, dev: import.meta.env.DEV }, doorOptInStore)
}
