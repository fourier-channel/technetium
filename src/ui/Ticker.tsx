import { useEffect, useReducer, useRef, useState } from 'react'
import type { TickerItem, TickerSource } from './tickerSource'
import {
  TICKER_PASSES,
  TICKER_POP_MS,
  TICKER_SHOW_START,
  tickerSignature,
  tickerStep,
  tickerView,
} from './tickerShow'

// The strip above the chat box. It pops open when there is an update, crawls
// TICKER_PASSES passes, and pops closed; kept open, it stays in the column and
// rests still between updates (Developer, 2026-12-03). WHEN it shows is
// tickerShow.ts, pure and checked; this renders that and owns the timers.
//
// The crawl renders the run twice back to back and moves the track by exactly
// half its width per pass, so a pass ends on the frame it started from. Hover
// or focus pauses it (index.css) and the timer with it, so the strip never
// closes under a reader. Reduced motion stills the crawl; the timers still
// run, so it still opens for an update and closes after the same time.
const SPEED_PX_PER_S = 28

// A timeout that can be paused and resumed, for the passes.
function pausable(ms: number, fire: () => void) {
  let left = ms
  let at = 0
  let id: ReturnType<typeof setTimeout> | null = null
  let over = false
  const resume = () => {
    if (over || id !== null) return
    at = Date.now()
    id = setTimeout(() => { id = null; over = true; fire() }, left)
  }
  const pause = () => {
    if (id === null) return
    clearTimeout(id)
    id = null
    left = Math.max(0, left - (Date.now() - at))
  }
  const cancel = () => { pause(); over = true }
  return { pause, resume, cancel }
}

export function Ticker({
  source,
  kept,
  onKept,
}: {
  source: TickerSource
  // The user keeps it open (account data, the caller's).
  kept: boolean
  onKept: (v: boolean) => void
}) {
  const [items, setItems] = useState<TickerItem[]>([])
  const [show, dispatch] = useReducer(tickerStep, TICKER_SHOW_START)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<ReturnType<typeof pausable> | null>(null)
  const hoverRef = useRef(false)
  const focusRef = useRef(false)
  // Read by the passes timer when it fires: kept at THAT moment decides
  // whether it rests or closes. Written in an effect, not in render (G-tc01).
  const keptRef = useRef(kept)
  useEffect(() => { keptRef.current = kept }, [kept])

  useEffect(() => source.subscribe((next) => {
    setItems(next)
    dispatch({ kind: 'items', sig: tickerSignature(next) })
  }), [source])

  const view = tickerView(show, kept, items.length > 0)
  const moving = view === 'float-crawl' || view === 'kept-crawl'
  const float = view === 'float-crawl' || view === 'float-closing'

  // One update's crawl: its duration follows the content's width so the SPEED
  // stays constant, and its passes end on a timer (G-tc06), not on an
  // animationend that reduced motion never fires.
  useEffect(() => {
    if (!moving) return
    const track = trackRef.current
    if (!track) return
    const ms = Math.max(8_000, Math.round((track.scrollWidth / 2 / SPEED_PX_PER_S) * 1000))
    track.style.setProperty('--tc-ticker-ms', `${ms}ms`)
    const t = pausable(ms * TICKER_PASSES, () => dispatch({ kind: 'passed', kept: keptRef.current }))
    timerRef.current = t
    if (!hoverRef.current && !focusRef.current) t.resume()
    return () => { t.cancel(); if (timerRef.current === t) timerRef.current = null }
  }, [show.run, moving])

  // The pop closed unmounts it on a timer, never on animationend (G-tc06).
  const closing = view === 'float-closing'
  useEffect(() => {
    if (!closing) return
    const id = setTimeout(() => dispatch({ kind: 'closed' }), TICKER_POP_MS)
    return () => clearTimeout(id)
  }, [closing])

  if (view === 'none') return null

  const hold = () => {
    const t = timerRef.current
    if (!t) return
    if (hoverRef.current || focusRef.current) t.pause()
    else t.resume()
  }

  const run = (suffix: string, hidden: boolean) => (
    <div className="tc-ticker-run" aria-hidden={hidden || undefined}>
      {items.map((item) => (
        <span key={`${item.id}${suffix}`} className="tc-ticker-item">
          {item.href
            ? <a href={item.href} target="_blank" rel="noreferrer">{item.text}</a>
            : item.text}
        </span>
      ))}
    </div>
  )

  const cls = ['tc-ticker', float && 'tc-ticker--float', closing && 'tc-ticker--closing']
    .filter(Boolean).join(' ')

  return (
    // The anchor is what the column lays out. Floating, it takes no height and
    // the strip hangs from it over the timeline's bottom edge, so a pop-up
    // moves nothing (no-forced-reflow-law). Kept, it takes the strip's height:
    // the user asked for that room.
    <div className={float ? 'tc-ticker-anchor tc-ticker-anchor--float' : 'tc-ticker-anchor'}>
      <div
        className={cls}
        aria-label="ticker"
        data-prov="ticker"
        data-view={view}
        onPointerEnter={() => { hoverRef.current = true; hold() }}
        onPointerLeave={() => { hoverRef.current = false; hold() }}
        onFocus={() => { focusRef.current = true; hold() }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          focusRef.current = false
          hold()
        }}
      >
        {moving
          ? (
            <div className="tc-ticker-track" key={show.run} ref={trackRef}>
              {run('', false)}
              {run(':loop', true)}
            </div>
          )
          : <div className="tc-ticker-still">{run('', false)}</div>}
        {kept
          ? (
            <button
              type="button"
              className="tc-ticker-toggle"
              onClick={() => { dispatch({ kind: 'release' }); onKept(false) }}
              title="Stop keeping the ticker open: it will open only when there is news"
            >
              Close
            </button>
          )
          : (
            <button
              type="button"
              className="tc-ticker-toggle"
              onClick={() => { dispatch({ kind: 'keep' }); onKept(true) }}
              title="Keep the ticker open above the chat box"
            >
              Keep open
            </button>
          )}
      </div>
    </div>
  )
}
