// What a load does with the remembered DM dock (L29b; TC_PANELS 4).
//
// The dock's leaf is part of the layout, which is in account data; the
// conversation in it was not, so a reload brought the leaf back open with
// nothing drawn in it, and the dividers stopped at the empty leaf. The room
// id is now remembered beside the layout (presets.ts `dock`), and this is
// the one decision about it. Pure, so the check suite proves it over every
// input (checks/dockMemory.check.ts); SpaceProvider acts on the verdict.

export type DockRoomFacts = 'unknown' | { joined: boolean; direct: boolean }

export type DockVerdict =
  | { kind: 'none' }
  | { kind: 'wait' }
  | { kind: 'restore'; roomId: string }
  | { kind: 'close' }
  | { kind: 'forget'; close: boolean }

export function restoreDock(i: {
  // A conversation is already in the dock in this tab.
  docked: boolean
  // The room id account data remembers, or null.
  remembered: string | null
  // What the client knows of that room: 'unknown' until it has arrived.
  room: DockRoomFacts
  // Whether the layout has the dock's leaf open.
  leafOpen: boolean
}): DockVerdict {
  // This tab's live choice: a load never replaces it.
  if (i.docked) return { kind: 'none' }
  // Nothing remembered (every account before L29b): an open leaf would stand
  // empty, which is the defect. It closes; a shut one is left alone.
  if (!i.remembered) return i.leafOpen ? { kind: 'close' } : { kind: 'none' }
  // The room has not arrived yet (sliding sync loads rooms in pages): wait,
  // rather than close a leaf that is about to be filled.
  if (i.room === 'unknown') return { kind: 'wait' }
  // Still a DM you are in: back in the dock, as it was.
  if (i.room.joined && i.room.direct) return { kind: 'restore', roomId: i.remembered }
  // Left, or no longer a DM: forgotten, and an open leaf closes with it.
  return { kind: 'forget', close: i.leafOpen }
}
