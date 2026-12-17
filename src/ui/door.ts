import type { ClientStatus } from '../client/clientContextValue'
import type { CryptoLoadState } from '../client/cryptoProgress'
import type { MasPage } from '../client/framedSignIn'
import { ANCHOR_RECTS, CLASSIC, type Rect } from './anchors'

// ---------------------------------------------------------------------------
// The closed door's decisions (canon docs/design/TC_LANDING.md; board #2258).
// onboarding/Door.tsx draws what these decide. Pure (O-tp9), so
// checks/door.check.ts proves them in node.
// ---------------------------------------------------------------------------

/**
 * none: the door is not here (off, or this page load never showed it -- a
 *   resumed session must not see a door it never closed).
 * closed: signed out, or signed in and still starting; the panels are up.
 * opening: the client is up; the leaves slide apart, then the door unmounts.
 */
export type DoorPhase = 'none' | 'closed' | 'opening'

export function doorPhase(on: boolean, shown: boolean, status: ClientStatus, hasClient: boolean): DoorPhase {
  if (!on || !shown) return 'none'
  if (status === 'awaiting_login' || status === 'starting') return 'closed'
  if (status === 'syncing') return hasClient ? 'opening' : 'closed'
  if (status === 'ready') return 'opening'
  // error, and a device held by another tab: those screens speak for
  // themselves, and a door over them would hide the way on.
  return 'none'
}

/** Whether the door is to be shown at all on this page load: it closes only
 *  over a signed-out landing, never over a session that resumed. */
export function doorShownBy(status: ClientStatus): boolean {
  return status === 'awaiting_login'
}

/** The leaves' slide. The door unmounts on a TIMER of this length, never on
 *  transitionend, which a no-op change never fires (G-tc06). */
export const DOOR_OPEN_MS = 700

/** The sign-in panel's heading, from the page MAS says it is showing. */
export const PAGE_HEADING: Readonly<Record<MasPage, string>> = Object.freeze({
  login: 'Log in',
  register: 'Create account',
  consent: 'Allow Technetium',
  error: 'Sign-in problem',
  other: 'Sign in',
})

/** The encryption panel's progress words before sign-in, where the box's own
 *  'Waiting' would read as a stall. */
export function keysLabel(state: CryptoLoadState): string | undefined {
  return state.phase === 'idle' ? 'Installs when you sign in' : undefined
}

/** What the sign-in panel is doing, in order. */
export type SignInStep =
  | 'preparing' // asking the homeserver where MAS is
  | 'framing' // the frame is loading MAS; no page name yet
  | 'shown' // MAS said which page it is showing
  | 'stuck' // no page name in time: the frame cannot show MAS here
  | 'returning' // the frame came back with a result; signing in
  | 'failed' // preparing failed

/** The dim shell behind the door: the shipped layout's panes, from the one
 *  place it is stated (anchors.ts CLASSIC), open panes only. */
export function backdropRects(): Rect[] {
  const open: (keyof typeof CLASSIC.anchors)[] = ['sidebar', 'main', 'members']
  return open.map((id) => ANCHOR_RECTS[CLASSIC.anchors[id]])
}
