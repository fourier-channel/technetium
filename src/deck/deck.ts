import { type OptInStore, readFlag } from '../client/e2eeOptIn'

// ---------------------------------------------------------------------------
// Deck: the package for everything a person posts that is not typed text
// (design: docs/design/IMMERSIVE_CONTENT_POSTING.md; ledger docs/plan/DECK_PLAN.md).
//
// This module is the DECISIONS: whether Deck is offered at all, what a surface
// hands it (the host contract, design section 2), and which tabs that surface
// shows. DeckPanel.tsx renders what these decide. Pure apart from the injected
// env and store (O-tp9), so checks/deck.check.ts proves it in node.
//
// HELD, like every unfinished feature (CLAUDE.md "Where it is going" 1): a
// build flag that is off, a dev default that is on, and a per-browser opt-in
// under Settings -> Unfinished features. Only the exact string '1' turns the
// flag on; anything unreadable is OFF. With Deck off, the composer's emoji
// button opens the emoji picker exactly as before.
// ---------------------------------------------------------------------------

export const DECK_OPT_IN_KEY = 'net.41chan.deck_opt_in'

export const deckOptInStore: OptInStore = {
  read: () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(DECK_OPT_IN_KEY)),
  write: (v) => { if (typeof localStorage !== 'undefined') localStorage.setItem(DECK_OPT_IN_KEY, v) },
  remove: () => { if (typeof localStorage !== 'undefined') localStorage.removeItem(DECK_OPT_IN_KEY) },
}

export interface DeckEnv {
  /** import.meta.env.VITE_DECK */
  flag?: unknown
  /** import.meta.env.DEV */
  dev?: unknown
}

export function deckEnabledFrom(env: DeckEnv, store: Pick<OptInStore, 'read'> | null): boolean {
  if (env.flag === '1') return true
  if (env.dev === true) return true
  if (!store) return false
  return readFlag(store)
}

export function deckEnabled(): boolean {
  return deckEnabledFrom({ flag: import.meta.env.VITE_DECK, dev: import.meta.env.DEV }, deckOptInStore)
}

/** Where Deck is hosted. A DM is the dock's composer (a DM is never
 *  selectedRoom, CLAUDE.md hazards), a thread is the thread panel's. */
export type DeckSurface = 'room' | 'dm' | 'thread'

export type DeckTab = 'emoji' | 'waveboard'

export const DECK_TAB_LABEL: Record<DeckTab, string> = {
  emoji: 'Emoji',
  waveboard: 'Waveboard',
}

/** The surface a composer is, from what it already knows. `dm` comes from the
 *  host (the dock says so); a thread id makes it a thread; else a room. */
export function deckSurfaceFor(p: { dm?: boolean, threadId?: string }): DeckSurface {
  if (p.dm === true) return 'dm'
  if (typeof p.threadId === 'string' && p.threadId !== '') return 'thread'
  return 'room'
}

/** What a surface allows (design section 2, row 3 of the host table). DM
 *  media is out of the catalogue by ruling, so a DM never offers stock
 *  submission. Every surface may post a clip into itself. */
export interface DeckAllows {
  stockSubmit: boolean
}

export function deckAllows(surface: DeckSurface): DeckAllows {
  return { stockSubmit: surface !== 'dm' }
}

/** The tabs a surface shows, in order. Emoji first, always: it is what the
 *  button opened before Deck existed, and Deck opens on the first tab.
 *  DELIBERATELY NOT REMEMBERED (CLAUDE.md "Coherent, not cozy"): the button
 *  is the composer's emoji button, so it opens on emoji every time; a panel
 *  that opened on whatever was last used would make the button mean two
 *  things. */
export function deckTabs(): DeckTab[] {
  return ['emoji', 'waveboard']
}
