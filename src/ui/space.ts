import { ANCHOR_RECTS, CLASSIC, PANEL_TYPES, type AnchorSet } from './anchors'
// ---------------------------------------------------------------------------
// The space. Pure geometry, no React.
//
// Operator model 2026-09-06. The UI is the unit square, "1", and every panel
// is a rectangle in it; together they TILE it -- areas sum to one, nothing
// overlaps. What the user drags is never a panel. It is a DIVIDER: a maximal
// line of coincident panel edges. Moving it moves every edge on it, and the
// panels on both sides grow or shrink to accommodate. The size bars are the
// elements; the panels are what is left between them.
//
// Two constraints, individually or together:
//   LOCKED  -- width and height immutable. Push one edge and the opposite edge
//              moves the same way: the panel translates, and the push carries
//              on to the next divider.
//   PINNED  -- the center immutable. Push one edge by d and the opposite edge
//              moves by -d: the panel warps symmetrically, and the reflection
//              carries on.
//   both    -- a fixed object; the rest divide the remainder.
//
// A push that cannot be honoured -- it reaches the space's boundary, needs a
// divider to move two different ways, or would take a panel under its
// minimum -- is not refused outright: the largest feasible part of it is
// applied, found by bisection, so a drag runs up to the wall and stops.
//
// LAST VECTOR WINS. A divider drag is unambiguous. A change aimed at a PANEL
// (grow it to a size) is not: which edge, and in the 2-D case which axis. The
// axis and direction of the last drag that touched the panel decide.
// ---------------------------------------------------------------------------

export type Axis = 'x' | 'y'
export type Dir = -1 | 1
export type PanelId = 'sidebar' | 'main' | 'dock' | 'threads' | 'thread' | 'members' | 'domain'
export const PANEL_IDS: PanelId[] = ['sidebar', 'main', 'dock', 'threads', 'thread', 'members', 'domain']

// The main COLUMN is an ordered stack (operator ruling 2026-09-06): the DM
// dock on top, the thread list attached to its bottom edge, the chat below.
// The thread list has privilege over the chat and not over the dock; opening
// a tile inserts it at its rank and pushes lower-ranked tiles down; closing
// one shifts them back up, and the chat -- the column's flex -- absorbs.
export const COLUMN_STACK: PanelId[] = ['dock', 'threads', 'main']

export interface Rect { x0: number; y0: number; x1: number; y1: number }

export interface Leaf extends Rect {
  id: PanelId
  locked: boolean
  pinned: boolean
  open: boolean
  // Minimum extent along each axis, as a fraction of the space.
  min: number
  last: { axis: Axis; dir: Dir } | null
}

// The screen the space is being laid out on. The unit square is
// dimensionless; a MINIMUM is not, and that is the whole point of carrying
// this (operator ruling 2026-09-06). It lives in the Space so that every
// mutation stays a pure Space -> Space function rather than growing a
// viewport parameter; it is deliberately NOT serialized.
export interface Viewport { w: number; h: number }
export const DEFAULT_VIEWPORT: Viewport = { w: 1440, h: 900 }

// What a tab does on a screen that can only hold one panel (operator ruling
// 2026-09-06): REPLACE swaps the occupant, LAYER covers it and remembers what
// was underneath so closing returns there. Stage two's "crossing" restricted
// to a one-slot screen.
export type OverflowMode = 'replace' | 'layer'
export const DEFAULT_OVERFLOW: OverflowMode = 'replace'

export interface Space {
  v: 4
  leaves: Record<PanelId, Leaf>
  vp: Viewport
  // Panels covered by the current occupant, oldest first. Runtime only: it is
  // where you came from, not part of the layout, so it is never serialized.
  stack: PanelId[]
  /**
   * Member-list element scale. 1 is the designed size; the slider moves the
   * lamp, the honorific, the avatar and the name together.
   *
   * It lives on Space rather than in its own store so it rides the UI-export
   * number: a layout you send someone arrives looking the way you had it,
   * which is the whole point of that number existing.
   */
  memberScale: number
}

// A fractional minimum is device-independent and therefore meaningless: 0.1
// of a 1440px desktop is 144px, and 0.1 of a 390px phone is 39px, which the
// tiler would happily call a valid panel. These are what each panel actually
// needs to be usable, in PIXELS, per axis.
//
// NOT serialized, on purpose. What a panel needs to function is a property of
// the panel, not of a saved layout, so a preset stays portable between a
// desktop and a phone -- and the layout number keeps its v3 format, so hashes
// saved before this change still load.
export const MIN_PX: Record<PanelId, { x: number; y: number }> = {
  sidebar: { x: 180, y: 120 }, // room names have to be readable
  main:    { x: 320, y: 200 }, // a message column; the operator called 0.1 too small
  dock:    { x: 320, y: 158 }, // a DM timeline plus its composer, and the 18px typing bar between (tc.111)
  threads: { x: 240, y: 90 },  // thread titles
  thread:  { x: 300, y: 200 }, // the reading pane
  members: { x: 150, y: 120 }, // avatar plus name
  domain:  { x: 240, y: 160 }, // a canvas
}

export const DEFAULT_MIN = 0.1

// What a panel may not go under along one axis, as a fraction of the space:
// the larger of its own stored fraction and what its pixel minimum works out
// to on this screen. Capped at 1 so an impossible minimum cannot make the
// whole square infeasible on its own.
export function effectiveMin(l: Leaf, axis: Axis, vp: Viewport): number {
  const span = axis === 'x' ? vp.w : vp.h
  const fromPx = span > 0 ? MIN_PX[l.id][axis] / span : 0
  return Math.min(1, Math.max(l.min, fromPx))
}
const EPS = 1e-6
const near = (a: number, b: number) => Math.abs(a - b) < EPS

// The preset: sidebar | (dock over main) | members. Thread and domain exist
// closed. The dock is LOCKED -- its size is guaranteed, which is what "the DM
// wins" needs -- but not pinned: a locked+pinned dock spanning the column is
// a fixed object whose edges freeze the sidebar and member dividers for as
// long as a DM is open, which reads as "the sidebar is broken", not as a
// design. Pinning stays a deliberate choice, and then it freezes exactly that.
// The shipped layout is stated ONCE, as the Classic anchor set (ui/anchors.ts,
// TC_PANELS 3.1): each type's template on its anchor's rect. Side by side is
// the same set with the DM on the anchor beside the chat; while the DM is
// closed the two are the same space, and where it opens is dmMount.
export function defaultSpace(): Space {
  return spaceFromAnchors(CLASSIC)
}

/** A shipped layout: each panel type's template on its anchor's rect. */
export function spaceFromAnchors(set: AnchorSet): Space {
  const leaves = {} as Record<PanelId, Leaf>
  // The order the shipped layout has always listed its leaves in, so the
  // Classic layout is byte-for-byte the one before anchors (checks/anchors).
  for (const id of ['sidebar', 'dock', 'threads', 'main', 'thread', 'members', 'domain'] as PanelId[]) {
    const t = PANEL_TYPES[id].template
    leaves[id] = { id, ...ANCHOR_RECTS[set.anchors[id]], locked: t.locked, pinned: false, open: t.open, min: DEFAULT_MIN, last: null }
  }
  return { v: 4, vp: { ...DEFAULT_VIEWPORT }, stack: [], memberScale: 1, leaves }
}

export function openLeaves(s: Space): Leaf[] {
  return PANEL_IDS.map((id) => s.leaves[id]).filter((l) => l.open)
}

function clone(s: Space): Space {
  const leaves = {} as Record<PanelId, Leaf>
  for (const id of PANEL_IDS) leaves[id] = { ...s.leaves[id], last: s.leaves[id].last ? { ...s.leaves[id].last! } : null }
  return { v: 4, vp: { ...s.vp }, stack: [...s.stack], leaves, memberScale: s.memberScale }
}

const lo = (l: Rect, a: Axis) => (a === 'x' ? l.x0 : l.y0)
const hi = (l: Rect, a: Axis) => (a === 'x' ? l.x1 : l.y1)
const setLo = (l: Rect, a: Axis, v: number) => { if (a === 'x') l.x0 = v; else l.y0 = v }
const setHi = (l: Rect, a: Axis, v: number) => { if (a === 'x') l.x1 = v; else l.y1 = v }
const extent = (l: Rect, a: Axis) => hi(l, a) - lo(l, a)

// Is the tiling valid: every open leaf inside the square with positive size,
// areas summing to one, no two overlapping.
export function validTiling(s: Space): boolean {
  const ls = openLeaves(s)
  let area = 0
  for (const l of ls) {
    if (l.x0 < -EPS || l.y0 < -EPS || l.x1 > 1 + EPS || l.y1 > 1 + EPS) return false
    if (l.x1 - l.x0 <= EPS || l.y1 - l.y0 <= EPS) return false
    area += (l.x1 - l.x0) * (l.y1 - l.y0)
  }
  if (!near(area, 1)) return false
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
    const a = ls[i], b = ls[j]
    const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
    const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
    if (ox > EPS && oy > EPS) return false
  }
  return true
}

// Every divider: an axis and a coordinate strictly inside the space that some
// open leaf edge lies on. Boundaries are not dividers.
export function dividers(s: Space): { axis: Axis; at: number }[] {
  const out: { axis: Axis; at: number }[] = []
  for (const axis of ['x', 'y'] as Axis[]) {
    const coords: number[] = []
    for (const l of openLeaves(s)) for (const c of [lo(l, axis), hi(l, axis)]) {
      if (c > EPS && c < 1 - EPS && !coords.some((k) => near(k, c))) coords.push(c)
    }
    for (const at of coords.sort((a, b) => a - b)) out.push({ axis, at })
  }
  return out
}

// Plan the edge moves a divider push implies, following lock/pin through the
// panels it meets. Returns null when the push cannot be honoured at all.
function plan(s: Space, axis: Axis, at: number, delta: number): Map<number, number> | null {
  const moves = new Map<number, number>() // divider coordinate -> delta
  const queue: { at: number; delta: number }[] = [{ at, delta }]
  while (queue.length) {
    const cur = queue.shift()!
    if (cur.at < EPS || cur.at > 1 - EPS) return null // the wall
    const key = [...moves.keys()].find((k) => near(k, cur.at))
    if (key !== undefined) {
      if (!near(moves.get(key)!, cur.delta)) return null // two different ways
      continue
    }
    moves.set(cur.at, cur.delta)
    for (const l of openLeaves(s)) {
      const onLo = near(lo(l, axis), cur.at), onHi = near(hi(l, axis), cur.at)
      if (!onLo && !onHi) continue
      if (l.locked && l.pinned) return null // a fixed object
      if (l.locked) queue.push({ at: onLo ? hi(l, axis) : lo(l, axis), delta: cur.delta })
      else if (l.pinned) queue.push({ at: onLo ? hi(l, axis) : lo(l, axis), delta: -cur.delta })
    }
  }
  return moves
}

function apply(s: Space, axis: Axis, moves: Map<number, number>): Space {
  const next = clone(s)
  for (const l of openLeaves(next)) {
    for (const [at, d] of moves) {
      if (near(lo(l, axis), at)) setLo(l, axis, lo(l, axis) + d)
      if (near(hi(l, axis), at)) setHi(l, axis, hi(l, axis) + d)
    }
  }
  return next
}

// A minimum is enforced no more precisely than the NUMBER can express it.
// Coordinates are stored at 10 bits (1/1023) and `snap` may move an edge by up
// to two of those steps, so a panel parked exactly on its minimum comes back
// from a save a fraction under it. Without this tolerance that fraction reads
// as "does not fit", reflow corrects it by several pixels, and the layout
// drifts every time it is saved and loaded. Measured: a member list sitting at
// exactly 150px reloaded at 149.56px and was pushed to 154.76px.
const QUANT = 2 / 1023

// Two different questions, and they need different answers.
//
// "May this drag go one step further?" is exact: a push must stop ON the
// minimum, not a hair past it, or every drag overshoots by the tolerance.
//
// "Must this layout be reflowed?" is tolerant, by exactly one quantisation
// step, for the reason above.
export function fits(s: Space, tolerance = 0): boolean {
  if (!validTiling(s)) return false
  return openLeaves(s).every((l) =>
    extent(l, 'x') >= effectiveMin(l, 'x', s.vp) - tolerance - EPS &&
    extent(l, 'y') >= effectiveMin(l, 'y', s.vp) - tolerance - EPS)
}

// Good enough to render and to leave alone: within what the number can say.
export function settled(s: Space): boolean { return fits(s, QUANT) }

function feasible(s: Space): boolean { return fits(s) }

// Tell the space what screen it is on. Does not move anything by itself: a
// smaller screen can make the CURRENT layout infeasible, and what to do about
// that is reflow()'s decision, not this one's.
export function setViewport(s: Space, vp: Viewport): Space {
  const w = Math.max(1, Math.round(vp.w)), h = Math.max(1, Math.round(vp.h))
  if (near(s.vp.w, w) && near(s.vp.h, h)) return s
  const n = clone(s)
  n.vp = { w, h }
  return n
}

// Move the divider on `axis` at `at` by `delta` (fractions of the space).
// Applies the largest feasible part of the push.
export function moveDivider(s: Space, axis: Axis, at: number, delta: number): Space {
  if (near(delta, 0)) return s
  const attempt = (d: number): Space | null => {
    const m = plan(s, axis, at, d)
    if (!m) return null
    const n = apply(s, axis, m)
    return feasible(n) ? n : null
  }
  let result = attempt(delta)
  if (!result) {
    // Bisect toward the wall.
    let good = 0, bad = delta
    for (let i = 0; i < 24; i++) {
      const mid = (good + bad) / 2
      if (attempt(mid)) good = mid; else bad = mid
    }
    if (near(good, 0)) return s
    result = attempt(good)!
  }
  // Remember the vector on every panel the divider touched.
  for (const l of openLeaves(result)) {
    const before = s.leaves[l.id]
    if (!near(extent(before, axis), extent(l, axis)) || !near(lo(before, axis), lo(l, axis))) {
      l.last = { axis, dir: delta > 0 ? 1 : -1 }
    }
  }
  return result
}

// Change a PANEL's extent along an axis. Which edge moves is the ambiguity
// that last-vector-wins settles: the direction of the last drag that touched
// this panel; failing that, the edge nearer the middle of the space.
export function resizePanel(s: Space, id: PanelId, delta: number, axis?: Axis): Space {
  const l = s.leaves[id]
  if (!l.open || l.locked || near(delta, 0)) return s
  const ax: Axis = axis ?? l.last?.axis ?? 'x'
  let dir: Dir
  if (l.last && l.last.axis === ax) dir = l.last.dir
  else dir = (lo(l, ax) + hi(l, ax)) / 2 < 0.5 ? 1 : -1
  // Growing rightward/downward moves the high edge by +delta; growing the
  // other way moves the low edge by -delta.
  return dir === 1 ? moveDivider(s, ax, hi(l, ax), delta) : moveDivider(s, ax, lo(l, ax), -delta)
}

// Push one of a panel's edges. Resolved against the space it is applied to,
// so a drag's later steps find the divider where it now is, not where it was
// when the pointer went down.
export type Side = 'lo' | 'hi'
export function pushEdge(s: Space, id: PanelId, axis: Axis, side: Side, delta: number): Space {
  const l = s.leaves[id]
  if (!l.open) return s
  return moveDivider(s, axis, side === 'hi' ? hi(l, axis) : lo(l, axis), delta)
}

// Where one of a panel's edges is, as a fraction of the space.
export function edgeAt(s: Space, id: PanelId, axis: Axis, side: Side): number {
  const l = s.leaves[id]
  return side === 'hi' ? hi(l, axis) : lo(l, axis)
}

// Put one of a panel's edges AT a position: where a drag wants it, which is
// where the edge was when the pointer went down plus how far the pointer has
// travelled since (launch-polish L29). Resolved against the space it is
// applied to, like pushEdge -- an echo or a reflow mid-drag moves the start,
// not the target.
//
// A TARGET rather than a stream of deltas, because a delta the model refuses
// is lost: pushed into a minimum, the divider stopped while the pointer went
// on, and on the way back the divider moved at once, a wall's width away from
// the pointer that was dragging it. With a target the divider waits at the
// wall and picks the pointer up again where it is.
export function dragEdgeTo(s: Space, id: PanelId, axis: Axis, side: Side, target: number): Space {
  const l = s.leaves[id]
  if (!l.open) return s
  const at = edgeAt(s, id, axis, side)
  return moveDivider(s, axis, at, target - at)
}

export function setFlag(s: Space, id: PanelId, flag: 'locked' | 'pinned', value: boolean): Space {
  if (s.leaves[id][flag] === value) return s
  const n = clone(s)
  n.leaves[id][flag] = value
  return n
}

export function setMin(s: Space, id: PanelId, min: number): Space {
  const n = clone(s)
  n.leaves[id].min = Math.max(0, Math.min(0.5, min))
  return n
}

// Open a closed panel by carving it out of `from`, which must span the same
// cross extent. `fraction` of `from`'s extent along `axis` goes to it, on the
// low side (dock over main, thread left of members) unless `atHigh`.
export function openPanel(s: Space, id: PanelId, from: PanelId, axis: Axis, fraction: number, atHigh = false): Space {
  const l = s.leaves[id], f = s.leaves[from]
  if (l.open || !f.open) return s
  const n = clone(s)
  const t = n.leaves[id], src = n.leaves[from]
  const cut = extent(src, axis) * Math.max(0.05, Math.min(0.9, fraction))
  // Same cross extent as the source.
  const cross: Axis = axis === 'x' ? 'y' : 'x'
  setLo(t, cross, lo(src, cross)); setHi(t, cross, hi(src, cross))
  if (atHigh) {
    setLo(t, axis, hi(src, axis) - cut); setHi(t, axis, hi(src, axis)); setHi(src, axis, hi(src, axis) - cut)
  } else {
    setLo(t, axis, lo(src, axis)); setHi(t, axis, lo(src, axis) + cut); setLo(src, axis, lo(src, axis) + cut)
  }
  t.open = true
  return feasible(n) ? n : s
}

// Open a column tile (dock or thread list) at its rank in the stack. It takes
// `fraction` of the column's height from the region below its rank: tiles
// ranked above stay put; every open tile touching the insertion line within
// the new tile's span is pushed down -- column tiles ranked below move whole,
// the chat and the domain give up the height. The DOCK spans the whole
// region (chat column plus domain): the DM has priority in that space, so an
// open domain loses its top to it. The thread LIST spans the chat column
// only. Refused if anything would go under its minimum.
export function openInColumn(s: Space, id: PanelId, fraction: number): Space {
  if (!COLUMN_STACK.includes(id) || id === 'main' || s.leaves[id].open) return s
  const n = clone(s)
  const main = n.leaves.main
  const span = id === 'dock' ? regionX(n) : { x0: main.x0, x1: main.x1 }
  const top = Math.min(...COLUMN_STACK.filter((k) => n.leaves[k].open).map((k) => n.leaves[k].y0))
  const h = (main.y1 - top) * Math.max(0.05, Math.min(0.6, fraction))
  const rank = COLUMN_STACK.indexOf(id)
  let y = top
  // A side-mounted DM window stands beside the column, top to bottom: it is
  // not above anything in it (TC_PANELS 3).
  const side = dockSide(n)
  for (const k of COLUMN_STACK.slice(0, rank)) if (n.leaves[k].open && !(k === 'dock' && side)) y = Math.max(y, n.leaves[k].y1)
  // The column moves by RANK: every open tile ranked below shifts down by h --
  // lower column tiles whole, the chat by its top edge -- whether or not it
  // touches the insertion line (the tile under a translated list does not).
  for (const k of COLUMN_STACK.slice(rank + 1)) {
    const l = n.leaves[k]
    if (!l.open) continue
    if (k === 'main') l.y0 += h; else { l.y0 += h; l.y1 += h }
  }
  // The domain is not in the column; it yields its top only where the new
  // tile actually spans it (the dock does, the list does not).
  const d = n.leaves.domain
  if (d.open && d.x0 < span.x1 - EPS && d.x1 > span.x0 + EPS && near(d.y0, y)) d.y0 += h
  Object.assign(n.leaves[id], { x0: span.x0, x1: span.x1, y0: y, y1: y + h, open: true })
  return feasible(n) ? n : s
}

// Close a column tile: every open tile touching its bottom edge within its
// span comes up by its height -- lower-ranked column tiles move whole, the
// chat and the domain grow into it -- so the thread list stays attached to
// whatever is above it and nothing is left unclaimed.
function closeInColumnGeom(s: Space, id: PanelId): Space | null {
  if (id === 'dock' && dockSide(s)) return closeDockSideGeom(s)
  if (!COLUMN_STACK.includes(id) || id === 'main' || !s.leaves[id].open) return null
  const n = clone(s)
  const t = n.leaves[id]
  const h = t.y1 - t.y0
  const rank = COLUMN_STACK.indexOf(id)
  for (const k of COLUMN_STACK.slice(rank + 1)) {
    const l = n.leaves[k]
    if (!l.open) continue
    if (k === 'main') l.y0 -= h; else { l.y0 -= h; l.y1 -= h }
  }
  const d = n.leaves.domain
  if (d.open && d.x0 < t.x1 - EPS && d.x1 > t.x0 + EPS && near(d.y0, t.y1)) d.y0 -= h
  t.open = false
  return n
}

export function closeInColumn(s: Space, id: PanelId): Space {
  const n = closeInColumnGeom(s, id)
  return n && feasible(n) ? n : s
}

// The chat region's x-extent: the column plus the domain. A top-mounted dock
// spans exactly this; a side-mounted one stands to its right.
function chatX(s: Space): { x0: number; x1: number } {
  const m = s.leaves.main
  const d = s.leaves.domain
  return { x0: m.x0, x1: d.open ? Math.max(m.x1, d.x1) : m.x1 }
}

// The region's x-extent: the chat region, and a side-mounted dock with it.
// What the thread view opens to the right of.
function regionX(s: Space): { x0: number; x1: number } {
  const r = chatX(s)
  return dockSide(s) ? { x0: r.x0, x1: Math.max(r.x1, s.leaves.dock.x1) } : r
}

// ---------------------------------------------------------------------------
// The DM window mounted at the SIDE (TC_PANELS 3, "2a", board #1896): it
// slides out from the right of the chat region and stands beside the chat,
// top to bottom, so the two conversations sit side by side; the thread list
// keeps the top of the chat column, and an open thread view is a third panel
// on the same row. Where it is mounted is the person's choice
// (client/interfacePrefs.ts `dmMount`); whether the dock IS side-mounted is
// read off the geometry, so a saved layout carries it with no field of its own.
// ---------------------------------------------------------------------------

/** The dock is open and stands beside the chat column, top to bottom. */
export function dockSide(s: Space): boolean {
  const d = s.leaves.dock
  const m = s.leaves.main
  return d.open && m.open && near(d.y1, m.y1) && d.x0 >= m.x1 - EPS
}

// The tiles of the chat region, mapped by one affine map of the x axis that
// keeps the region's left edge: every open one changes width in proportion,
// so the tiling holds in every band by construction (openThreadView says why).
function mapChatX(n: Space, x0: number, from: number, to: number) {
  const k = from > EPS ? to / from : 1
  for (const id of ['threads', 'main', 'domain'] as PanelId[]) {
    const l = n.leaves[id]
    if (!l.open) continue
    l.x0 = x0 + (l.x0 - x0) * k
    l.x1 = x0 + (l.x1 - x0) * k
  }
}

/**
 * Open the dock at the side: it takes `fraction` of the chat region's width
 * from the chat (and the thread list and domain above and beside it, in
 * proportion), never from the member list or the sidebar -- the dead space it
 * fills is the chat's (no-forced-reflow-law). Refused if anything would go
 * under its minimum; openDock then mounts it on top instead.
 */
export function openDockSide(s: Space, fraction: number): Space {
  if (s.leaves.dock.open || !s.leaves.main.open) return s
  const n = clone(s)
  const r = chatX(n)
  const span = r.x1 - r.x0
  const w = span * Math.max(0.2, Math.min(0.6, fraction))
  const top = Math.min(...COLUMN_STACK.filter((k) => n.leaves[k].open).map((k) => n.leaves[k].y0))
  mapChatX(n, r.x0, span, span - w)
  Object.assign(n.leaves.dock, { x0: r.x1 - w, x1: r.x1, y0: top, y1: n.leaves.main.y1, open: true })
  return feasible(n) ? n : s
}

// Closing hands the width back the way it was taken: the chat region grows
// to the dock's right edge by the same affine map, so nothing else moves.
function closeDockSideGeom(s: Space): Space | null {
  if (!dockSide(s)) return null
  const n = clone(s)
  const d = n.leaves.dock
  const r = chatX(n)
  mapChatX(n, r.x0, r.x1 - r.x0, d.x1 - r.x0)
  d.open = false
  return n
}

export type DmMount = 'side' | 'top'

/** The fraction a side-mounted dock opens at: of the chat region's width. */
export const DOCK_SIDE_FRACTION = 0.42
/** The fraction a top-mounted dock opens at: of the column's height. */
export const DOCK_TOP_FRACTION = 0.28

/**
 * Open the dock where the person mounts it. A window too narrow for two
 * chats side by side cannot hold the side mount (the chat and the DM each
 * have a minimum width); the DM then opens on top, where it always fits --
 * the layout model's own limit, as a phone is one slot (CLAUDE.md), not a
 * failure. The DM opening at all is what matters: one arrived.
 */
export function openDock(s: Space, mount: DmMount): Space {
  if (mount === 'side') {
    const n = openDockSide(s, DOCK_SIDE_FRACTION)
    if (n !== s) return n
  }
  return openInColumn(s, 'dock', DOCK_TOP_FRACTION)
}

/**
 * How the dock is DRAWN: beside the chat or across its top. Open, the
 * geometry says; closed, the person's mount does, so a closing side dock
 * keeps sliding out to the right instead of jumping to the top as it goes.
 * One decision for the dock, its tab and the row they sit in (D-tc01).
 */
export function dockDrawnSide(s: Space, mount: DmMount): boolean {
  return s.leaves.dock.open ? dockSide(s) : mount === 'side'
}

/**
 * The side-mounted dock's width as a share of what <main> spans: the chat
 * region and the dock (the thread view and member list stand outside it).
 */
export function dockSideShare(s: Space): number {
  if (!dockSide(s)) return 0
  const d = s.leaves.dock
  return (d.x1 - d.x0) / Math.max(1e-6, d.x1 - s.leaves.main.x0)
}

/** Close the dock, wherever it is mounted. */
export function closeDock(s: Space): Space {
  return closeInColumn(s, 'dock')
}

/**
 * Move an open dock to the mount the person chose, keeping it open. Nothing
 * when it is closed or already there.
 */
export function remountDock(s: Space, mount: DmMount): Space {
  if (!s.leaves.dock.open || dockSide(s) === (mount === 'side')) return s
  const closed = closeDock(s)
  if (closed === s) return s
  const n = openDock(closed, mount)
  return n.leaves.dock.open ? n : s
}

// Open the DOMAIN as a tile to the right of the chat column, below the dock.
// It takes `fraction` of the region's width from the thread list and the
// chat (the dock keeps its span, so the domain's top is the dock's bottom --
// it owns its space "up past the thread list"). Refused if the column would
// go under the chat's minimum.
export function openDomain(s: Space, fraction: number): Space {
  const n = openDomainAt(s, fraction)
  if (n !== s || !dockSide(s)) return n
  // Beside a side-mounted DM window the chat region can be too narrow for the
  // chat and the domain at their minimums. The DM then moves to the top,
  // where it spans the region, and the domain opens below it: the same limit
  // openDock meets, met the same way -- the domain button never does nothing.
  const top = remountDock(s, 'top')
  return top === s ? s : (() => { const t = openDomainAt(top, fraction); return t === top ? s : t })()
}

function openDomainAt(s: Space, fraction: number): Space {
  if (s.leaves.domain.open) return s
  const n = clone(s)
  // A side-mounted dock is not over the chat region: the domain opens in
  // that region, beside the chat, and the dock stays where it is.
  const r = chatX(n)
  const w = (r.x1 - r.x0) * Math.max(0.2, Math.min(0.6, fraction))
  const top = n.leaves.dock.open && !dockSide(n) ? n.leaves.dock.y1 : Math.min(...COLUMN_STACK.filter((k) => n.leaves[k].open).map((k) => n.leaves[k].y0))
  for (const k of ['threads', 'main'] as PanelId[]) if (n.leaves[k].open) n.leaves[k].x1 = r.x1 - w
  Object.assign(n.leaves.domain, { x0: r.x1 - w, x1: r.x1, y0: top, y1: n.leaves.main.y1, open: true })
  return feasible(n) ? n : s
}

function closeDomainGeom(s: Space): Space | null {
  if (!s.leaves.domain.open) return null
  const n = clone(s)
  const d = n.leaves.domain
  // Whatever sits on its left edge and overlaps it vertically takes the
  // width back -- otherwise the domain leaves a hole behind (fuzz-found).
  for (const l of openLeaves(n)) {
    if (l.id === 'domain') continue
    const overlapsY = l.y0 < d.y1 - EPS && l.y1 > d.y0 + EPS
    if (overlapsY && near(l.x1, d.x0)) l.x1 = d.x1
  }
  d.open = false
  return n
}

export function closeDomain(s: Space): Space {
  const n = closeDomainGeom(s)
  return n && feasible(n) ? n : s
}

// Open the THREAD VIEW (the reading pane) as a full-height tile between the
// region and the member list. It takes `fraction` of the region's width from
// EVERY tile in the region -- dock, thread list, chat, domain -- because it
// owns its entire vertical space, period.
export function openThreadView(s: Space, fraction: number): Space {
  const n = openThreadViewAt(s, fraction)
  return n !== s || !dockSide(s) || s.leaves.domain.open ? n : openThreadViewSide(s, fraction)
}

// Side by side, the proportional squeeze below can refuse where the row has
// room: it shrinks the chat and the DM window together, and the DM reaches
// its minimum while the chat still has width to give (at 1440px, chat 560
// and DM 405 cannot both give a 300px thread in proportion; 240 + 85 can).
// So the thread takes its width from the chat first, then from the DM, each
// only down to its own minimum, and opens no wider than that leaves.
function openThreadViewSide(s: Space, fraction: number): Space {
  if (s.leaves.thread.open) return s
  const n = clone(s)
  const r = regionX(n)
  const want = (r.x1 - r.x0) * Math.max(0.2, Math.min(0.6, fraction))
  const m = n.leaves.main, t = n.leaves.threads, d = n.leaves.dock
  const colMin = Math.max(effectiveMin(m, 'x', n.vp), t.open ? effectiveMin(t, 'x', n.vp) : 0)
  const fromCol = Math.max(0, (m.x1 - m.x0) - colMin)
  const fromDock = Math.max(0, (d.x1 - d.x0) - effectiveMin(d, 'x', n.vp))
  const w = Math.min(want, fromCol + fromDock)
  if (w < effectiveMin(n.leaves.thread, 'x', n.vp) - EPS) return s
  const colX1 = m.x1 - Math.min(fromCol, w)
  m.x1 = colX1
  if (t.open) t.x1 = colX1
  Object.assign(d, { x0: colX1, x1: r.x1 - w })
  Object.assign(n.leaves.thread, { x0: r.x1 - w, x1: r.x1, y0: 0, y1: 1, open: true })
  return feasible(n) ? n : s
}

function openThreadViewAt(s: Space, fraction: number): Space {
  if (s.leaves.thread.open) return s
  const n = clone(s)
  const r = regionX(n)
  const span = r.x1 - r.x0
  const w = span * Math.max(0.2, Math.min(0.6, fraction))
  // Squeeze the WHOLE region into what is left, by an affine map of the x
  // axis. Every open panel in the region shrinks in proportion and the tiling
  // is preserved exactly, in every horizontal band, by construction.
  //
  // It used to take the whole of w from the panels whose right edge touched
  // the region. That works while the chat is the only thing there, and it
  // silently refuses the moment the DOMAIN is out: the domain is then the only
  // panel on that edge and it cannot spare a whole reading pane above its own
  // 240px minimum -- so a thread opened with the domain out did nothing at all,
  // on every screen size and at every fraction. The width was available the
  // whole time; it was never asked of the panel to the LEFT. Found writing
  // U2's check, 2026-09-15, and it made the case in the operator's own
  // description of the feature unreachable by clicking.
  const k = span > EPS ? (span - w) / span : 1
  for (const id of ['dock', 'threads', 'main', 'domain'] as PanelId[]) {
    const l = n.leaves[id]
    if (!l.open) continue
    l.x0 = r.x0 + (l.x0 - r.x0) * k
    l.x1 = r.x0 + (l.x1 - r.x0) * k
  }
  Object.assign(n.leaves.thread, { x0: r.x1 - w, x1: r.x1, y0: 0, y1: 1, open: true })
  return feasible(n) ? n : s
}

function closeThreadViewGeom(s: Space): Space | null {
  if (!s.leaves.thread.open) return null
  const n = clone(s)
  const t = n.leaves.thread
  if (dockSide(n)) {
    // Side by side, the region hands the width back the way openThreadView
    // took it, in proportion: otherwise the DM window, the one tile on the
    // region's right edge, would take all of it and the chat none.
    const r = regionX(n)
    const k = r.x1 - r.x0 > EPS ? (t.x1 - r.x0) / (r.x1 - r.x0) : 1
    for (const id of ['dock', 'threads', 'main', 'domain'] as PanelId[]) {
      const l = n.leaves[id]
      if (!l.open) continue
      l.x0 = r.x0 + (l.x0 - r.x0) * k
      l.x1 = r.x0 + (l.x1 - r.x0) * k
    }
    t.open = false
    return n
  }
  for (const k of ['dock', 'threads', 'main', 'domain'] as PanelId[]) {
    const l = n.leaves[k]
    if (l.open && near(l.x1, t.x0)) l.x1 = t.x1
  }
  t.open = false
  return n
}

export function closeThreadView(s: Space): Space {
  const n = closeThreadViewGeom(s)
  return n && feasible(n) ? n : s
}

// Close a panel: its space goes to the neighbour that shares its full edge
// along the panel's last axis (or x), so the tiling stays whole.
export function closePanel(s: Space, id: PanelId): Space {
  const l = s.leaves[id]
  if (!l.open) return s
  const n = clone(s)
  const t = n.leaves[id]
  const axes: Axis[] = l.last ? [l.last.axis, l.last.axis === 'x' ? 'y' : 'x'] : ['x', 'y']
  for (const axis of axes) {
    const cross: Axis = axis === 'x' ? 'y' : 'x'
    for (const nb of openLeaves(n)) {
      if (nb.id === id) continue
      const sameCross = near(lo(nb, cross), lo(t, cross)) && near(hi(nb, cross), hi(t, cross))
      if (!sameCross) continue
      if (near(lo(nb, axis), hi(t, axis))) { setLo(nb, axis, lo(t, axis)); t.open = false; return n }
      if (near(hi(nb, axis), lo(t, axis))) { setHi(nb, axis, hi(t, axis)); t.open = false; return n }
    }
  }
  return s // nothing can take the space; it stays open
}

// --- reflow ---------------------------------------------------------------
// A shrinking screen does not refuse to be shrunk. When the viewport can no
// longer hold what is open, panels are SHED in this order until the rest fit.
//
// `main` is never shed: something has to hold the content. The order below is
// the first half of the priority question in UI_REAL_ESTATE section 3 (which
// panel wins when only one fits); when that is ruled, this constant is the
// place it lands. Shedding uses the ungated geometry on purpose -- the gated
// close refuses to act on a space that is already too small, which is exactly
// the space reflow is called on.
export const SHED_ORDER: PanelId[] = ['members', 'domain', 'threads', 'thread', 'dock', 'sidebar']

function shed(s: Space, id: PanelId): Space | null {
  if (!s.leaves[id].open) return null
  if (id === 'domain') return closeDomainGeom(s)
  if (id === 'thread') return closeThreadViewGeom(s)
  if (COLUMN_STACK.includes(id) && id !== 'main') return closeInColumnGeom(s, id)
  const n = closePanel(s, id)
  return n === s ? null : n
}

// How far every open leaf falls under its minimum, summed over both axes.
// Zero means the space fits.
function deficit(s: Space): number {
  let d = 0
  for (const l of openLeaves(s)) for (const axis of ['x', 'y'] as Axis[]) {
    const need = effectiveMin(l, axis, s.vp) - extent(l, axis)
    if (need > 0) d += need
  }
  return d
}

// A divider push WITHOUT the feasibility gate. relax is only ever called on a
// space that is already too small, and the gated push refuses every move on
// such a space -- including the moves that would fix it.
function pushUngated(s: Space, axis: Axis, at: number, delta: number): Space | null {
  const m = plan(s, axis, at, delta)
  if (!m) return null
  const n = apply(s, axis, m)
  return validTiling(n) ? n : null
}

// Take the deficit out of neighbours that have slack, before anything is shed
// (operator ruling 2026-09-06). A layout a little too big for its screen
// should give ground, not lose a panel. Greedy: each round applies the single
// push that reduces the total deficit most, so it terminates and is
// deterministic. Panels that cannot be helped are left to reflow to shed.
export function relax(s: Space): Space {
  let cur = s
  for (let round = 0; round < 8; round++) {
    if (deficit(cur) <= EPS) return cur
    let best = cur, bestD = deficit(cur)
    for (const l of openLeaves(cur)) {
      for (const axis of ['x', 'y'] as Axis[]) {
        const need = effectiveMin(l, axis, cur.vp) - extent(l, axis)
        if (need <= EPS) continue
        // Grow it either way: push the high edge out, or the low edge back.
        for (const [at, d] of [[hi(l, axis), need], [lo(l, axis), -need]] as [number, number][]) {
          const n = pushUngated(cur, axis, at, d)
          if (!n) continue
          const nd = deficit(n)
          if (nd < bestD - EPS) { best = n; bestD = nd }
        }
      }
    }
    if (best === cur) return cur
    cur = best
  }
  return cur
}

// The terminal state: one panel owns the whole square and everything else is
// closed. This is the operator's mobile model ("only one screen would ever be
// up at a time") reached as a limit rather than as a separate mode, and it is
// also the only honest answer when a panel cannot be shed by the neighbour
// rule -- a full-height sidebar beside a chat that a dock has shortened has no
// neighbour sharing its cross extent, so closePanel legitimately refuses and
// the shed loop would otherwise stall with two panels that cannot both fit.
function soleOccupant(s: Space, id: PanelId): Space {
  const n = clone(s)
  for (const k of PANEL_IDS) {
    const l = n.leaves[k]
    if (k === id) { l.x0 = 0; l.y0 = 0; l.x1 = 1; l.y1 = 1; l.open = true }
    else l.open = false
  }
  return n
}

// Shed until the space fits its viewport. Returns the space untouched when it
// already fits; falls back to a single panel when shedding cannot get there.
// A screen can simply be too small for any minimum, and reporting that as a
// refusal would freeze the UI rather than degrade it.
export function reflow(s: Space): Space {
  if (settled(s)) return s
  // Give ground before losing a panel.
  let cur = relax(s)
  if (settled(cur)) return cur
  for (const id of SHED_ORDER) {
    const next = shed(cur, id)
    if (!next) continue
    cur = next
    if (settled(cur)) return cur
  }
  // Which panel survives is the priority question (UI_REAL_ESTATE section 3,
  // question 9). Until that is ruled it is the chat, because that is what the
  // window is for.
  return soleOccupant(cur, 'main')
}

// --- one-slot screens: replace or layer ------------------------------------

// True when this screen cannot hold the chat and anything else beside it.
export function singleSlot(s: Space): boolean {
  const mainMin = effectiveMin(s.leaves.main, 'x', s.vp)
  let smallest = Infinity
  for (const id of PANEL_IDS) {
    if (id === 'main') continue
    smallest = Math.min(smallest, effectiveMin(s.leaves[id], 'x', s.vp))
  }
  return mainMin + smallest > 1 + EPS
}

// Bring a panel up on a one-slot screen. REPLACE forgets what was there;
// LAYER remembers it so dismiss() can come back to it.
export function present(s: Space, id: PanelId, mode: OverflowMode = DEFAULT_OVERFLOW): Space {
  const open = openLeaves(s)
  const sole = open.length === 1 ? open[0].id : null
  const n = soleOccupant(s, id)
  n.stack = mode === 'layer' && sole !== null && sole !== id ? [...s.stack, sole] : []
  return n
}

// Close the panel that is up. LAYER pops back to whatever it covered; REPLACE
// has nothing to go back to and falls to the chat.
export function dismiss(s: Space, id: PanelId, mode: OverflowMode = DEFAULT_OVERFLOW): Space {
  if (!s.leaves[id].open) return s
  if (mode === 'layer' && s.stack.length > 0) {
    const stack = [...s.stack]
    const back = stack.pop()!
    const n = soleOccupant(s, back)
    n.stack = stack
    return n
  }
  const n = soleOccupant(s, 'main')
  n.stack = []
  return n
}

// The room list and the member list run the full height of the screen at
// its two sides; everything between them is the middle (the chat, and
// whatever is stacked over it or opened beside it).
//
// Collapsed on a desktop (Developer, 2026-12-02), a side list's width goes to
// EVERY panel along its inner edge, so the chat widens into the freed space
// and nothing else moves (memory no-forced-reflow-law). closePanel cannot do
// this whenever the middle is divided -- a DM open over the chat, say -- since
// it needs one neighbour sharing the whole edge, and it leaves the list open.
export function collapseSide(s: Space, id: 'sidebar' | 'members'): Space {
  const l = s.leaves[id]
  if (!l.open) return s
  const n = clone(s)
  const t = n.leaves[id]
  const inner = id === 'sidebar' ? t.x1 : t.x0
  const along = openLeaves(n).filter((nb) => nb.id !== id && near(id === 'sidebar' ? nb.x0 : nb.x1, inner) && nb.y1 > t.y0 + EPS && nb.y0 < t.y1 - EPS)
  if (along.length === 0) return s
  for (const nb of along) {
    if (id === 'sidebar') nb.x0 = t.x0
    else nb.x1 = t.x1
  }
  t.open = false
  return validTiling(n) && feasible(n) ? n : s
}

// Expanded again: at the width it was collapsed at, which the closed leaf
// still holds, taken back from every panel along the edge it gave it to.
// Refused -- the caller then tries something smaller -- when that would put
// anything under its minimum.
export function expandSide(s: Space, id: 'sidebar' | 'members', width: number): Space {
  if (s.leaves[id].open || !(width > EPS) || width >= 1) return s
  const n = clone(s)
  const t = n.leaves[id]
  const outer = id === 'sidebar' ? t.x0 : t.x1
  const along = openLeaves(n).filter((nb) => near(id === 'sidebar' ? nb.x0 : nb.x1, outer) && nb.y1 > t.y0 + EPS && nb.y0 < t.y1 - EPS)
  if (along.length === 0) return s
  if (id === 'sidebar') {
    t.x1 = t.x0 + width
    for (const nb of along) nb.x0 = t.x1
  } else {
    t.x0 = t.x1 - width
    for (const nb of along) nb.x1 = t.x0
  }
  t.open = true
  return validTiling(n) && feasible(n) ? n : s
}

// The width a side list comes back at when nothing better is known: the
// default layout's.
const SIDE_DEFAULT_WIDTH = { sidebar: 0.18, members: 0.15 } as const

// The room list and the member list come back the way the reflow or the
// user took them (operator, 2026-09-29: on a phone "user list, room list,
// nothing shows"). A one-slot screen presents them as the one panel up. A
// wider screen puts them back beside the middle at the width they had,
// then at the default width, then carved out of the chat alone; if none of
// that fits -- the reason reflow shed them -- they are presented alone
// rather than the tab doing nothing.
export function bringBackPanel(s: Space, id: 'sidebar' | 'members', mode: OverflowMode): Space {
  if (s.leaves[id].open) return s
  if (singleSlot(s)) return present(s, id, mode)
  const kept = extent(s.leaves[id], 'x')
  for (const w of kept > EPS ? [kept, SIDE_DEFAULT_WIDTH[id]] : [SIDE_DEFAULT_WIDTH[id]]) {
    const n = expandSide(s, id, w)
    if (n !== s) return n
  }
  const n = id === 'sidebar' ? openPanel(s, 'sidebar', 'main', 'x', 0.22) : openPanel(s, 'members', 'main', 'x', 0.2, true)
  return n === s ? present(s, id, mode) : n
}

// Put one back. Alone on screen it dismisses to what it covered (or the
// chat); beside the middle it collapses into it, and closes like any panel
// where that cannot be done.
export function putAwayPanel(s: Space, id: 'sidebar' | 'members', mode: OverflowMode): Space {
  if (!s.leaves[id].open) return s
  const open = openLeaves(s)
  if (open.length === 1) return dismiss(s, id, mode)
  const n = collapseSide(s, id)
  return n !== s ? n : closePanel(s, id)
}

// --- what is a layout, and what is only this screen's view of one ---------
// Operator, 2026-09-29: "toggling a panel left and right while on mobile also
// hides it permanently on desktop." The layout is ONE number in account data,
// shared by every device. On a phone, putting the room list or the member
// list up as the whole screen (present) and back (dismiss) is which panel is
// showing right now -- a view, not a layout anyone chose -- and saving it
// handed the desktop a layout with one panel open, which reflow (it only
// ever sheds) could never widen again.

/** One panel open, and it is not the chat: a phone's momentary view. */
export function loneAside(s: Space): boolean {
  return openLeaves(s).length === 1 && !s.leaves.main.open
}

/**
 * Is moving from `prev` to `next` only this screen's view -- never saved?
 * Anything on a one-slot screen; putting a panel up alone; and coming back
 * from one (dismiss lands on the chat alone, which on a wide screen would
 * otherwise read as a choice).
 */
export function isMomentary(prev: Space, next: Space): boolean {
  return singleSlot(next) || loneAside(next) || loneAside(prev)
}

/**
 * A stored layout with one list open and nothing else was saved by a phone
 * before the rule above existed. Read on a screen that holds more, it is not
 * the user's layout -- it is the damage -- and the default stands in for it.
 * On a one-slot screen it is harmless and is left alone. The chat alone is
 * NOT damage: a desktop with both side lists collapsed is that layout, chosen
 * and remembered (Developer, 2026-12-02).
 */
export function damagedByPhone(stored: Space): boolean {
  return loneAside(stored) && !singleSlot(stored)
}

// --- the number -----------------------------------------------------------
// Per leaf: x0,y0,x1,y1 at 10 bits each (1/1023), flags open|pinned|locked
// (3 bits), min at 6 bits (1/63), last axis+dir (3 bits: none/x-/x+/y-/y+).
// Seven leaves in PANEL_IDS order, version 3 first, checksum byte last.
const Q = 1023n
const LEAF_BITS = 40n + 3n + 6n + 3n

// Member scale, stored in 6 bits across its whole range. Clamped rather than
// rejected: a hand-typed number is still a layout, and refusing the entire code
// over one out-of-range field would throw away six panels of geometry.
export const MEMBER_SCALE_MIN = 0.6
export const MEMBER_SCALE_MAX = 2
const SCALE_STEPS = 63
export function clampMemberScale(v: number): number {
  if (!Number.isFinite(v)) return 1
  return Math.min(MEMBER_SCALE_MAX, Math.max(MEMBER_SCALE_MIN, v))
}
function scaleBits(v: number): bigint {
  const t = (clampMemberScale(v) - MEMBER_SCALE_MIN) / (MEMBER_SCALE_MAX - MEMBER_SCALE_MIN)
  return BigInt(Math.round(t * SCALE_STEPS))
}
function scaleFromBits(b: number): number {
  return MEMBER_SCALE_MIN + (b / SCALE_STEPS) * (MEMBER_SCALE_MAX - MEMBER_SCALE_MIN)
}

function q(v: number): bigint { return BigInt(Math.max(0, Math.min(1023, Math.round(v * 1023)))) }
function checksum(x: bigint): bigint { let s = 0n, v = x; while (v > 0n) { s = (s + (v & 0xffn)) & 0xffn; v >>= 8n } return s }

export function serialize(s: Space): string {
  // Version 4 = version 3 plus the member scale. The scale sits immediately
  // after the version marker, so a decoder that has consumed every leaf finds
  // scale-then-version left over and can tell the two formats apart.
  let acc = 4n
  acc = (acc << 6n) | scaleBits(s.memberScale)
  for (const id of PANEL_IDS) {
    const l = s.leaves[id]
    const last = l.last ? BigInt((l.last.axis === 'x' ? 1 : 3) + (l.last.dir === 1 ? 1 : 0)) : 0n
    const flags = (l.open ? 4n : 0n) | (l.pinned ? 2n : 0n) | (l.locked ? 1n : 0n)
    // FLOOR, not round: the stored fraction must never come back STRICTER
    // than it went in. At 6 bits, 0.1 rounds to 13/126 = 0.1032, so a member
    // list saved at exactly its 150px minimum reloaded needing 154.8px, was
    // therefore too small the moment it loaded, and got pushed 5px wider every
    // round trip. Rounding down can only ever relax it, and MIN_PX is the real
    // floor now anyway.
    const min = BigInt(Math.floor(Math.max(0, Math.min(0.5, l.min)) * 126))
    let chunk = (((q(l.x0) << 10n) | q(l.y0)) << 20n) | (q(l.x1) << 10n) | q(l.y1)
    chunk = (chunk << 3n) | flags
    chunk = (chunk << 6n) | min
    chunk = (chunk << 3n) | last
    acc = (acc << LEAF_BITS) | chunk
  }
  acc = (acc << 8n) | checksum(acc)
  return acc.toString(10)
}

export function deserialize(code: string, vp?: Viewport): Space | null {
  const t = code.trim()
  if (!/^\d{1,120}$/.test(t)) return null
  let acc: bigint
  try { acc = BigInt(t) } catch { return null }
  const sum = acc & 0xffn
  acc >>= 8n
  if (checksum(acc) !== sum) return null
  const s = defaultSpace()
  // A preset saved on a desktop is routinely loaded on a phone, so the code
  // is decoded against the screen it is arriving on, not the one it was made
  // on. The caller reflows; validity here is still pure geometry.
  if (vp) s.vp = { w: Math.max(1, Math.round(vp.w)), h: Math.max(1, Math.round(vp.h)) }
  for (const id of [...PANEL_IDS].reverse()) {
    const chunk = acc & ((1n << LEAF_BITS) - 1n)
    acc >>= LEAF_BITS
    const last = Number(chunk & 7n)
    const min = Number((chunk >> 3n) & 63n) / 126
    const flags = Number((chunk >> 9n) & 7n)
    const rect = chunk >> 12n
    const y1 = Number(rect & Q) / 1023, x1 = Number((rect >> 10n) & Q) / 1023
    const y0 = Number((rect >> 20n) & Q) / 1023, x0 = Number((rect >> 30n) & Q) / 1023
    const l = s.leaves[id]
    Object.assign(l, { x0, y0, x1, y1, min, locked: !!(flags & 1), pinned: !!(flags & 2), open: !!(flags & 4) })
    l.last = last === 0 ? null : { axis: last <= 2 ? 'x' : 'y', dir: last % 2 === 0 ? 1 : -1 }
  }
  // WHAT IS LEFT decides the version, and a v3 code must still load: people
  // have these numbers written down. v4 leaves scale-then-4; v3 leaves just 3.
  if ((acc >> 6n) === 4n) {
    s.memberScale = clampMemberScale(scaleFromBits(Number(acc & 63n)))
  } else if (acc === 3n) {
    s.memberScale = 1
  } else {
    return null
  }
  // Quantisation can leave a hair of overlap; snap coincident edges together.
  return validTiling(snap(s)) ? snap(s) : null
}

// Snap edge coordinates that quantisation split apart back onto one line.
function snap(s: Space): Space {
  const n = clone(s)
  for (const axis of ['x', 'y'] as Axis[]) {
    const coords: number[] = []
    for (const l of openLeaves(n)) for (const c of [lo(l, axis), hi(l, axis)]) {
      const k = coords.find((v) => Math.abs(v - c) < 2 / 1023)
      if (k === undefined) coords.push(c)
    }
    for (const l of openLeaves(n)) {
      const a = coords.find((v) => Math.abs(v - lo(l, axis)) < 2 / 1023)!
      const b = coords.find((v) => Math.abs(v - hi(l, axis)) < 2 / 1023)!
      setLo(l, axis, a < 2 / 1023 ? 0 : a); setHi(l, axis, b > 1 - 2 / 1023 ? 1 : b)
    }
  }
  return n
}

export function leafRect(s: Space, id: PanelId): Rect { const l = s.leaves[id]; return { x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 } }
