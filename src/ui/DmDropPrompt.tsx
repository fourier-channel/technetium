import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { promptKey, promptPlacement } from '../client/dragToDm'
import { dockBox } from './dockBox'
import type { MatrixClient } from 'matrix-js-sdk'
import { AvatarDisc } from './AvatarDisc'
import { usePersonDrag } from './personDrag'

// ---------------------------------------------------------------------------
// "Create DM with <avatar><user>?" -- the Developer's words, 2026-12-13
// (board #1373 item 4): it pops up near the mouse, with neither button under
// the mouse when it pops, and Y or N on the keyboard answers it (Escape is
// N). The rules are client/dragToDm.ts; this draws them.
//
// Not AnchoredPopup: that one is attached to a control and follows it. This
// one belongs to a POINT, the drop, and is placed once.
//
// Placed imperatively from a layout effect, measuring its own box, so the
// rule holds whatever the font makes of the name (G-tc01: no state set in
// the effect that measures). It is hidden until placed.
//
// It also shows the work: "creating..." while the room is made, and the
// server's reason if it is refused, until dismissed.
// ---------------------------------------------------------------------------

export type DropPhase = { kind: 'ask' } | { kind: 'busy' } | { kind: 'error'; message: string }

export function DmDropPrompt({ userId, name, avatarMxc, x, y, phase, onYes, onNo }: {
  userId: string
  name: string
  avatarMxc: string | null
  x: number
  y: number
  phase: DropPhase
  onYes: () => void
  onNo: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Where focus was when the prompt opened, given back when it closes.
  const restore = useRef<Element | null>(null)

  // Focus moves into the prompt when it opens and goes back when it closes.
  useEffect(() => {
    restore.current = document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => {
      const back = restore.current as HTMLElement | null
      if (back && back.isConnected) back.focus?.({ preventScroll: true })
    }
  }, [])

  // Placed again when its contents change size (a refusal adds a line), so
  // the pointer stays off it through every phase.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const at = promptPlacement(
      { x, y },
      { w: r.width, h: r.height },
      { w: window.innerWidth, h: window.innerHeight },
      undefined,
      undefined,
      dockBox(el.ownerDocument),
    )
    el.style.left = `${at.x}px`
    el.style.top = `${at.y}px`
    el.style.visibility = 'visible'
  }, [x, y, phase.kind])

  // The keys answer it wherever focus has wandered; while it is up they are
  // its own and reach nothing else.
  const answer = useRef({ onYes, onNo, phase })
  useEffect(() => {
    answer.current = { onYes, onNo, phase }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = promptKey(e.key)
      if (!k) return
      const a = answer.current
      if (a.phase.kind === 'busy') return
      e.preventDefault()
      e.stopPropagation()
      if (k === 'yes' && a.phase.kind === 'ask') a.onYes()
      else if (k === 'no') a.onNo()
    }
    // A press anywhere outside it is a no: a question left hanging over the
    // page would be one more thing to clear before anything else works.
    const onDown = (e: PointerEvent) => {
      const a = answer.current
      if (a.phase.kind === 'busy') return
      if (ref.current && !ref.current.contains(e.target as Node)) a.onNo()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [])

  return createPortal(
    <div
      ref={ref}
      className="tc-dmdrop"
      role="alertdialog"
      aria-label={`Create DM with ${name}?`}
      aria-busy={phase.kind === 'busy'}
      tabIndex={-1}
      style={{ left: 0, top: 0, visibility: 'hidden' }}
      // Portal events still bubble through the React tree (AnchoredPopup.tsx).
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="tc-dmdrop-q">
        <span>{phase.kind === 'busy' ? 'Creating DM with' : 'Create DM with'}</span>
        <AvatarDisc userId={userId} name={name} avatarMxc={avatarMxc} size={22} />
        <span className="tc-dmdrop-name">{name}</span>
        <span>{phase.kind === 'busy' ? '...' : '?'}</span>
      </div>
      {phase.kind === 'error' && <p className="tc-dmdrop-error" role="alert">{phase.message}</p>}
      <div className="tc-dmdrop-actions">
        {phase.kind === 'ask' && (
          <>
            <button type="button" className="tc-pill" onClick={onYes}><u>y</u>es</button>
            <button type="button" className="tc-pill" onClick={onNo}><u>n</u>o</button>
          </>
        )}
        {phase.kind === 'error' && <button type="button" className="tc-pill" onClick={onNo}>close</button>}
      </div>
    </div>,
    document.body,
  )
}

/** The person being carried, under the pointer, while a drag is on. */
export function PersonDragGhost({ client }: { client: MatrixClient | null }) {
  const drag = usePersonDrag()
  if (!drag || !client) return null
  const u = client.getUser(drag.userId)
  const name = u?.displayName || drag.userId
  return createPortal(
    <div
      className="tc-persondrag"
      data-over={drag.over || undefined}
      aria-hidden="true"
      style={{ transform: `translate(${drag.x + 10}px, ${drag.y + 10}px)` }}
    >
      <AvatarDisc userId={drag.userId} name={name} avatarMxc={u?.avatarUrl ?? null} size={26} />
      <span>{name}</span>
    </div>,
    document.body,
  )
}
