import { useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { pastThreshold } from '../client/dragToDm'

// ---------------------------------------------------------------------------
// Picking a person up (board #1373 item 4; the rules are client/dragToDm.ts).
//
// personGesture.ts hands every person's element a pointerdown that starts
// here, so a person is draggable everywhere they are drawn, by ONE path. A
// drag exists only while a drop host is registered (MemberList, which owns
// the DM section and the way to start a conversation), and never for you.
//
//   - Below the threshold a press is the person's ordinary click. Pointer
//     capture is taken only once past it (G-bf01: capture on pointerdown
//     eats the click), and it is what carries the drag across the domain's
//     iframe (memory drag-across-an-iframe).
//   - The click that follows a drag is swallowed once, so a drop never also
//     opens the chat-actions menu.
//   - Escape puts the person down where they came from.
//   - A drop zone is any element carrying data-dm-drop; the one under the
//     pointer is marked data-drop-hot while the drag is over it (CSS draws
//     it). Those marks are set here, in event handlers, never in render.
// ---------------------------------------------------------------------------

export interface PersonDragState {
  userId: string
  x: number
  y: number
  /** Over a drop zone right now. */
  over: boolean
}

export interface DropHost {
  me: string | null
  drop: (userId: string, x: number, y: number) => void
}

let host: DropHost | null = null
let state: PersonDragState | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/** Register the one drop host; returns its unregister. */
export function setDropHost(h: DropHost): () => void {
  host = h
  return () => {
    if (host === h) host = null
  }
}

export function usePersonDrag(): PersonDragState | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

function zoneAt(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y)
  return el ? el.closest<HTMLElement>('[data-dm-drop]') : null
}

let hot: HTMLElement | null = null
function markHot(zone: HTMLElement | null) {
  if (zone === hot) return
  hot?.removeAttribute('data-drop-hot')
  zone?.setAttribute('data-drop-hot', '')
  hot = zone
}

// The click a browser fires after the release of a drag: eaten once. A drag
// that ends somewhere no click follows leaves the trap armed for a moment
// only, so it cannot take the next real click.
function swallowNextClick() {
  const eat = (e: MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  window.addEventListener('click', eat, { capture: true, once: true })
  window.setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 400)
}

export function startPersonDrag(userId: string, e: ReactPointerEvent<HTMLElement>): void {
  // Mouse and pen only: on a touch screen the same motion is a scroll, and a
  // long press is already the profile preview.
  if (e.button !== 0 || e.pointerType === 'touch') return
  if (!host || !host.me || userId === host.me) return
  const el = e.currentTarget
  const id = e.pointerId
  const x0 = e.clientX
  const y0 = e.clientY
  let dragging = false

  const finish = (drop: { x: number; y: number } | null) => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', cancel, true)
    window.removeEventListener('keydown', key, true)
    if (!dragging) return
    try {
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
    } catch {
      // The element left the page mid-drag; its capture went with it.
    }
    markHot(null)
    delete document.documentElement.dataset.personDrag
    state = null
    emit()
    swallowNextClick()
    const h = host
    if (drop && h && zoneAt(drop.x, drop.y)) h.drop(userId, drop.x, drop.y)
  }
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return
    if (!dragging) {
      if (!pastThreshold(ev.clientX - x0, ev.clientY - y0)) return
      dragging = true
      try {
        el.setPointerCapture(id)
      } catch (err) {
        // Without capture the drag still works over the page itself; only
        // the stretch over the domain's iframe is lost. Said, not hidden.
        console.warn('[personDrag] no pointer capture', err)
      }
      document.documentElement.dataset.personDrag = ''
    }
    const zone = zoneAt(ev.clientX, ev.clientY)
    markHot(zone)
    state = { userId, x: ev.clientX, y: ev.clientY, over: !!zone }
    emit()
  }
  const up = (ev: PointerEvent) => {
    if (ev.pointerId === id) finish({ x: ev.clientX, y: ev.clientY })
  }
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === id) finish(null)
  }
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !dragging) return
    ev.preventDefault()
    ev.stopPropagation()
    finish(null)
  }
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', cancel, true)
  window.addEventListener('keydown', key, true)
}
