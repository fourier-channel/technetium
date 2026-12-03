// The ticker pops open when there is an update, crawls TICKER_PASSES passes,
// and pops closed; kept open by the user, it stays (Developer, 2026-12-03).
// src/ui/tickerShow.ts decides when and how it shows; this proves every phase
// and view over its whole input space, and that Ticker.tsx and index.css say
// the same numbers (D-tc01).
import { readFileSync } from 'node:fs'
import {
  TICKER_PASSES,
  TICKER_POP_MS,
  TICKER_SHOW_START,
  tickerSignature,
  tickerStep,
  tickerView,
  type TickerEvent,
  type TickerPhase,
  type TickerShow,
} from '../src/ui/tickerShow.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const PHASES: TickerPhase[] = ['hidden', 'crawling', 'closing', 'resting']
const EVENTS: TickerEvent[] = [
  { kind: 'items', sig: '' },
  { kind: 'items', sig: 'a' },
  { kind: 'items', sig: 'b' },
  { kind: 'passed', kept: false },
  { kind: 'passed', kept: true },
  { kind: 'closed' },
  { kind: 'keep' },
  { kind: 'release' },
]
const states: TickerShow[] = []
for (const phase of PHASES) for (const seen of ['', 'a']) states.push({ phase, seen, run: 4 })

console.log('\n-- an update pops it open and crawls --')
{
  const s = tickerStep(TICKER_SHOW_START, { kind: 'items', sig: 'a' })
  check('the first delivery after a load crawls', s.phase === 'crawling' && s.run === 1 && s.seen === 'a')
  check('the same items again are not an update', tickerStep(s, { kind: 'items', sig: 'a' }) === s)
  const t = tickerStep({ ...s, phase: 'hidden' }, { kind: 'items', sig: 'b' })
  check('new items after it closed crawl again, as a new run', t.phase === 'crawling' && t.run === 2)
  const u = tickerStep(s, { kind: 'items', sig: 'b' })
  check('new items mid-crawl restart the crawl as a new run', u.phase === 'crawling' && u.run === 2)
  for (const st of states) {
    const e = tickerStep(st, { kind: 'items', sig: '' })
    check(`nothing to show from ${st.phase}/${st.seen || '-'} hides it and forgets`, e.phase === 'hidden' && e.seen === '')
  }
}

console.log('\n-- its passes end it, or rest it when kept --')
{
  const crawl: TickerShow = { phase: 'crawling', seen: 'a', run: 1 }
  check('passes run, not kept: it pops closed', tickerStep(crawl, { kind: 'passed', kept: false }).phase === 'closing')
  check('passes run, kept: it rests', tickerStep(crawl, { kind: 'passed', kept: true }).phase === 'resting')
  const closing: TickerShow = { phase: 'closing', seen: 'a', run: 1 }
  check('the pop closed ends hidden', tickerStep(closing, { kind: 'closed' }).phase === 'hidden')
  check('keep while closing catches it and rests', tickerStep(closing, { kind: 'keep' }).phase === 'resting')
  for (const p of ['resting', 'hidden'] as const) {
    check(`release from ${p} pops closed`, tickerStep({ ...crawl, phase: p }, { kind: 'release' }).phase === 'closing')
  }
  check('release mid-crawl leaves the crawl to finish its passes',
    tickerStep(crawl, { kind: 'release' }).phase === 'crawling')
  // Stray events (a timer that fired late) change nothing.
  for (const st of states) {
    for (const e of EVENTS) {
      if (e.kind === 'items') continue
      const legal =
        (e.kind === 'passed' && st.phase === 'crawling') ||
        (e.kind === 'closed' && st.phase === 'closing') ||
        (e.kind === 'keep' && st.phase === 'closing') ||
        (e.kind === 'release' && (st.phase === 'resting' || st.phase === 'hidden'))
      if (!legal) check(`${e.kind} from ${st.phase} is a no-op`, tickerStep(st, e) === st)
    }
  }
}

console.log('\n-- what is drawn --')
{
  const want: Record<string, string> = {
    'hidden/false': 'none', 'crawling/false': 'float-crawl', 'closing/false': 'float-closing', 'resting/false': 'none',
    'hidden/true': 'kept-still', 'crawling/true': 'kept-crawl', 'closing/true': 'kept-still', 'resting/true': 'kept-still',
  }
  for (const phase of PHASES) {
    for (const kept of [false, true]) {
      const s: TickerShow = { phase, seen: 'a', run: 1 }
      check(`${phase}, kept=${kept}: ${want[`${phase}/${kept}`]}`, tickerView(s, kept, true) === want[`${phase}/${kept}`])
      check(`${phase}, kept=${kept}, no items: none`, tickerView(s, kept, false) === 'none')
    }
  }
}

console.log('\n-- the only way it stays visible is the user keeping it --')
{
  // From every state, not kept, with items: run the timers it arms (passed
  // while crawling, closed while closing) and no new delivery. It must reach
  // nothing drawn within two steps, so a strip nobody kept never stays.
  for (const st of states) {
    let s = st
    for (let i = 0; i < 2; i++) {
      if (s.phase === 'crawling') s = tickerStep(s, { kind: 'passed', kept: false })
      else if (s.phase === 'closing') s = tickerStep(s, { kind: 'closed' })
    }
    check(`not kept, from ${st.phase}: its timers bring it to nothing drawn`, tickerView(s, false, true) === 'none')
  }
  // And a kept ticker with items is always drawn.
  for (const st of states) {
    check(`kept, ${st.phase}: drawn`, tickerView(st, true, true) !== 'none')
  }
  // A kept ticker moves only while an update crawls; at rest it is still.
  check('kept and resting is still, not crawling',
    tickerView({ phase: 'resting', seen: 'a', run: 1 }, true, true) === 'kept-still')
}

console.log('\n-- the signature --')
{
  const a = [{ id: '1', text: 'one', href: 'x' }]
  check('same items, same signature', tickerSignature(a) === tickerSignature([{ id: '1', text: 'one', href: 'x' }]))
  check('changed text is a new signature', tickerSignature(a) !== tickerSignature([{ id: '1', text: 'two', href: 'x' }]))
  check('changed link is a new signature', tickerSignature(a) !== tickerSignature([{ id: '1', text: 'one' }]))
  check('no items is the empty signature', tickerSignature([]) === '')
  check('fields do not run together',
    tickerSignature([{ id: 'ab', text: 'c' }]) !== tickerSignature([{ id: 'a', text: 'bc' }]))
}

console.log('\n-- the CSS and the component say the same numbers (D-tc01) --')
{
  const read = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
  const css = read('index.css')
  const tsx = read('ui/Ticker.tsx')
  const crawl = /\.tc-ticker-track \{[^}]*animation:\s*tc-ticker-crawl\s+var\(--tc-ticker-ms[^)]*\)\s+linear\s+(\d+)\s*;/.exec(css)
  check(`the crawl's CSS count is TICKER_PASSES (${TICKER_PASSES})`, crawl !== null && Number(crawl[1]) === TICKER_PASSES, crawl?.[1])
  const popIn = /\.tc-ticker--float \{[^}]*animation:\s*tc-ticker-pop-in\s+(\d+)ms/.exec(css)
  const popOut = /\.tc-ticker--closing \{[^}]*animation:\s*tc-ticker-pop-out\s+(\d+)ms/.exec(css)
  check(`the pop open is TICKER_POP_MS (${TICKER_POP_MS})`, popIn !== null && Number(popIn[1]) === TICKER_POP_MS, popIn?.[1])
  check(`the pop closed is TICKER_POP_MS (${TICKER_POP_MS})`, popOut !== null && Number(popOut[1]) === TICKER_POP_MS, popOut?.[1])
  check('the float anchor takes no height (no-forced-reflow-law)',
    /\.tc-ticker-anchor--float \{[^}]*height:\s*0;/.test(css))
  check('the floating strip hangs absolute from it', /\.tc-ticker--float \{[^}]*position:\s*absolute;/.test(css))
  check('Ticker.tsx ends the passes and the pop on timers, never on animationend (G-tc06)',
    /pausable\(ms \* TICKER_PASSES/.test(tsx) && /setTimeout\(\(\) => dispatch\(\{ kind: 'closed' \}\), TICKER_POP_MS\)/.test(tsx) &&
    !/onAnimationEnd|addEventListener\(['"]animationend/.test(tsx))
}

if (failures > 0) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
