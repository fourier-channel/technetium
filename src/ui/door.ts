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

/**
 * What the door remembers across statuses, walked by doorStep. One page load
 * can sign in and out any number of times: a plain Log Out does not reload
 * the page (ClientContext endSession), so every sign-out must bring the door
 * back. Until 2026-12-20 a flag set when the opening finished was never
 * cleared, and a second Log Out landed on the bare backdrop (#2594).
 */
export interface DoorState {
  status: ClientStatus
  hasClient: boolean
  /** This page load has shown the door: it closes only over a signed-out
   *  landing or a sign-out, never over a session that resumed. */
  shown: boolean
  /** The opening has finished and the door is unmounted, until the next
   *  sign-out closes it again. */
  gone: boolean
  /** The door is closing over the app that was just signed out of. */
  closing: boolean
}

export type DoorEvent =
  | { type: 'status'; status: ClientStatus; hasClient: boolean }
  /** The opening's timer ran out (DOOR_OPEN_MS). */
  | { type: 'opened' }
  /** The closing's timer ran out (DOOR_OPEN_MS). */
  | { type: 'closed' }

export const DOOR_INIT: DoorState = { status: 'starting', hasClient: false, shown: false, gone: false, closing: false }

/** The app was on screen: the door, if any, had opened away. */
function appUp(s: DoorState): boolean {
  return s.status === 'ready' || (s.status === 'syncing' && s.hasClient)
}

export function doorStep(s: DoorState, e: DoorEvent): DoorState {
  if (e.type === 'opened') {
    return doorPhase(true, s.shown, s.status, s.hasClient) === 'opening' && !s.gone ? { ...s, gone: true } : s
  }
  if (e.type === 'closed') return s.closing ? { ...s, closing: false } : s
  if (e.status === s.status && e.hasClient === s.hasClient) return s
  const signedOut = e.status === 'awaiting_login'
  const wasSignedOut = s.status === 'awaiting_login'
  return {
    status: e.status,
    hasClient: e.hasClient,
    shown: s.shown || signedOut,
    // Every sign-out brings the door back.
    gone: signedOut ? false : s.gone,
    // A sign-out from the running app closes the door over it; a page that
    // loads signed out finds it already closed.
    closing: signedOut ? (wasSignedOut ? s.closing : appUp(s)) : false,
  }
}

/** What DoorHost draws. closing and opening are the two motions; closed is
 *  the door standing still with its panels up. */
export type DoorView = 'none' | 'closed' | 'closing' | 'opening'

export function doorView(on: boolean, s: DoorState): DoorView {
  const p = doorPhase(on, s.shown, s.status, s.hasClient)
  if (p === 'none') return 'none'
  if (p === 'opening') return s.gone ? 'none' : 'opening'
  return s.closing ? 'closing' : 'closed'
}

/** The opening (#2447, made fluid in #2594): the two centre leaves slide out
 *  beneath the side leaves and SEAT there, flush with each side leaf's inner
 *  edge; the side leaf's latches throw to lock them; then each side leaf,
 *  carrying its centre leaf, opens as one wing. Closing is the same played
 *  backwards. door.css reads these as custom properties the door sets
 *  (D-tc01), so the timers below and the motion cannot drift apart. */
export const DOOR_CENTRE_MS = 600
export const DOOR_LATCH_MS = 160
export const DOOR_WING_MS = 520
/** The whole motion, either way. */
export const DOOR_MOTION_MS = DOOR_CENTRE_MS + DOOR_LATCH_MS + DOOR_WING_MS
/** The door unmounts (or its panels come up) on a TIMER of this length, never
 *  on transitionend or animationend, which a no-op change never fires
 *  (G-tc06). It outlasts the last leaf's travel. */
export const DOOR_OPEN_MS = DOOR_MOTION_MS + 80

/** How far each wing travels, as a share of the door's width: the side
 *  leaf's own width, which also carries the seated centre leaf (flush at the
 *  side leaf's inner edge) clear of the screen. */
export function wingTravel(): { left: number; right: number } {
  const leaves = doorLeaves()
  const l = leaves.find((x) => x.id === 'left')!
  const r = leaves.find((x) => x.id === 'right')!
  return { left: l.x1 - l.x0, right: r.x1 - r.x0 }
}

/** How long the keys title's flicker runs (KeysArrival.tsx: the last letter's
 *  delay plus its 640 ms). In a preview, "Open the door" plays it before the
 *  leaves move, in the order a real sign-in does: the keys, then the door. */
export const KEYS_FLICKER_MS = 12 * 55 + 640
/** Each letter's start, staggered so they do not go out together. */
export function keysFlickerDelay(i: number): number {
  return ((i * 7) % 13) * 55
}

/** One of the door's four leaves, as a span of the screen's width. */
export interface Leaf {
  id: 'left' | 'centre-left' | 'centre-right' | 'right'
  x0: number
  x1: number
}

/** The four leaves over the shipped layout's three columns: one over the room
 *  list, the main column split at its middle into two, one over the member
 *  list. From the one place the layout is stated (anchors.ts CLASSIC). */
export function doorLeaves(): Leaf[] {
  const [side, main, members] = backdropRects()
  const seam = doorSeam()
  return [
    { id: 'left', x0: side.x0, x1: side.x1 },
    { id: 'centre-left', x0: main.x0, x1: seam },
    { id: 'centre-right', x0: seam, x1: main.x1 },
    { id: 'right', x0: members.x0, x1: members.x1 },
  ]
}

/** Where the two centre leaves meet, and where the column of panels sits. */
export function doorSeam(): number {
  const main = backdropRects()[1]
  return (main.x0 + main.x1) / 2
}

/** The encryption panel's title before anything loads: the whole sentence. */
export const KEYS_SENTENCE = 'Alright then, keep your secrets.'
/** What stays of it once the module starts loading. */
export const KEYS_RESIDUE = 'Argh the keys'
// Word by word, the letters of the residue each word gives up, in order.
const KEYS_KEEP_BY_WORD = ['Argh', 'the', 'ke', 'y', 's']

/** Each character of KEYS_SENTENCE, and whether it stays once loading begins:
 *  in each word, the first in-order match of that word's share of the
 *  residue. Everything else (other letters, the comma, the full stop) goes. */
export function keysTitle(): { ch: string; keep: boolean }[] {
  const out: { ch: string; keep: boolean }[] = []
  const words = KEYS_SENTENCE.split(' ')
  words.forEach((word, w) => {
    if (w > 0) out.push({ ch: ' ', keep: true })
    const want = KEYS_KEEP_BY_WORD[w] ?? ''
    let j = 0
    for (const ch of word) {
      const keep = j < want.length && ch === want[j]
      if (keep) j++
      out.push({ ch, keep })
    }
  })
  return out
}

/** Which of Fourier's lines (onboarding/fourierLines.ts, keyed by MAS
 *  template) a page name stands for when MAS gives no finer step. 'other' is
 *  many pages, so it names none: she keeps what she is saying. */
export const PAGE_LINES_KEY: Readonly<Record<MasPage, string | null>> = Object.freeze({
  login: 'login',
  register: 'register/index',
  consent: 'consent',
  error: 'error',
  other: null,
})

/** Steps the frame passes through on its own, so she keeps what she is
 *  saying. A Log out lands on MAS's session-ended page, which sends its own
 *  Sign out and reloads to the login form about a second later; speaking its
 *  two lines in between swapped three bubbles for two and back, and the whole
 *  column moved twice (board post 3712). Its own page text still shows in
 *  the frame if it ever stays. */
export const PASS_THROUGH_STEPS: ReadonlySet<string> = new Set(['account/logged_out'])

/** The key of the lines Fourier should be saying for this page, or null to
 *  keep her current run. A step is used only when it is a key of `known`: a
 *  closed set, so nothing MAS sends reaches the screen but our own copy. */
export function fourierKeyFor(page: MasPage, step: string | null, known: Readonly<Record<string, unknown>>): string | null {
  if (step && PASS_THROUGH_STEPS.has(step)) return null
  if (step && Object.hasOwn(known, step)) return step
  const k = PAGE_LINES_KEY[page]
  return k && Object.hasOwn(known, k) ? k : null
}

/** The sign-in panel's heading, from the page MAS says it is showing. */
export const PAGE_HEADING: Readonly<Record<MasPage, string>> = Object.freeze({
  login: 'Log in',
  register: 'Create account',
  consent: 'Allow Technetium',
  error: 'Sign-in problem',
  other: 'Sign in',
})

/** The encryption panel's progress words before sign-in: none. The box's
 *  own 'Waiting' would read as a stall, and its sentence already says the
 *  download comes with the sign-in (board post 4225). */
export function keysLabel(state: CryptoLoadState): string | undefined {
  return state.phase === 'idle' ? '' : undefined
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
