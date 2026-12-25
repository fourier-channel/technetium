import { useEffect, useLayoutEffect, useRef, type PointerEventHandler, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { placeUnfurl, POPUP_MARGIN } from './popupPlacement'
import { dockBox, dockKey } from './dockBox'
import { isTypingTarget } from './axisKeys'

// ---------------------------------------------------------------------------
// A popup attached to the control that opened it, drawn OVER the page rather
// than inside the panel that holds the control (launch-polish L5).
//
// Every scroller in this app clips: the timeline, the thread view, the thread
// strip, the thread cards. Anything positioned inside them is cut at their
// edge, which is how the tag list ended up "spilling all over the place" and
// how a thread card's tag list was clipped to a 52px cover. So the popup is
// portalled to <body> and placed in window coordinates by popupPlacement's
// pure rule, and it may cover the user list or anything else beside it.
//
// ATTACHED, NOT DROPPED: it follows its control however the control moves --
// a scroll, a resize, a carousel sliding its cards by transform -- and it
// closes only when the control is gone or clipped out of view. A popup
// floating over the header, attached to nothing on screen, would be a lie
// about what it belongs to.
//
// Positioned IMPERATIVELY, from a layout effect and animation-frame
// callbacks, never through React state: it moves every frame the control does
// and none of that should re-render the popup's contents (G-tc01 also forbids
// setting state synchronously in the effect that measures).
//
// PORTAL EVENTS STILL BUBBLE THROUGH THE REACT TREE. A click inside the popup
// would otherwise reach whatever the control lives in -- a thread card opens
// its thread on click, the lightbox's backdrop closes on click, the thread
// strip steps on arrow keys and on the wheel. The root stops them all.
// ---------------------------------------------------------------------------

// A press outside that lands on a CONTROL goes on to that control -- another
// image's "expose tags", a link. A press on anything else only closes the
// popup: one dismissal closes the innermost layer, so a click on the
// lightbox's backdrop that closed the popup must not also close the lightbox.
const CONTROL = 'button, a, input, select, textarea, [role="button"], [contenteditable]'

export function AnchoredPopup({
  anchorRef,
  onClose,
  label,
  id,
  className,
  children,
  takeFocus = true,
  onPointerEnter,
  onPointerLeave,
  hold = false,
}: {
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  /** What the popup is, for assistive technology. */
  label: string
  id?: string
  className?: string
  children: ReactNode
  /** False for a popup opened by HOVER: it must not take focus from wherever
   *  the reader is typing, nor hand focus to its control when it closes. Read
   *  once, at mount; a popup that changes its mind is remounted (key). */
  takeFocus?: boolean
  /** On the popup itself, for a hover popup whose control it covers (it
   *  unfurls over its control) and so must count as still being hovered. */
  onPointerEnter?: PointerEventHandler<HTMLDivElement>
  onPointerLeave?: PointerEventHandler<HTMLDivElement>
  /** PLACED ONCE, AT ITS FIRST SIZE (board post 3708). For a popup whose
   *  contents change while it is open -- the tag panel, when the booru's
   *  answer lands -- and must not grow, slide up to fit, or follow its
   *  control sideways as they do. The size measured at the first placement is
   *  frozen and `data-held` is set, so the contents lay themselves out inside
   *  it (the tag panel scrolls its tag area). It moves only when its control
   *  moves up or down (the timeline scrolled), the window is resized (it is
   *  measured afresh), or the dock moves. Read once, at mount. */
  hold?: boolean
}) {
  const popRef = useRef<HTMLDivElement>(null)
  const focusing = useRef(takeFocus)
  const holding = useRef(hold)
  // The latest onClose, for listeners that outlive a render.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useLayoutEffect(() => {
    const pop = popRef.current
    const anchor = anchorRef.current
    if (!pop || !anchor) return
    const takesFocus = focusing.current
    const holds = holding.current
    let raf = 0
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      onCloseRef.current()
    }

    // The popup's first control goes exactly where the control that opened it
    // was, so the popup reads as that control unfurling rather than as a
    // second window: shift by the popup's own padding and border, read from
    // its computed style rather than restated here.
    const cs = getComputedStyle(pop)
    const nudgeX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0)
    const nudgeY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0)

    // FOLLOWED EVERY FRAME, not on scroll events: the thread strip moves its
    // cards by transform and the re-sort by FLIP, neither of which fires any
    // event, and a popup left behind over the wrong card is the one outcome
    // "attached" rules out. One rect read per frame, and a write only when
    // something moved; it runs only while the popup is open.
    let last = ''
    // The frozen size and the control's left edge when it was taken.
    let held: { w: number; h: number; left: number; vw: number; vh: number } | null = null
    // SETTLED BEFORE PAINT (board post 3832): the cap written here can shrink
    // a popup whose body is flexible (Manage session's, on a short phone
    // beside the dock), which changes the height this placement was computed
    // from, and the next frame would place it again a few pixels off -- a
    // visible jump. So place, re-read, and place again in this same frame
    // until the height stops changing. A held popup's height does not change.
    type At = { left: number; top: number; width: number; bottom: number }
    const settle = (a: At, dock: ReturnType<typeof dockBox>) => {
      for (let pass = 0; pass < 3; pass++) {
        const h = held ? held.h : pop.scrollHeight
        const p = placeUnfurl(
          { left: a.left - nudgeX, top: a.top - nudgeY, right: a.left + a.width, bottom: a.bottom },
          { w: held ? held.w : pop.offsetWidth, h },
          { w: window.innerWidth, h: window.innerHeight },
          POPUP_MARGIN,
          dock,
        )
        pop.style.left = `${p.x}px`
        pop.style.top = `${p.y}px`
        pop.style.maxHeight = `${p.maxH}px`
        if (held || pop.scrollHeight === h) break
      }
    }
    const place = () => {
      if (!anchor.isConnected) return close()
      const a = anchor.getBoundingClientRect()
      // The dock too: it can be moved, or unfold, while the popup is open.
      const dock = dockBox(pop.ownerDocument)
      if (holds) {
        // A resized window is a new layout: let go, measure, hold again.
        if (held && (held.vw !== window.innerWidth || held.vh !== window.innerHeight)) {
          held = null
          pop.style.width = ''
          pop.style.height = ''
          delete pop.dataset.held
          last = ''
        }
        const left = held ? held.left : a.left
        const key = `${left},${a.top},${window.innerWidth},${window.innerHeight},${dockKey(dock)}`
        if (key !== last) {
          // Held: the control's left edge as it was when the size was taken.
          settle({ left, top: a.top, width: a.width, bottom: a.bottom }, dock)
          if (!held) {
            held = { w: pop.offsetWidth, h: pop.offsetHeight, left, vw: window.innerWidth, vh: window.innerHeight }
            pop.style.width = `${held.w}px`
            pop.style.height = `${held.h}px`
            pop.dataset.held = 'true'
          }
          last = key
          pop.dataset.placed = 'true'
        }
        raf = requestAnimationFrame(place)
        return
      }
      const key = `${a.left},${a.top},${pop.offsetWidth},${pop.scrollHeight},${window.innerWidth},${window.innerHeight},${dockKey(dock)}`
      if (key !== last) {
        settle(a, dock)
        last = `${a.left},${a.top},${pop.offsetWidth},${pop.scrollHeight},${window.innerWidth},${window.innerHeight},${dockKey(dock)}`
        pop.dataset.placed = 'true'
      }
      raf = requestAnimationFrame(place)
    }
    place()
    // Into the popup, so a keyboard reader lands where the content is; the
    // portal puts it at the end of <body>, which Tab would never reach.
    if (takesFocus) pop.focus({ preventScroll: true })

    // Gone from view -- scrolled out, or slid past an edge that clips it --
    // means gone: an IntersectionObserver with no root clips by EVERY
    // overflow-clipping ancestor, which a nearest-scroller test missed for the
    // thread strip, where nothing scrolls and everything clips.
    const io =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            if (entries.some((e) => !e.isIntersecting)) close()
          })
    io?.observe(anchor)

    let swallowClick: ((e: MouseEvent) => void) | null = null
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node | null
      if (t && (pop.contains(t) || anchor.contains(t))) return
      // A field inside is blurred FIRST, so its commit-on-blur runs while the
      // popup is still mounted; closing first unmounted it mid-commit and the
      // typed tags were dropped.
      const active = document.activeElement
      if (active instanceof HTMLElement && pop.contains(active)) active.blur()
      if (!(t instanceof Element && t.closest(CONTROL))) {
        swallowClick = (ev: MouseEvent) => {
          ev.stopPropagation()
          ev.preventDefault()
        }
        document.addEventListener('click', swallowClick, { capture: true, once: true })
        // A press that never becomes a click must not eat a later one.
        const armed = swallowClick
        window.setTimeout(() => document.removeEventListener('click', armed, { capture: true }), 1000)
      }
      close()
    }
    // Capture phase, and stopped: the lightbox also closes on Escape, and one
    // Escape should close the innermost thing only. A key typed into the
    // popup's own field is the field's (it clears or leaves editing).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (pop.contains(e.target as Node | null) && isTypingTarget(e.target)) return
      e.stopPropagation()
      e.preventDefault()
      close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)

    return () => {
      cancelAnimationFrame(raf)
      io?.disconnect()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      // However it closed -- Escape, "collapse", "hide" -- a keyboard reader
      // goes back to the control that opened it, not to the top of the page.
      const active = document.activeElement
      if (takesFocus && anchor.isConnected && (active === document.body || active === null || pop.contains(active))) {
        anchor.focus({ preventScroll: true })
      }
    }
  }, [anchorRef])

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  return createPortal(
    <div
      ref={popRef}
      id={id}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={'tc-anchored-pop' + (className ? ' ' + className : '')}
      // Every event a popup's contents produce stays in the popup. React sends
      // a portal's events up the COMPONENT tree: a wheel over the popup
      // stepped the thread strip, a right-click on a tag opened the canvas
      // object's menu. Only propagation stops; the native link menu still
      // shows.
      onClick={stop}
      onDoubleClick={stop}
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      onMouseDown={stop}
      onMouseUp={stop}
      onWheel={stop}
      onContextMenu={stop}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={stop}
      onBlur={stop}
      onKeyDown={stop}
    >
      {children}
    </div>,
    document.body,
  )
}
