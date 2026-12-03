// The thread strip is as tall as what is in it, and no taller.
//
// Reported by the operator 2026-09-21: "The thread LIST view is too tall for
// the cards that occupy it." Its height came from the layout alone -- 0.22 of
// the viewport by default -- while the contents are a fixed 124px card under a
// small header, and the track is flex:1, so every surplus pixel became empty
// space around the card.
//
// space.ts had a pixel FLOOR for the strip and no ceiling, because nothing
// there knew how tall the content was. The first fix capped a share at the
// content's height and got that height wrong (the header rendered 11px taller
// than budgeted, the card 2px), so it cropped the card instead. Reported again
// 2026-09-24 ("all that dead space above and below the thread cards"): the
// strip is now exactly the sum of parts the CSS DECLARES, and every part is
// compared here against the stylesheet that draws it.
import { readFileSync } from 'node:fs'
import {
  THREAD_CARD_H, THREAD_HEAD_H, THREAD_TRACK_PAD_TOP, THREAD_TRACK_PAD_BOTTOM, PULLTAB_W, PULLTAB_CLOSED_H, PULLTAB_OPEN_H,
  PULLTAB_TOUCH_CLOSED_H, PULLTAB_TOUCH_OPEN_H, PULLTAB_TOUCH_HIT, PULLTAB_TOUCH_HIT_SPILL, SIDE_TAB_SPREAD,
  DM_TAB_BESIDE_TITLE, TITLE_HALF_W, PULLTAB_HALF_W, SORT_PILL_W, HEAD_PAD_X, threadStripHeight, threadStripCss,
} from '../src/ui/threadStrip.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const rule = (sel: string) => new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ''
const px = (block: string, prop: string) => {
  const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*(\\d+)px`).exec(block)
  return m ? Number(m[1]) : NaN
}

console.log('== every part of the strip is one number in two files, and they agree (D-tc01)')
const card = rule('.tc-carousel-card')
const head = rule('.tc-carousel-head')
const track = rule('.tc-carousel-track')
// Every block the selector opens, joined: a tab's size and its colour are
// separate rules on the same selector.
const tabRule = (sel: string) =>
  [...css.matchAll(new RegExp(`${sel.replace(/[.[\]]/g, (c) => '\\' + c)}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';')
const across = tabRule(".tc-pulltab[data-pull='down'], .tc-pulltab[data-pull='up']")
const sideways = tabRule(".tc-pulltab[data-pull='left'], .tc-pulltab[data-pull='right']")
check(`card height ${THREAD_CARD_H}px in the CSS`, px(card, 'height') === THREAD_CARD_H, px(card, 'height'))
check('and it is the WHOLE card (border-box), or the sum is 2px short', /box-sizing:\s*border-box/.test(card))
check(`header height ${THREAD_HEAD_H}px in the CSS`, px(head, 'height') === THREAD_HEAD_H, px(head, 'height'))
check('and it is border-box too', /box-sizing:\s*border-box/.test(head))
check('the header states its line-height, so the root 145% cannot grow it',
  /line-height:\s*\d+px/.test(head), head)
{
  const m = /padding:\s*(\d+)px 0 (\d+)px/.exec(track)
  check('the track pads top and bottom and NOTHING sideways (trackOffset owns x)', !!m, track)
  check(`top ${THREAD_TRACK_PAD_TOP}px and bottom ${THREAD_TRACK_PAD_BOTTOM}px, as the module says`,
    !!m && Number(m[1]) === THREAD_TRACK_PAD_TOP && Number(m[2]) === THREAD_TRACK_PAD_BOTTOM, m?.slice(1))
  check('border-box, so the padding is inside the track and not added to the strip',
    /box-sizing:\s*border-box/.test(track))
}
// L15: collapsed (down, left) 56 x 16; expanded (up, right) 56 x 20; the
// sideways pair is the same boxes turned 90 degrees.
check(`a tab across a border is ${PULLTAB_W}px long, and a sideways one is the same length`,
  px(across, 'width') === PULLTAB_W && px(sideways, 'height') === PULLTAB_W, [px(across, 'width'), px(sideways, 'height')])
check(`collapsed tabs are ${PULLTAB_CLOSED_H}px deep, expanded ${PULLTAB_OPEN_H}px, as the module says`,
  px(across, 'height') === PULLTAB_CLOSED_H && px(sideways, 'width') === PULLTAB_CLOSED_H &&
  px(tabRule(".tc-pulltab[data-open='true'][data-pull='down'], .tc-pulltab[data-open='true'][data-pull='up']"), 'height') === PULLTAB_OPEN_H &&
  px(tabRule(".tc-pulltab[data-open='true'][data-pull='left'], .tc-pulltab[data-open='true'][data-pull='right']"), 'width') === PULLTAB_OPEN_H)
check('an expanded tab is deeper than a collapsed one', PULLTAB_OPEN_H > PULLTAB_CLOSED_H)

// TOUCH (operator, 2026-10-10): the same numbers in the coarse-pointer block,
// and the press areas they make never reach a neighbour's.
// The coarse-pointer block that holds the tabs: the stylesheet has others.
const touch = [...css.matchAll(/@media \(pointer: coarse\) \{\n([\s\S]*?)\n\}/g)].map((m) => m[1]).find((b) => b.includes('.tc-pulltab')) ?? ''
const inTouch = (sel: string) => new RegExp(`${sel.replace(/[.[\]()]/g, (c) => '\\' + c)}\\s*\\{([^}]*)\\}`).exec(touch)?.[1] ?? ''
check(`on touch, sideways tabs are ${PULLTAB_TOUCH_CLOSED_H}px deep closed and ${PULLTAB_TOUCH_OPEN_H}px open`,
  px(inTouch(".tc-pulltab[data-pull='left'], .tc-pulltab[data-pull='right']"), 'width') === PULLTAB_TOUCH_CLOSED_H &&
  px(inTouch(".tc-pulltab[data-open='true'][data-pull='left'], .tc-pulltab[data-open='true'][data-pull='right']"), 'width') === PULLTAB_TOUCH_OPEN_H,
  touch.slice(0, 200))
const hits = ['right', 'left', 'down', 'up'].map((d) => inTouch(`.tc-pulltab[data-pull='${d}']::before`))
check(`on touch, every tab presses over ${PULLTAB_TOUCH_HIT}px, ${PULLTAB_TOUCH_HIT_SPILL}px past each end`,
  hits.every((h, i) => px(h, i < 2 ? 'width' : 'height') === PULLTAB_TOUCH_HIT &&
    new RegExp(`(${i < 2 ? 'top|bottom' : 'left|right'}): -${PULLTAB_TOUCH_HIT_SPILL}px`).test(h)), hits)
check('and the press area is deeper than the tab it belongs to', PULLTAB_TOUCH_HIT > PULLTAB_TOUCH_OPEN_H)
check('two tabs sharing a phone edge never press over each other',
  PULLTAB_W + 2 * PULLTAB_TOUCH_HIT_SPILL < SIDE_TAB_SPREAD, [PULLTAB_W + 2 * PULLTAB_TOUCH_HIT_SPILL, SIDE_TAB_SPREAD])
const acrossApart = [...app.matchAll(/'calc\(50% ([+-]) (\d+)px\)'/g)].map((m) => (m[1] === '+' ? 1 : -1) * Number(m[2]))
check('nor do the two tabs across the top of the chat (Direct message, Threads)',
  acrossApart.length === 2 && Math.abs(acrossApart[0] - acrossApart[1]) > PULLTAB_W + 2 * PULLTAB_TOUCH_HIT_SPILL, acrossApart)
check('collapsed is formant green, expanded formant orange, border and chevron alike -- by state, not direction',
  /\.tc-pulltab \{\s*--tc-pulltab-ink: var\(--mod-accent\);/.test(css) &&
  /\.tc-pulltab\[data-open='true'\] \{ --tc-pulltab-ink: var\(--mod-active-fg\); \}/.test(css) &&
  /border: 1\.5px solid var\(--tc-pulltab-ink\);/.test(css) && /color: var\(--tc-pulltab-ink\);/.test(css))

console.log('== the height is the sum of its parts, with no surplus to become dead space')
check('it is header + pad + card + pad',
  threadStripHeight() === THREAD_HEAD_H + THREAD_TRACK_PAD_TOP + THREAD_CARD_H + THREAD_TRACK_PAD_BOTTOM)
// The Hide-threads tab's lane is not dead space -- the tab rides in it -- so
// it is left out; what remains is air, and it stays small. (L15 made the
// expanded tab 20px deep, and the lane grew with it.)
check('the air around the card, the tab\'s lane aside, is small -- under 16px in total',
  THREAD_TRACK_PAD_TOP + (THREAD_TRACK_PAD_BOTTOM - PULLTAB_OPEN_H) < 16, THREAD_TRACK_PAD_TOP + THREAD_TRACK_PAD_BOTTOM - PULLTAB_OPEN_H)
check('the Hide-threads tab has its own lane below the card, with clearance',
  THREAD_TRACK_PAD_BOTTOM >= PULLTAB_OPEN_H + 4, [THREAD_TRACK_PAD_BOTTOM, PULLTAB_OPEN_H])
check('the CSS value is that number in px, not a share of the layout',
  threadStripCss() === `${threadStripHeight()}px`, threadStripCss())

console.log('== the tile and the tab take the SAME expression')
// They are one edge. Two expressions of it drift, which is the shape of bug
// dmStrip.ts exists to end.
check('one value is computed', /const threadStripH = threadStripCss\(\)/.test(app))
check('the tile uses it', /height: threadListReveal\.shown \? threadStripH : 0/.test(app))
check('the tab\'s rail uses it, on the tile\'s own reveal (it rides that edge, tabRide.ts)', /offset=\{threadListReveal\.shown \? threadStripH : '0px'\} durationMs=\{threadListReveal\.durationMs\}/.test(app))
check('no share of the layout survives in App to be reached for',
  !/threadsShareOfChatColumn|threadsShare\b/.test(app))

console.log('== the DM tab rides the strip, in the strip\'s coordinates, in the free lane')
{
  // Evaluate the CSS expression at real strip widths and check what it lands
  // on. Widths: a wide screen, 1440 with a thread open (598), and the narrow
  // end where the title hides (<= 390) and the chat column's floor (320).
  const m = /^min\(calc\(50% \+ (\d+)px\), calc\(100% - (\d+)px\)\)$/.exec(DM_TAB_BESIDE_TITLE)
  check('the tab position is min(right of the title, left of the sort pill)', !!m, DM_TAB_BESIDE_TITLE)
  const right = m ? Number(m[1]) : 0
  const fromEnd = m ? Number(m[2]) : 0
  check('right of the title by at least a gap', right - PULLTAB_HALF_W >= TITLE_HALF_W + 8, right)
  // The container is the header's content box: the strip less its padding.
  const capMax = Number(/@container tc-threadlist-head \(max-width: (\d+)px\) \{\s*\.tc-threadlist-caption/.exec(css)?.[1] ?? NaN)
  const titleMax = Number(/@container tc-threadlist-head \(max-width: (\d+)px\) \{\s*\.tc-threadlist-title/.exec(css)?.[1] ?? NaN)
  for (const W of [1048, 700, 598, 582, 480, 440, 431, 420, 360, 320]) {
    const c = Math.min(W / 2 + right, W - fromEnd)
    const tab: [number, number] = [c - PULLTAB_HALF_W, c + PULLTAB_HALF_W]
    const inner = W - 2 * HEAD_PAD_X
    const captions = inner > capMax
    const titleShown = inner > titleMax
    const title: [number, number] = [W / 2 - TITLE_HALF_W, W / 2 + TITLE_HALF_W]
    const left: [number, number] = [HEAD_PAD_X, HEAD_PAD_X + 127 + (captions ? 80 : 0)]
    const sort: [number, number] = [W - HEAD_PAD_X - SORT_PILL_W - (captions ? 50 : 0), W - HEAD_PAD_X]
    const hit = (x: [number, number], y: [number, number]) => x[0] < y[1] && y[0] < x[1]
    check(`at ${W}px it touches neither the title, the scope pills nor the sort`,
      !(titleShown && hit(tab, title)) && !hit(tab, left) && !hit(tab, sort),
      { tab, title: titleShown ? title : 'hidden', left, sort })
  }
  check('App places it on the strip only while the strip is on screen (closing included)',
    /const dmTabOnStrip = !!\(dockRoom && !space\.leaves\.dock\.open && selectedRoom && threadListReveal\.mounted\)/.test(app))
  // Since 2026-10-05 the dock's ONE tab rides <main>'s rail (tabRide.ts), so
  // the strip's position is translated into <main>'s coordinates: the strip
  // is <main> less the domain tile on its right.
  check('there, beside the title in <main>\'s coordinates (the strip less the domain)',
    /left: seat === 'start' && dmTabOnStrip \? dmTabBesideTitle\(domainWidth\) : 'calc\(50% - 40px\)'/.test(app))
  {
    const { dmTabBesideTitle } = await import('../src/ui/threadStrip.ts')
    check('with no domain it is exactly the strip\'s own expression', dmTabBesideTitle(0) === DM_TAB_BESIDE_TITLE)
    // The same point, two ways: in the strip (width S) and in <main> (S + D).
    const at = (expr: string, W: number) => {
      const m = /^min\(calc\(\(100% - (\d+)px\) \/ 2 \+ (\d+)px\), calc\(100% - (\d+)px - (\d+)px\)\)$/.exec(expr)
      return m ? Math.min((W - +m[1]) / 2 + +m[2], W - +m[3] - +m[4]) : NaN
    }
    const strip = (S: number) => Math.min(S / 2 + right, S - fromEnd)
    check('with a domain open, <main>\'s expression lands where the strip\'s would',
      [[600, 300], [900, 420], [400, 200]].every(([S, D]) => Math.abs(at(dmTabBesideTitle(D), S + D) - strip(S)) < 0.01))
  }
}

console.log('== the strip is not a scroll container, and the header keeps its columns')
{
  const carousel = rule('.tc-carousel')
  check('overflow: clip, so focusing a control off to the side cannot scroll the strip',
    /overflow:\s*clip/.test(carousel), carousel)
  const titleRule = rule('.tc-threadlist-title')
  check('the title names column 2', /grid-column:\s*2/.test(titleRule), titleRule)
  check('the sides name columns 1 and 3',
    /\[data-side='left'\] \{ grid-column: 1;/.test(css) && /\[data-side='right'\] \{ grid-column: 3;/.test(css))
  const cap = /@container tc-threadlist-head \(max-width: (\d+)px\) \{\s*\.tc-threadlist-caption/.exec(css)
  const tit = /@container tc-threadlist-head \(max-width: (\d+)px\) \{\s*\.tc-threadlist-title/.exec(css)
  check('captions go first, the title only when the controls alone no longer fit beside it',
    !!cap && !!tit && Number(cap[1]) > Number(tit[1]) && Number(tit[1]) + 2 * 10 >= 2 * 127 + 110 + 24, [cap?.[1], tit?.[1]])
}

console.log('== the closed Threads tab never sits over the title bar\'s controls')
{
  const { THREADS_TAB_OFFSET, THREADS_TAB_CLEAR, threadsTabBand } = await import('../src/ui/threadStrip.ts')
  check(`App seats the Threads tab ${THREADS_TAB_OFFSET}px right of centre, as the module says`,
    acrossApart.includes(THREADS_TAB_OFFSET), acrossApart)
  // The tab's right edge (with the touch spill) at bar width W.
  const edge = (W: number, coarse: boolean) => W / 2 + THREADS_TAB_OFFSET + PULLTAB_HALF_W + (coarse ? PULLTAB_TOUCH_HIT_SPILL : 0)
  // Seen 2026-12-03 at 390px: the controls began at 159px, under the tab.
  check('at a phone\'s width the controls are under the tab, so the bar grows a band the tab\'s depth',
    threadsTabBand(358, 159, true) === PULLTAB_CLOSED_H && threadsTabBand(358, 159, false) === PULLTAB_CLOSED_H)
  check('on a wide column the controls are clear of it, and the bar keeps its height',
    threadsTabBand(850, 640, false) === 0 && threadsTabBand(850, 640, true) === 0)
  let edgesOk = true
  for (const W of [320, 390, 480, 600, 768, 1024, 1600]) {
    for (const coarse of [false, true]) {
      const e = edge(W, coarse) + THREADS_TAB_CLEAR
      // Just clear: no band. One pixel under: a band.
      if (threadsTabBand(W, Math.ceil(e), coarse) !== 0 || threadsTabBand(W, Math.ceil(e) - 1, coarse) !== PULLTAB_CLOSED_H) edgesOk = false
    }
  }
  check('the band starts exactly where the controls would meet the tab, touch spill included, at every width', edgesOk)
  check('a touch screen needs the band sooner, by the spill', threadsTabBand(600, Math.ceil(edge(600, false) + THREADS_TAB_CLEAR) + 1, true) === PULLTAB_CLOSED_H)
  check('an unmeasured bar draws no band', threadsTabBand(0, 0, false) === 0 && threadsTabBand(NaN, 0, true) === 0)
  const band = /\.tc-titlebar\[data-tab-band='on'\] \{([^}]*)\}/.exec(css)?.[1] ?? ''
  check('the band is the bar\'s height plus the band, and its row sits below it',
    /height:\s*calc\(var\(--tc-titlebar-h\) \+ var\(--tc-tab-band\)\)/.test(band) && /padding-top:\s*var\(--tc-tab-band\)/.test(band), band)
  const clipZ = Number(/\.tc-tabclip \{[^}]*z-index:\s*(\d+)/.exec(css)?.[1])
  const toolsZ = Number(/\.tc-titlebar\[data-tab-band='on'\] \.tc-titlebar-tools \{[^}]*position:\s*relative;[^}]*z-index:\s*(\d+)/.exec(css)?.[1])
  check('in the band, the controls sit over the tab\'s clip, so its touch press area cannot take their taps',
    toolsZ > clipZ, [toolsZ, clipZ])
  const tl = readFileSync(new URL('../src/ui/Timeline.tsx', import.meta.url), 'utf8')
  check('Timeline measures only while the tab is over its bar, and never sets state in the effect body',
    /const tabOver = threadListOpen === false/.test(tl) && /const tabBand = tabOver \? measuredBand : 0/.test(tl) &&
    /new ResizeObserver\(measure\)/.test(tl))
}

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nthread strip: all checks passed')
