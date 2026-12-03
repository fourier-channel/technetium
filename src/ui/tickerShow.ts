// When the ticker is on screen, and how (Developer, 2026-12-03): it pops open
// when there is an update, crawls a few passes, then pops closed again. The
// user may choose to keep it open, and that choice is the only way it stays
// visible.
//
// Read here, and open to the Developer's overturning: a ticker kept open
// crawls its passes for each update too and then rests still, showing the
// items, which the user can scroll sideways. A crawl that never ended would
// break the no-infinite-animations ruling of 2026-12-02 for every user who
// keeps it.
//
// What is remembered: "kept open" is account data (tickerEcho.ts), so it
// follows the user. What is deliberately NOT remembered: which update was last
// shown. The first delivery after a load pops it open, because this load has
// not shown it yet; remembering it would need a write on every update for a
// strip that is meant to pass.
//
// Pure, so the check suite proves every phase and view
// (checks/tickerShow.check.ts); Ticker.tsx renders what this decides and owns
// the timers.

// How many times the run crosses the strip on an update.
export const TICKER_PASSES = 3
// The pop open and pop closed, ms. index.css's tc-ticker-pop-in/out use the
// same number (the check reads both).
export const TICKER_POP_MS = 220

export type TickerPhase =
  | 'hidden' // nothing new to show
  | 'crawling' // an update is crossing the strip
  | 'closing' // popping closed; unmounted when the pop's timer fires
  | 'resting' // kept open, its passes done, still

export interface TickerShow {
  phase: TickerPhase
  // The last delivery seen, by content: a poll that brings the same items
  // back is not an update.
  seen: string
  // Counts updates. Keys the moving track, so each update is a fresh element
  // and a fresh, finite crawl.
  run: number
}

export const TICKER_SHOW_START: TickerShow = { phase: 'hidden', seen: '', run: 0 }

export type TickerEvent =
  | { kind: 'items'; sig: string } // a delivery, by tickerSignature
  | { kind: 'passed'; kept: boolean } // the passes have run
  | { kind: 'closed' } // the pop closed has run
  | { kind: 'keep' } // the user keeps it open
  | { kind: 'release' } // the user lets a kept ticker close

export function tickerSignature(items: readonly { id: string; text: string; href?: string }[]): string {
  return items.map((i) => `${i.id}\u0001${i.text}\u0001${i.href ?? ''}`).join('\u0002')
}

export function tickerStep(s: TickerShow, e: TickerEvent): TickerShow {
  switch (e.kind) {
    case 'items':
      if (e.sig === '') return s.phase === 'hidden' && s.seen === '' ? s : { ...s, phase: 'hidden', seen: '' }
      if (e.sig === s.seen) return s
      return { phase: 'crawling', seen: e.sig, run: s.run + 1 }
    case 'passed':
      return s.phase === 'crawling' ? { ...s, phase: e.kept ? 'resting' : 'closing' } : s
    case 'closed':
      return s.phase === 'closing' ? { ...s, phase: 'hidden' } : s
    case 'keep':
      return s.phase === 'closing' ? { ...s, phase: 'resting' } : s
    case 'release':
      return s.phase === 'resting' || s.phase === 'hidden' ? { ...s, phase: 'closing' } : s
  }
}

// What is drawn:
//   none           nothing
//   float-crawl    over the timeline's bottom edge, crawling; pushes nothing
//                  (no-forced-reflow-law: the user did not ask for it)
//   float-closing  the same, popping closed
//   kept-crawl     in the column above the chat box, crawling (the user asked
//                  for the room it takes)
//   kept-still     in the column, still
export type TickerView = 'none' | 'float-crawl' | 'float-closing' | 'kept-crawl' | 'kept-still'

export function tickerView(s: TickerShow, kept: boolean, hasItems: boolean): TickerView {
  if (!hasItems) return 'none'
  if (kept) return s.phase === 'crawling' ? 'kept-crawl' : 'kept-still'
  if (s.phase === 'crawling') return 'float-crawl'
  if (s.phase === 'closing') return 'float-closing'
  return 'none'
}
