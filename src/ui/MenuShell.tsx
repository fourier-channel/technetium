import type { CSSProperties, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'

// The right-click menu's frame and its rows, shared by the room list's menu
// (RoomContextMenu.tsx) and the domain view's person menu (DomainUserMenu.tsx):
// one look for a context menu, in one place (D-tc01). The caller owns where it
// sits, what closes it, and what its rows do.

export function MenuPanel({
  panelRef,
  left,
  top,
  width,
  title,
  children,
}: {
  panelRef: RefObject<HTMLDivElement | null>
  left: number
  top: number
  width: number
  title: ReactNode
  children: ReactNode
}) {
  return createPortal(
    <div
      ref={panelRef}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left,
        top,
        width,
        zIndex: 1000,
        fontFamily: 'var(--tc-ui-font)',
        fontSize: 13,
        color: 'var(--cpd-color-text-primary)',
        background: 'var(--cpd-color-bg-canvas-default)',
        border: '1px solid rgba(128,128,128,0.35)',
        borderRadius: 8,
        boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
        padding: 4,
        userSelect: 'none',
      }}
    >
      <div
        style={{
          padding: '4px 8px 6px',
          fontSize: 11,
          fontWeight: 600,
          color: 'var(--cpd-color-text-secondary)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {title}
      </div>
      {children}
    </div>,
    document.body,
  )
}

export function MenuItem({
  children,
  onClick,
  danger,
}: {
  children: ReactNode
  onClick: () => void
  danger?: boolean
}) {
  const base: CSSProperties = {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    fontSize: 13,
    padding: '6px 8px',
    borderRadius: 5,
    border: 'none',
    background: 'transparent',
    color: danger ? 'var(--cpd-color-text-critical-primary)' : 'var(--cpd-color-text-primary)',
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
