import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Room } from 'matrix-js-sdk'
import { NavTree } from './NavTree'
import { useSpace } from './spaceContext'
import { openLeaves } from './space'
import { useEdgeDrag } from './edgeDrag'
import { PanelChrome } from './PanelChrome'
import type { Reveal } from './useReveal'
import { useHeld } from './useFold'

// ---------------------------------------------------------------------------
// The room-list sidebar: header + NavTree in a resizable, persisted panel.
// Width defaults to the widest-room-name fit (NavTree reports it) until the user
// drags the right-edge handle -- after which their width sticks (localStorage
// via roomListSettings). Right-clicking the edge (by the scrollbar) offers Lock
// (freeze the width) and Reset (back to the computed default).
// ---------------------------------------------------------------------------

// Bounds now live in the layout model (panel min sizes); see layout.ts.
const FALLBACK_W = 260

export function Sidebar({
  header,
  selectedRoomId,
  onSelectRoom,
  booruActive,
  onSelectBooru,
  fold,
}: {
  header: ReactNode
  /** The fold's clock, from App: the panel and its fold tab move as one. */
  fold: Reveal
  selectedRoomId?: string
  onSelectRoom?: (room: Room) => void
  booruActive?: boolean
  onSelectBooru?: () => void
}) {
  // Width and lock come from the LAYOUT (account data, one number for the
  // whole screen) rather than this panel's own localStorage entry, so the
  // sidebar obeys the same real-estate rules as every other panel.
  const { space, pushEdge, setPanelFlag, editMode } = useSpace()
  const [defaultWidth, setDefaultWidth] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  // The room list's scroll box: a room drag autoscrolls it near its edges
  // (tc.36). The tree's groups never scroll; this does.
  const navScrollRef = useRef<HTMLElement>(null)
  // The sidebar's share of the space, as pixels of the viewport.
  const leaf = space.leaves.sidebar
  const width = Math.round((leaf.x1 - leaf.x0) * window.innerWidth) || defaultWidth || FALLBACK_W
  const panelLocked = leaf.locked
  const setPanelLocked = (v: boolean) => setPanelFlag('sidebar', 'locked', v)
  // Reset = push the divider back to where the computed default width puts it.
  const setPanelWidth = (w: number | null) => pushEdge('sidebar', 'x', 'hi', ((w ?? defaultWidth ?? FALLBACK_W) - width) / window.innerWidth)

  const onDefaultWidth = useCallback((w: number) => setDefaultWidth(w), [])

  // The room list's wall drags through the same gesture as every other
  // divider (edgeDrag.ts, L29); a locked width makes it inert.
  const drag = useEdgeDrag({ id: 'sidebar', axis: 'x', side: 'hi' }, !panelLocked)

  // The model can CLOSE this panel when the screen cannot hold it (space.ts,
  // reflow). Honouring that is the difference between a minimum that means
  // something and a number nobody reads: without this the sidebar keeps
  // drawing at its last width on a phone and the chat never gets its 320px.
  // The list alone on the screen (a phone) has no wall: nothing beside it
  // takes the width, and the strip sat over its Back and Members tabs.
  const alone = useHeld(leaf.open, openLeaves(space).length === 1)
  // Folding, it keeps the width it is leaving from (ui/useFold.ts).
  const shape = useHeld(leaf.open, width)
  // Gone once the fold has ended (useReveal unmounts on a timer); while it
  // runs, the tile narrows to 0 and the list, at its own width, slides out
  // under the clip with its wall leading. Reopened, NavTree mounts afresh and
  // its intro (and the intro's sound) plays again.
  if (!fold.mounted) return null

  return (
    <div className="tc-fold-tile" data-side="start" style={{ width: fold.shown ? shape : 0 }}>
    <div
      style={{
        position: 'relative',
        width: shape,
        flexShrink: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        boxSizing: 'border-box',
        borderRight: '1px solid rgba(128,128,128,0.25)',
      }}
    >
      {/* OUT of the scroller, which is both halves of U1: a title bar has to
          look like chrome, and it has to stay put. It used to be the first
          thing in the scrolling list, so who you are signed in as and the way
          to Settings both scrolled away under a long room list. */}
      <div className="tc-panel-head">{header}</div>
      <aside
        ref={navScrollRef}
        className="tc-scroll"
        style={{
          // The scroller is the containing block of everything in the list
          // (tc.157). Without it, an absolutely positioned element in the tree
          // -- the room list's visually hidden live region, at the very end --
          // took the panel above as its box, sat below the last room outside
          // this scroller's clip, and in Chromium stretched the whole page by
          // the list's height, so the window scrolled into empty space once
          // the full list loaded. Held by checks/roomListContained.check.ts
          // and tools/visual/longlist.mjs.
          position: 'relative',
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          boxSizing: 'border-box',
          padding: '8px 4px',
        }}
      >
      {editMode && <div style={{ padding: '0 8px 6px' }}><PanelChrome id="sidebar" /></div>}
        {/* No "New room or space" here (operator ruling 2026-09-05): users do
            not create rooms or spaces on this server. DMs are unaffected --
            they are created through the people pickers, never through this
            entry. The SERVER enforces it since 2026-09-07 (fourier-basis
            ops/hetzner/synapse/modules/room_creation_policy.py: DMs and server
            admins only), so the one entry point is where only an admin
            reaches -- Settings, Server permissions, "+ New room or space". */}
        <NavTree selectedRoomId={selectedRoomId} onSelectRoom={onSelectRoom} onDefaultWidth={onDefaultWidth} booruActive={booruActive} onSelectBooru={onSelectBooru} scrollRef={navScrollRef} />
      </aside>

      {/* Right-edge strip (by the scrollbar): drag to resize, right-click for
          Lock/Reset. It wears the same divider chrome as every other wall --
          NEUTRAL, because the panel it leads is the conversation, which is
          standing furniture and not something anybody pulled out. It is
          absolutely positioned rather than a flex sibling because it overlays
          the sidebar's own scrollbar gutter; the class only has to be told
          which axis it is on. */}
      {!alone && <div
        className="tc-divider"
        data-axis="x"
        data-tone="neutral"
        role="separator"
        aria-orientation="vertical"
        aria-label="Room list width"
        {...drag}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY })
        }}
        title={panelLocked ? 'Width locked -- right-click for options' : 'Drag to resize -- right-click for options'}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          height: '100%',
          zIndex: 5,
          cursor: panelLocked ? 'default' : 'col-resize',
        }}
      >
        <span className="tc-divider-rail" aria-hidden="true" />
      </div>}

      {menu && (
        <ResizeMenu
          x={menu.x}
          y={menu.y}
          locked={panelLocked}
          onToggleLock={() => {
            setPanelLocked(!panelLocked)
            setMenu(null)
          }}
          onReset={() => {
            setPanelWidth(null)
            setMenu(null)
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
    </div>
  )
}

function ResizeMenu({
  x,
  y,
  locked,
  onToggleLock,
  onReset,
  onClose,
}: {
  x: number
  y: number
  locked: boolean
  onToggleLock: () => void
  onReset: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const left = Math.max(6, Math.min(x, window.innerWidth - 170))
  const top = Math.max(6, Math.min(y, window.innerHeight - 90))

  return createPortal(
    <div
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left,
        top,
        width: 160,
        zIndex: 1000,
        padding: 4,
        borderRadius: 8,
        fontFamily: 'var(--tc-ui-font)',
        fontSize: 13,
        color: 'var(--cpd-color-text-primary)',
        background: 'var(--cpd-color-bg-canvas-default)',
        border: '1px solid rgba(128,128,128,0.35)',
        boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
        userSelect: 'none',
      }}
    >
      <MenuItem onClick={onToggleLock}>{locked ? '🔓 Unlock width' : '🔒 Lock width'}</MenuItem>{/* ascii-ok: display glyph or label */}
      <MenuItem onClick={onReset}>↺ Reset to default</MenuItem>{/* ascii-ok: display glyph or label */}
    </div>,
    document.body,
  )
}

function MenuItem({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  const base: CSSProperties = {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    fontSize: 13,
    padding: '6px 8px',
    borderRadius: 5,
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
  }
  return (
    <button
      type="button"
      onClick={onClick}
      style={base}
      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--cpd-color-bg-subtle-secondary)')}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      {children}
    </button>
  )
}
