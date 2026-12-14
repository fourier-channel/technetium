import type { DmMount, PanelId } from './space'

// ---------------------------------------------------------------------------
// Panel TYPES, their default TEMPLATES, and the ANCHORS the shipped layouts
// put them on (TC_PANELS 2 and 4, board #1900; step 3.1, ruling #2052).
//
// Each of today's panels is a type; what it is today is its template (open or
// not, locked or not). An anchor is a named place in the grid with the rect a
// panel on it has in the shipped layout. A shipped layout -- a built-in
// preset -- is an ANCHOR SET: which anchor each type stands on.
//
// Pure data. space.ts builds defaultSpace() from the Classic set, so the
// shipped layout is stated here once and nowhere else (D-tc01). The shell
// still draws each panel in its own place in App.tsx; drawing through the
// anchors is step 3.2, folded into 3a (ruling #2052), when each panel moves
// onto the one panel object.
// ---------------------------------------------------------------------------

export type Rect = { x0: number; y0: number; x1: number; y1: number }

export type AnchorId =
  | 'left'        // the room list's column, full height
  | 'column-top'  // across the top of the chat column (the DM window, on top)
  | 'chat-right'  // beside the chat, top to bottom (the DM window, side by side)
  | 'strip'       // the top of the chat column (the thread list)
  | 'chat'        // the chat
  | 'row-right'   // the reading pane, full height, right of the region
  | 'right'       // the member list's column, full height
  | 'chat-side'   // the booru, beside the chat

/**
 * Where each anchor is in the shipped layout. A panel that starts closed
 * stands on its anchor with no extent, or with the rect it opens to.
 * A side-mounted DM window is placed when it opens (space.ts openDockSide),
 * so its anchor holds the closed rect it opens from.
 */
export const ANCHOR_RECTS: Readonly<Record<AnchorId, Rect>> = Object.freeze({
  'left':       { x0: 0, y0: 0, x1: 0.18, y1: 1 },
  'column-top': { x0: 0.18, y0: 0, x1: 0.85, y1: 0.28 },
  'chat-right': { x0: 0.85, y0: 0, x1: 0.85, y1: 1 },
  'strip':      { x0: 0.18, y0: 0, x1: 0.85, y1: 0.22 },
  'chat':       { x0: 0.18, y0: 0, x1: 0.85, y1: 1 },
  'row-right':  { x0: 0.85, y0: 0, x1: 0.85, y1: 1 },
  'right':      { x0: 0.85, y0: 0, x1: 1, y1: 1 },
  'chat-side':  { x0: 0.18, y0: 0, x1: 0.18, y1: 1 },
})

export type Template = { open: boolean; locked: boolean }

/** Each type: what it is called, and its template -- what it is today. */
export const PANEL_TYPES: Readonly<Record<PanelId, { label: string; template: Template }>> = Object.freeze({
  sidebar: { label: 'Room list', template: { open: true, locked: false } },
  main:    { label: 'Room', template: { open: true, locked: false } },
  // LOCKED, not pinned (space.ts defaultSpace says why): the DM wins its size.
  dock:    { label: 'Direct message', template: { open: false, locked: true } },
  threads: { label: 'Thread list', template: { open: false, locked: false } },
  thread:  { label: 'Thread', template: { open: false, locked: false } },
  members: { label: 'Member list', template: { open: true, locked: false } },
  domain:  { label: 'Booru', template: { open: false, locked: false } },
})

export type AnchorSet = {
  name: string
  /** Where a direct message opens: the one fact (TC_PANELS 4, basis c335097). */
  dmMount: DmMount
  anchors: Readonly<Record<PanelId, AnchorId>>
}

const COMMON = { sidebar: 'left', threads: 'strip', main: 'chat', thread: 'row-right', members: 'right', domain: 'chat-side' } as const

/** Today's layout: the DM window across the top of the chat. */
export const CLASSIC: AnchorSet = Object.freeze({
  name: 'Classic',
  dmMount: 'top',
  anchors: Object.freeze({ ...COMMON, dock: 'column-top' }),
})

/** 2a (#1896): the same set, with the DM window beside the chat. */
export const SIDE_BY_SIDE: AnchorSet = Object.freeze({
  name: 'Side by side',
  dmMount: 'side',
  anchors: Object.freeze({ ...COMMON, dock: 'chat-right' }),
})

/** The built-in presets, in the order the layout editor lists them. */
export const BUILTIN_SETS: readonly AnchorSet[] = Object.freeze([SIDE_BY_SIDE, CLASSIC])

export function builtinSet(name: string): AnchorSet | null {
  return BUILTIN_SETS.find((s) => s.name === name) ?? null
}
