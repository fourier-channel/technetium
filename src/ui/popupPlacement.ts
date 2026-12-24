// ---------------------------------------------------------------------------
// Where an attached popup goes: the geometry, pure, so the check suite can
// hold it without a DOM (launch-polish L5).
//
// "The 'expose tags' button unfurling to the right, with a true attached
// popup behavior that covers the user list if needed -- don't constrain it to
// its own panel" (operator, 2026-09-24). So the popup's top-left sits ON the
// control that opened it and it grows rightward and downward from there, over
// whatever is beside it. It is clamped only by the WINDOW, never by the panel
// the control lives in: a popup near the right edge slides left just far
// enough to stay whole, one near the bottom slides up, and one taller than the
// window is capped and scrolls.
//
// Mirrors the booru's gallery tag pop (modulation_gallery_tagpop.js), which
// also flips and clamps against the viewport rather than its card.
// ---------------------------------------------------------------------------

export interface AnchorRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Size {
  w: number
  h: number
}

export interface Placement {
  x: number
  y: number
  /** Cap on the popup's height, so it never runs off the window. */
  maxH: number
}

export const POPUP_MARGIN = 8
/** Clear space kept between a popup and the dock (and a dock control). */
export const DOCK_GAP = 6

export function placeUnfurl(
  anchor: AnchorRect,
  size: Size,
  vp: Size,
  margin = POPUP_MARGIN,
  avoid: AnchorRect | null = null,
): Placement {
  const maxH = Math.max(0, vp.h - 2 * margin)
  const h = Math.min(size.h, maxH)
  // Rightward from the control; slid left only as far as the window demands,
  // and never past the left margin.
  let x = anchor.left
  if (x + size.w > vp.w - margin) x = vp.w - margin - size.w
  x = Math.max(margin, x)
  // Downward from the control; slid up only as far as the window demands.
  let y = anchor.top
  if (y + h > vp.h - margin) y = vp.h - margin - h
  y = Math.max(margin, y)
  return clearOf({ x: Math.round(x), y: Math.round(y), maxH }, size, vp, avoid, margin)
}

// Beside its control and never over it: the dock's panels (board #1488). The
// dock sits in a corner the person chose, and a panel opened over it would
// hide the very button that closes it. Below the control when it fits, else
// above when that fits, else on the roomier side with its height capped to
// that side. Horizontally as placeUnfurl: rightward, slid left only as far as
// the window demands.
export function placeClear(
  anchor: AnchorRect,
  size: Size,
  vp: Size,
  margin = POPUP_MARGIN,
  gap = DOCK_GAP,
  avoid: AnchorRect | null = null,
): Placement {
  let x = anchor.left
  if (x + size.w > vp.w - margin) x = vp.w - margin - size.w
  x = Math.max(margin, x)
  const below = Math.max(0, vp.h - margin - (anchor.bottom + gap))
  const above = Math.max(0, anchor.top - gap - margin)
  const r = (y: number, maxH: number) =>
    clearOf({ x: Math.round(x), y: Math.round(y), maxH: Math.floor(maxH) }, size, vp, avoid, margin, gap)
  if (size.h <= below) return r(anchor.bottom + gap, below)
  if (size.h <= above) return r(anchor.top - gap - size.h, above)
  if (below >= above) return r(anchor.bottom + gap, below)
  return r(anchor.top - gap - above, above)
}

// Never under the dock (board #3605). <fourier-dock> is drawn above every
// popup -- it has to be, it is the way out of anything -- so a popup that
// shares the dock's ground has controls a press cannot reach: at 1366x682,
// with the dock in a bottom corner, Log out in Manage session sat under it
// whenever the popup was scrolled to bring it into view. So any popup whose
// span meets the dock's is fitted into the band above the dock or the band
// below it: the band that holds it whole, the nearer of two if both do; else
// the roomier band, its height capped there, and the popup scrolls. The x it
// was given is kept, so it stays beside what opened it. A popup clear of the
// dock is returned as it was. `avoid` is the dock's box with any of its own
// open menus (ui/dockBox.ts); null when there is no dock on the page.
export function clearOf(
  p: Placement,
  size: Size,
  vp: Size,
  avoid: AnchorRect | null,
  margin = POPUP_MARGIN,
  gap = DOCK_GAP,
): Placement {
  if (!avoid) return p
  const h = Math.min(size.h, p.maxH)
  const meetsX = p.x < avoid.right + gap && p.x + size.w > avoid.left - gap
  const meetsY = p.y < avoid.bottom + gap && p.y + h > avoid.top - gap
  if (!meetsX || !meetsY) return p
  const bands = [
    { lo: margin, hi: avoid.top - gap },
    { lo: avoid.bottom + gap, hi: vp.h - margin },
  ].map((b) => ({ ...b, room: Math.max(0, Math.floor(b.hi - b.lo)) }))
  const fit = (b: { lo: number; hi: number; room: number }): Placement => {
    const hh = Math.min(size.h, b.room)
    const y = Math.min(Math.max(p.y, b.lo), b.hi - hh)
    return { x: p.x, y: Math.round(y), maxH: b.room }
  }
  const whole = bands.filter((b) => b.room >= size.h).map(fit)
  if (whole.length) return whole.reduce((a, b) => (Math.abs(b.y - p.y) < Math.abs(a.y - p.y) ? b : a))
  return fit(bands[0].room >= bands[1].room ? bands[0] : bands[1])
}
