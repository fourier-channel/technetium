// ---------------------------------------------------------------------------
// Drag a person into the Direct Messages panel to talk to them (Developer
// 2026-12-13, board #1373 item 4).
//
//   - Any OTHER person's avatar (or name: anything personGesture.ts makes a
//     person) can be picked up and dropped on the DM section or the DM window.
//   - A conversation that already exists just opens: no second room, no prompt.
//   - Otherwise, with the confirmation on (the default), the Developer's
//     prompt: "Create DM with <avatar><user>?", near the pointer, with NEITHER
//     button under the pointer when it appears, answered by Y or N on the
//     keyboard (Escape is N). With it off, the DM is created at once.
//
// The decisions live here, pure, so the check suite proves them without a DOM
// (checks/dragToDm.check.ts); ui/personDrag.ts and ui/DmDropPrompt.tsx draw
// and wire what this decides.
// ---------------------------------------------------------------------------

/** How far the pointer travels before a press becomes a drag. Below it, the
 *  press is the person's ordinary click (G-bf01: pointer capture, which
 *  swallows the click, is taken only past this). */
export const DRAG_THRESHOLD_PX = 6

export function pastThreshold(dx: number, dy: number): boolean {
  return dx * dx + dy * dy >= DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX
}

export type DropAction =
  | { kind: 'ignore' }
  | { kind: 'open'; roomId: string }
  | { kind: 'ask' }
  | { kind: 'create' }

/** What a drop on the DM panel does. */
export function dropAction(input: {
  userId: string
  me: string | null
  existingRoomId: string | null
  confirm: boolean
}): DropAction {
  const { userId, me, existingRoomId, confirm } = input
  if (!userId || !me || userId === me) return { kind: 'ignore' }
  if (existingRoomId) return { kind: 'open', roomId: existingRoomId }
  return confirm ? { kind: 'ask' } : { kind: 'create' }
}

/** A key pressed while the prompt is up: Y yes, N or Escape no, else nothing. */
export function promptKey(key: string): 'yes' | 'no' | null {
  if (key === 'y' || key === 'Y') return 'yes'
  if (key === 'n' || key === 'N' || key === 'Escape') return 'no'
  return null
}

export interface Point { x: number; y: number }
export interface Size { w: number; h: number }
/** A box in window coordinates: the dock's, for the prompt to keep clear of. */
export interface Box { left: number; top: number; right: number; bottom: number }

/** How far the prompt keeps from the pointer, and from the window's edges. */
export const PROMPT_GAP = 14
export const PROMPT_MARGIN = 8

/**
 * Where the prompt's top-left goes. The pointer is never inside the box, so
 * neither button can be under it when it appears: a drop is not a click, and
 * a confirmation the release could answer by accident is no confirmation.
 *
 * Tried in order: below-right, below-left, above-right, above-left of the
 * pointer, the first that fits the window wins. When none fits whole (a
 * window barely larger than the prompt), the box is clamped into the window
 * and then moved off the pointer on whichever axis has the room.
 */
export function promptPlacement(
  p: Point,
  box: Size,
  view: Size,
  gap = PROMPT_GAP,
  margin = PROMPT_MARGIN,
  avoid: Box | null = null,
): Point {
  // A corner under the dock does not fit either: the dock is drawn above the
  // prompt, so its buttons there could not be pressed (board #3605).
  const underDock = (l: number, t: number) =>
    !!avoid && l < avoid.right + margin && l + box.w > avoid.left - margin && t < avoid.bottom + margin && t + box.h > avoid.top - margin
  const fits = (l: number, t: number) =>
    l >= margin && t >= margin && l + box.w <= view.w - margin && t + box.h <= view.h - margin && !underDock(l, t)
  const right = p.x + gap
  const left = p.x - gap - box.w
  const below = p.y + gap
  const above = p.y - gap - box.h
  for (const [l, t] of [[right, below], [left, below], [right, above], [left, above]]) {
    if (fits(l, t)) return { x: l, y: t }
  }
  // No corner fits whole. Keep one axis beside the pointer and clamp the other.
  const clamp = (v: number, size: number, extent: number) =>
    Math.max(margin, Math.min(v, extent - margin - size))
  const roomBelow = view.h - margin - (p.y + gap) >= box.h
  const roomAbove = p.y - gap - margin >= box.h
  if (roomBelow || roomAbove) return { x: clamp(right, box.w, view.w), y: roomBelow ? below : above }
  const roomRight = view.w - margin - (p.x + gap) >= box.w
  const roomLeft = p.x - gap - margin >= box.w
  if (roomRight || roomLeft) return { x: roomRight ? right : left, y: clamp(below, box.h, view.h) }
  // A window too small to hold the prompt beside the pointer at all: the
  // larger free side wins, and the box may run off that edge rather than sit
  // under the pointer.
  const spaceY = Math.max(view.h - p.y, p.y)
  const spaceX = Math.max(view.w - p.x, p.x)
  if (spaceY >= spaceX) return { x: clamp(right, box.w, view.w), y: view.h - p.y >= p.y ? below : above }
  return { x: view.w - p.x >= p.x ? right : left, y: clamp(below, box.h, view.h) }
}

/** Whether a point falls inside a box placed at `at`. */
export function inside(p: Point, at: Point, box: Size): boolean {
  return p.x >= at.x && p.x <= at.x + box.w && p.y >= at.y && p.y <= at.y + box.h
}
