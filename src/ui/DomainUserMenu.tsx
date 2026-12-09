import { useEffect, useRef } from 'react'
import { MenuItem, MenuPanel } from './MenuShell'
import type { Room } from 'matrix-js-sdk'

// ---------------------------------------------------------------------------
// Right-click menu for another user's puck. Non-admins get "Inspect" (which
// opens the profile card); admins/mods additionally get "Force-collapse".
//
// The profile card itself used to live here as DomainProfileCard. It was the
// SEED of a full profile module and never actually domain-specific, so S5
// promoted it to ui/ProfileCard.tsx -- domain mode is now just its first
// caller. A future fourier-signature integration would let a user "own" that
// profile across platforms.
// ---------------------------------------------------------------------------

const MENU_W = 220

export function DomainUserMenu({
  x,
  y,
  userId,
  room,
  isAdmin,
  onInspect,
  onForceCollapse,
  onThrow,
  onClose,
}: {
  x: number
  y: number
  userId: string
  room: Room
  isAdmin: boolean
  onInspect: () => void
  onForceCollapse: () => void
  onThrow?: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const member = room.getMember(userId)
  const name = member?.name || userId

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

  const left = Math.max(6, Math.min(x, window.innerWidth - MENU_W - 8))
  const top = Math.max(6, Math.min(y, window.innerHeight - 160))

  return (
    <MenuPanel panelRef={ref} left={left} top={top} width={MENU_W} title={name}>

      <MenuItem onClick={onInspect}>Inspect</MenuItem>

      {onThrow && <MenuItem onClick={onThrow}>Throw {'⭐'}</MenuItem>}{/* ascii-ok: display glyph or label */}

      {isAdmin && <MenuItem danger onClick={onForceCollapse}>Force-collapse domain</MenuItem>}
    </MenuPanel>
  )
}
