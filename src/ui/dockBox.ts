import type { AnchorRect } from './popupPlacement'

// ---------------------------------------------------------------------------
// The ground the dock covers, for popup placement to keep clear of
// (popupPlacement.ts clearOf, board #3605).
//
// <fourier-dock> is formant's, hydrated from canon, and is drawn above every
// popup on purpose. Its own menus (the corner menu, the volume, a panel) are
// in its open shadow root, placed outside the host's box, so they are folded
// in while they show: a popup opened by keyboard while the corner menu is up
// would otherwise sit under the menu. Null when there is no dock on the page,
// or it is hidden (a phone showing another panel), so callers place as before.
// ---------------------------------------------------------------------------

export function dockBox(doc: Document): AnchorRect | null {
  const dock = doc.querySelector('fourier-dock')
  if (!dock) return null
  const boxes = [dock, ...(dock.shadowRoot?.querySelectorAll('.panel, .corners, .volume') ?? [])]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
  if (!boxes.length) return null
  return {
    left: Math.min(...boxes.map((r) => r.left)),
    top: Math.min(...boxes.map((r) => r.top)),
    right: Math.max(...boxes.map((r) => r.right)),
    bottom: Math.max(...boxes.map((r) => r.bottom)),
  }
}

/** A string that changes when the dock's ground does, for a placement key. */
export function dockKey(box: AnchorRect | null): string {
  return box ? `${box.left},${box.top},${box.right},${box.bottom}` : '-'
}
