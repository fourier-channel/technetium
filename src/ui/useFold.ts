import { useState } from 'react'

// ---------------------------------------------------------------------------
// The room list and the member list fold away and come back by animating
// (Developer, 2026-12-03: "nothing jumps"). Each is a tile whose width runs
// from its open width to 0 and back, on useReveal's clock (the single arrival
// mechanism for panels), in the same 420 ms family as the domain and the
// thread view. The middle is flex: 1, so it takes and gives the width frame by
// frame. Finite: a width transition ends; reduced motion makes it instant
// (useReveal's duration 0 and index.css's .tc-fold-tile rule).
// ---------------------------------------------------------------------------

/** One fold's length, in milliseconds: index.css's .tc-fold-tile uses it too
 *  (checks/panelFold.check.ts reads both, D-tc01). */
export const FOLD_MS = 420

/** The value as it was while `open` was last true. A folding panel keeps the
 *  shape it had: the layout has already closed it, so its width in the space
 *  is no longer the width it is leaving from. Adjusted during render, the
 *  documented React pattern (as App's lastThread), never in an effect
 *  (G-tc01). */
export function useHeld<T>(open: boolean, value: T): T {
  const [held, setHeld] = useState(value)
  if (open && !Object.is(held, value)) setHeld(value)
  return open ? value : held
}
