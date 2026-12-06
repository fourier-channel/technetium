import { type OptInStore, readFlag } from '../client/e2eeOptIn'

// ---------------------------------------------------------------------------
// Waveboard: the package for everything a person posts that is not typed text
// (design: docs/design/IMMERSIVE_CONTENT_POSTING.md; ledger docs/plan/WAVEBOARD_PLAN.md).
//
// This module is the DECISIONS: whether Waveboard is offered at all, what a surface
// hands it (the host contract, design section 2), and which tabs that surface
// shows. WaveboardPanel.tsx renders what these decide. Pure apart from the injected
// env and store (O-tp9), so checks/waveboard.check.ts proves it in node.
//
// HELD, like every unfinished feature (CLAUDE.md "Where it is going" 1): a
// build flag that is off, a dev default that is on, and a per-browser opt-in
// under Settings -> Unfinished features. Only the exact string '1' turns the
// flag on; anything unreadable is OFF. With Waveboard off, the composer's emoji
// button opens the emoji picker exactly as before.
// ---------------------------------------------------------------------------

export const WAVEBOARD_OPT_IN_KEY = 'net.41chan.waveboard_opt_in'

export const waveboardOptInStore: OptInStore = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(WAVEBOARD_OPT_IN_KEY)),
  write: (v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(WAVEBOARD_OPT_IN_KEY, v) },
  remove: () => { if (typeof localStorage !== 'undefined') localStorage.removeItem(WAVEBOARD_OPT_IN_KEY) },
}

export interface WaveboardEnv {
  /** import.meta.env.VITE_WAVEBOARD */
  flag?: unknown
  /** import.meta.env.DEV */
  dev?: unknown
}

export function waveboardEnabledFrom(env: WaveboardEnv, store: Pick<OptInStore, 'read'> | null): boolean {
  if (env.flag === '1') return true
  if (env.dev === true) return true
  if (!store) return false
  return readFlag(store)
}

export function waveboardEnabled(): boolean {
  return waveboardEnabledFrom({ flag: import.meta.env.VITE_WAVEBOARD, dev: import.meta.env.DEV }, waveboardOptInStore)
}

/** Where Waveboard is hosted. A DM is the dock's composer (a DM is never
 *  selectedRoom, CLAUDE.md hazards), a thread is the thread panel's. */
export type WaveboardSurface = 'room' | 'dm' | 'thread'

export type WaveboardTab = 'emoji' | 'clips'

export const WAVEBOARD_TAB_LABEL: Record<WaveboardTab, string> = {
  emoji: 'Emoji',
  clips: 'Clips',
}

/** The surface a composer is, from what it already knows. `dm` comes from the
 *  host (the dock says so); a thread id makes it a thread; else a room. */
export function waveboardSurfaceFor(p: { dm?: boolean, threadId?: string }): WaveboardSurface {
  if (p.dm === true) return 'dm'
  if (typeof p.threadId === 'string' && p.threadId !== '') return 'thread'
  return 'room'
}

/** What a surface allows (design section 2, row 3 of the host table). DM
 *  media is out of the catalogue by ruling, so a DM never offers stock
 *  submission. Every surface may post a clip into itself. */
export interface WaveboardAllows {
  stockSubmit: boolean
}

export function waveboardAllows(surface: WaveboardSurface): WaveboardAllows {
  return { stockSubmit: surface !== 'dm' }
}

/** The tabs a surface shows, in order. Emoji first, always: it is what the
 *  button opened before Waveboard existed, and Waveboard opens on the first tab.
 *  DELIBERATELY NOT REMEMBERED (CLAUDE.md "Coherent, not cozy"): the button
 *  is the composer's emoji button, so it opens on emoji every time; a panel
 *  that opened on whatever was last used would make the button mean two
 *  things. */
export function waveboardTabs(): WaveboardTab[] {
  return ['emoji', 'clips']
}
