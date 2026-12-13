// ---------------------------------------------------------------------------
// Room for the dock (formant dock.js; board #1503, the plan's rule from
// #1417: the surface makes room, the dock never pushes). The dock floats in
// the corner the person chose; every column it spans gives up a strip of its
// own height at that edge, so nothing in Technetium sits under it -- not the
// last room in the list, not the composer, not a header pill.
//
// Moving the dock moves the reservation: a layout change the person asked
// for, not a forced reflow (memory no-forced-reflow-law).
//
// Pure, so the check suite proves it over its input space; ui/SiteReset.tsx
// measures the page and applies what this decides.
// ---------------------------------------------------------------------------

export interface Box { left: number; top: number; right: number; bottom: number }

/** The breathing room kept between the dock and what it reserves. */
export const DOCK_RESERVE_GAP = 8

export interface Reserve {
  /** Which edge of the row the dock sits on. */
  edge: 'top' | 'bottom'
  /** The strip each spanned column gives up, in whole pixels. */
  px: number
  /** Per column, in order: does it span the dock? */
  spans: boolean[]
}

/**
 * `dock` and `row` in viewport pixels; `columns` the row's columns, left to
 * right. The dock's edge is the nearer edge of the row, so a corner choice is
 * read from where it actually is, never from a name that could disagree.
 */
export function dockReserve(dock: Box, row: Box, columns: readonly Box[]): Reserve {
  const mid = (row.top + row.bottom) / 2
  const edge = (dock.top + dock.bottom) / 2 >= mid ? 'bottom' : 'top'
  const raw = edge === 'bottom' ? row.bottom - dock.top + DOCK_RESERVE_GAP : dock.bottom + DOCK_RESERVE_GAP - row.top
  const px = Math.max(0, Math.ceil(raw))
  const spans = columns.map((c) => px > 0 && c.right > dock.left && c.left < dock.right)
  return { edge, px, spans }
}
