// ---------------------------------------------------------------------------
// Swipe between the panels of a phone (Developer, 2026-12-02): on a screen
// that holds one panel (space.ts singleSlot), a sideways finger moves between
// them in the order they sit on a wide screen -- Rooms | the chat | Members --
// and a thread that fills the screen goes back the way it came in. The tabs
// stay: swiping and the tabs are each a toggle under Settings -> Interface
// Options (client/interfacePrefs.ts phoneNav), and one of them is always on,
// because a panel the user cannot reach is a bug (CLAUDE.md, one-slot law).
//
// A swipe never takes a gesture that belongs to what is under the finger:
// a carousel, anything that scrolls sideways, a text field, a slider, a
// selection being made. The booru is a frame from another site and its
// gestures never reach this page at all; a swipe that STARTS on this page and
// crosses the frame is kept by pointer capture, taken only once the finger
// has moved past the slop (G-bf01: capture on pointerdown eats the click).
//
// The decisions are pure so the check suite proves them over their input
// space (O-tp9); App.tsx wires the pointer events to them.
// ---------------------------------------------------------------------------

/** What fills a one-slot screen. 'other' is anything a swipe does not move. */
export type PhoneView = 'sidebar' | 'main' | 'members' | 'thread' | 'other'

/** The way the finger moved. */
export type SwipeDir = 'left' | 'right'

export type SwipeAct = 'openSidebar' | 'closeSidebar' | 'openMembers' | 'closeMembers' | 'closeThread'

/**
 * A finger moving right pulls in what lies to the left, and the reverse.
 * Null where nothing lies that way: the room list is the left end and the
 * member list the right, and a swipe past an end does nothing rather than
 * wrapping round.
 */
export function swipeAction(view: PhoneView, dir: SwipeDir): SwipeAct | null {
  switch (view) {
    case 'main':
      return dir === 'right' ? 'openSidebar' : 'openMembers'
    case 'sidebar':
      return dir === 'left' ? 'closeSidebar' : null
    case 'members':
      return dir === 'right' ? 'closeMembers' : null
    case 'thread':
      // The thread comes in over the chat from the right; it goes back right.
      return dir === 'right' ? 'closeThread' : null
    default:
      return null
  }
}

/** How far a finger moves before the gesture is read at all, in CSS px. */
export const SWIPE_SLOP = 14
/** Within this ratio of across to down, a move is a swipe; outside, a scroll. */
export const SWIPE_RATIO = 1.5
/** A swipe carries when it has gone this far ... */
export const SWIPE_DISTANCE_PX = 72
/** ... or this share of the screen's width, whichever is less ... */
export const SWIPE_DISTANCE_SHARE = 0.25
/** ... or it is a flick: at least twice the slop, at this speed (px/ms). */
export const SWIPE_FLICK = 0.45

export type SwipePhase = 'pending' | 'swipe' | 'scroll'

/**
 * Decided once, at the first move past the slop, and never revised: a
 * gesture that began as a scroll stays a scroll however it bends.
 */
export function classifySwipe(dx: number, dy: number): SwipePhase {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (!Number.isFinite(ax) || !Number.isFinite(ay)) return 'scroll'
  if (Math.max(ax, ay) < SWIPE_SLOP) return 'pending'
  return ax > SWIPE_RATIO * ay ? 'swipe' : 'scroll'
}

/** Where a swipe that has been let go carries, or null when it falls short. */
export function swipeRelease(dx: number, ms: number, width: number): SwipeDir | null {
  const ax = Math.abs(dx)
  if (!Number.isFinite(ax) || ax < SWIPE_SLOP) return null
  const far = width > 0 ? Math.min(SWIPE_DISTANCE_PX, width * SWIPE_DISTANCE_SHARE) : SWIPE_DISTANCE_PX
  const flick = ax >= 2 * SWIPE_SLOP && ms > 0 && ax / ms >= SWIPE_FLICK
  if (ax < far && !flick) return null
  return dx > 0 ? 'right' : 'left'
}

/** Pointers a swipe listens to. A mouse drags, selects and resizes instead. */
export function swipePointer(pointerType: string): boolean {
  return pointerType === 'touch' || pointerType === 'pen'
}

// The shape of an element as far as the claim below needs it, so the check
// suite can hand it plain objects.
export interface ClaimNode {
  tagName: string
  parentElement: ClaimNode | null
  getAttribute(name: string): string | null
  isContentEditable?: boolean
  classList?: { contains(c: string): boolean }
  scrollWidth: number
  clientWidth: number
}

const FIELD = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'IFRAME', 'VIDEO', 'AUDIO', 'CANVAS'])

/**
 * Does something between the finger and `root` own sideways movement?
 * `overflowX` reads an element's computed overflow-x (getComputedStyle in the
 * app). Walks up from where the finger came down and stops at the root.
 */
export function claimsSideways(start: ClaimNode | null, root: ClaimNode, overflowX: (el: ClaimNode) => string): boolean {
  for (let el = start; el && el !== root; el = el.parentElement) {
    if (FIELD.has(el.tagName.toUpperCase())) return true
    if (el.isContentEditable) return true
    if (el.getAttribute('data-swipe') === 'off') return true
    const role = el.getAttribute('role')
    if (role === 'slider' || role === 'separator' || role === 'scrollbar') return true
    if (el.classList?.contains('tc-carousel')) return true
    if (el.scrollWidth > el.clientWidth + 1) {
      const o = overflowX(el)
      if (o === 'auto' || o === 'scroll') return true
    }
  }
  return false
}
