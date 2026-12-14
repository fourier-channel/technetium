import { createContext, useContext } from 'react'
import type { Room } from 'matrix-js-sdk'
import type { Axis, DmMount, OverflowMode, PanelId, Side, Space } from './space'
import type { Preset } from './presets'

// The space context and its hook, apart from the provider so that file
// exports only its component.

export interface SpaceApi {
  space: Space
  editMode: boolean
  setEditMode: (on: boolean) => void
  // Push the divider on `axis` at `at` by a fraction of the space.
  pushDivider: (axis: Axis, at: number, deltaFraction: number) => void
  // Push a panel's edge; resolved against the latest space (drag-safe).
  pushEdge: (id: PanelId, axis: Axis, side: Side, deltaFraction: number) => void
  // A drag's step: the edge to a position, a fraction of the space (L29).
  dragEdgeTo: (id: PanelId, axis: Axis, side: Side, target: number) => void
  setPanelFlag: (id: PanelId, flag: 'locked' | 'pinned', value: boolean) => void
  /** Member-list element scale; clamped, and carried by the UI-export number. */
  setMemberScale: (v: number) => void
  setPanelMin: (id: PanelId, min: number) => void
  exportCode: () => string
  // False when the pasted number is not a space. Nothing changes then.
  importCode: (code: string) => boolean
  resetSpace: () => void
  // The dock: which DM it shows, and opening/closing it in the tiling.
  dockRoom: Room | null
  /** Where the DM window opens: the person's choice (TC_PANELS 3), side by default. */
  dmMount: DmMount
  showInDock: (room: Room) => void
  closeDock: () => void
  // Thread pane (the reading view) in the row; thread LIST in the column.
  openThreadPane: () => void
  closeThreadPane: () => void
  openThreadList: () => void
  closeThreadList: () => void
  openDomain: () => void
  closeDomain: () => void
  // The room list and the member list. The layout closes them when the screen
  // cannot hold them beside the chat (a phone); these bring them back, as the
  // one panel on screen when only one fits.
  openSidebar: () => void
  closeSidebar: () => void
  openMembers: () => void
  closeMembers: () => void
  // Named layouts. `apply` swaps the live layout to one of them and can be
  // undone once with `revert`; `save` stores the CURRENT layout under a name.
  presets: {
    list: Preset[]
    /** The shipped layouts; `current` is the one whose DM mount is in use. */
    builtins: { name: string; current: boolean }[]
    applyBuiltin: (name: string) => boolean
    defaultName: string | null
    mobileName: string | null
    apply: (name: string) => boolean
    save: (name: string) => void
    remove: (name: string) => void
    setDefault: (name: string | null) => void
    setMobile: (name: string | null) => void
    canRevert: boolean
    revert: () => void
  }
  // What a tab does when the screen holds only one panel.
  overflow: OverflowMode
  setOverflow: (mode: OverflowMode) => void
  singleSlot: boolean
}

export const SpaceCtx = createContext<SpaceApi | null>(null)

export function useSpace(): SpaceApi {
  const v = useContext(SpaceCtx)
  if (!v) throw new Error('useSpace must be used within <SpaceProvider>')
  return v
}
