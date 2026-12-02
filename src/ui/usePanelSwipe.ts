// The pointer half of a phone's swipe between panels: the decisions are
// ui/panelSwipe.ts (pure, proven by checks/panelSwipe.check.ts); this only
// feeds them pointer events and hands the verdict back.
//
// A gesture is watched from the first touch to its release. It is dropped at
// once when what is under the finger owns sideways movement, or when a text
// selection is being made; past the slop it is read once as a swipe or a
// scroll and never re-read. Only a swipe takes pointer capture, and only then
// (G-bf01: capture on pointerdown eats the click), so a swipe that started on
// this page keeps its events while the finger crosses the booru's frame
// (memory drag-across-an-iframe).
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { reportIgnored } from '../client/report'
import {
  classifySwipe,
  claimsSideways,
  swipeAction,
  swipePointer,
  swipeRelease,
  type ClaimNode,
  type PhoneView,
  type SwipeAct,
  type SwipePhase,
} from './panelSwipe'

interface Gesture {
  id: number
  x: number
  y: number
  t: number
  phase: SwipePhase
}

export interface PanelSwipeHandlers {
  onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerMove?: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerUp?: (e: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel?: (e: ReactPointerEvent<HTMLElement>) => void
}

const overflowX = (el: ClaimNode) => getComputedStyle(el as unknown as Element).overflowX

function selecting(): boolean {
  const s = document.getSelection()
  return !!s && !s.isCollapsed
}

/**
 * Handlers for the element that holds the panels. `on` false hands back no
 * handlers at all, so a desktop or a phone with swiping turned off pays
 * nothing and takes nothing.
 */
export function usePanelSwipe(on: boolean, view: PhoneView, act: (a: SwipeAct) => void): PanelSwipeHandlers {
  const g = useRef<Gesture | null>(null)
  if (!on) return {}
  const drop = () => { g.current = null }
  return {
    onPointerDown: (e) => {
      g.current = null
      if (!e.isPrimary || !swipePointer(e.pointerType)) return
      if (selecting()) return
      const start = e.target instanceof Element ? e.target : null
      if (claimsSideways(start as ClaimNode | null, e.currentTarget as unknown as ClaimNode, overflowX)) return
      g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, phase: 'pending' }
    },
    onPointerMove: (e) => {
      const cur = g.current
      if (!cur || cur.id !== e.pointerId || cur.phase !== 'pending') return
      const phase = classifySwipe(e.clientX - cur.x, e.clientY - cur.y)
      if (phase === 'pending') return
      if (phase === 'scroll' || selecting()) { drop(); return }
      cur.phase = 'swipe'
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch (err) {
        // Without capture the swipe still carries unless the finger crosses
        // the frame; that is reported, and the gesture goes on.
        reportIgnored('panel swipe pointer capture', err)
      }
    },
    onPointerUp: (e) => {
      const cur = g.current
      drop()
      if (!cur || cur.id !== e.pointerId || cur.phase !== 'swipe') return
      const dir = swipeRelease(e.clientX - cur.x, e.timeStamp - cur.t, e.currentTarget.clientWidth)
      const a = dir ? swipeAction(view, dir) : null
      if (a) act(a)
    },
    onPointerCancel: drop,
  }
}
