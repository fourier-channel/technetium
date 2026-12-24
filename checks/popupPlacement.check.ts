// Checks for where an attached popup goes (launch-polish L5).
//
// "Unfurling to the right, with a true attached popup behavior that covers
// the user list if needed -- don't constrain it to its own panel." So: the
// popup's top-left sits on its control and it grows right and down; only the
// WINDOW clamps it.
import { clearOf, DOCK_GAP, placeClear, placeUnfurl, POPUP_MARGIN, type AnchorRect, type Placement, type Size } from '../src/ui/popupPlacement.ts'
import { promptPlacement } from '../src/client/dragToDm.ts'
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const vp = { w: 1440, h: 900 }
const btn = (left: number, top: number, w = 90, h = 20) => ({ left, top, right: left + w, bottom: top + h })

console.log('\n-- it opens ON its control and unfurls rightward --')
{
  const p = placeUnfurl(btn(400, 300), { w: 360, h: 200 }, vp)
  check('top-left on the control', p.x === 400 && p.y === 300, p)
  // The member list is to the right of the chat; nothing here stops the
  // popup at the chat's edge, only at the window's.
  const q = placeUnfurl(btn(1000, 300), { w: 400, h: 200 }, vp)
  check('it may run over whatever is beside it, up to the window', q.x === 1000 && q.x + 400 <= vp.w - POPUP_MARGIN, q)
}

console.log('\n-- the window clamps it, and only as far as it must --')
{
  const p = placeUnfurl(btn(1300, 300), { w: 400, h: 200 }, vp)
  check('near the right edge it slides left just enough', p.x === vp.w - POPUP_MARGIN - 400, p)
  const q = placeUnfurl(btn(400, 800), { w: 360, h: 300 }, vp)
  check('near the bottom it slides up just enough', q.y === vp.h - POPUP_MARGIN - 300, q)
  const r = placeUnfurl(btn(2, 2), { w: 100, h: 100 }, vp)
  check('never past the top-left margin', r.x === POPUP_MARGIN && r.y === POPUP_MARGIN, r)
  const tall = placeUnfurl(btn(400, 300), { w: 360, h: 5000 }, vp)
  check('taller than the window: capped, and it scrolls', tall.maxH === vp.h - 2 * POPUP_MARGIN && tall.y === POPUP_MARGIN, tall)
  const wide = placeUnfurl(btn(400, 300), { w: 5000, h: 100 }, vp)
  check('wider than the window: pinned to the left margin', wide.x === POPUP_MARGIN, wide)
}

console.log('\n-- whole pixels, always --')
{
  const p = placeUnfurl({ left: 400.4, top: 300.6, right: 490.4, bottom: 320.6 }, { w: 360, h: 200 }, vp)
  check('rounded', Number.isInteger(p.x) && Number.isInteger(p.y), p)
}

console.log('\n-- the component uses the rule and escapes every clip --')
{
  const src = readFileSync('src/ui/AnchoredPopup.tsx', 'utf8')
  check('portalled to <body>', /createPortal\([\s\S]*document\.body/.test(src))
  check('placed by placeUnfurl, from the control\'s rect less the popup\'s own inset',
    /placeUnfurl\(\s*\n?\s*\{ left: a\.left - nudgeX, top: a\.top - nudgeY/.test(src))
  check('follows its control every frame (a carousel moves it by transform, which fires nothing)',
    /raf = requestAnimationFrame\(place\)/.test(src))
  check('closes when the control is clipped out of view by ANY ancestor, not just a scroller',
    /new IntersectionObserver\(/.test(src) && /io\?\.observe\(anchor\)/.test(src))
  check('an outside press blurs a field inside first, so its commit-on-blur runs',
    /if \(active instanceof HTMLElement && pop\.contains\(active\)\) active\.blur\(\)/.test(src))
  check('a dismissal that is not on a control closes only the innermost layer',
    /document\.addEventListener\('click', swallowClick, \{ capture: true, once: true \}\)/.test(src))
  check('focus goes back to the control however the popup closed', /anchor\.focus\(\{ preventScroll: true \}\)/.test(src))
  check('Escape is taken in the capture phase and stopped (the lightbox also closes on it)',
    /addEventListener\('keydown', onKeyDown, true\)/.test(src) && /e\.stopPropagation\(\)\s*\n\s*e\.preventDefault\(\)/.test(src))
  for (const ev of ['onClick', 'onDoubleClick', 'onPointerDown', 'onPointerUp', 'onPointerMove', 'onMouseDown', 'onMouseUp', 'onWheel', 'onContextMenu', 'onFocus', 'onBlur', 'onKeyDown']) {
    check(`portal ${ev} does not bubble to the card, strip or backdrop behind it`, new RegExp(`${ev}=\\{stop\\}`).test(src))
  }
  check('positioned imperatively, not through React state', !/useState/.test(src))
  const css = readFileSync('src/index.css', 'utf8')
  const block = /\.tc-anchored-pop \{([^}]*)\}/.exec(css)?.[1] ?? ''
  check('fixed, over the page', /position:\s*fixed/.test(block))
  check('above the lightbox (1000) and below dialogs (2000)', /z-index:\s*1001/.test(block), block)
  check('never seen before it is placed', /\.tc-anchored-pop:not\(\[data-placed\]\)\s*\{\s*visibility:\s*hidden/.test(css))
}

console.log('\n-- placeClear: beside its control, never over it (the dock, board #1488) --')
{
  type Place = (a: AnchorRect, s: Size, v: Size) => Placement
  const sweep = (place: Place) => {
    let n = 0
    const bad: unknown[] = []
    for (const v of [{ w: 1280, h: 800 }, { w: 400, h: 700 }, { w: 1920, h: 1080 }, { w: 320, h: 240 }]) {
      for (const size of [{ w: 422, h: 140 }, { w: 300, h: 500 }, { w: 200, h: 2000 }]) {
        for (let top = 8; top + 28 <= v.h - 8; top += 13) {
          for (const left of [8, v.w / 2, v.w - 120]) {
            const a = { left, top, right: left + 114, bottom: top + 28 }
            const p = place(a, size, v)
            const h = Math.min(size.h, p.maxH)
            n++
            const overlaps = p.y < a.bottom && p.y + h > a.top
            const off = p.y < POPUP_MARGIN || p.y + h > v.h - POPUP_MARGIN || (p.x < POPUP_MARGIN && size.w <= v.w - 2 * POPUP_MARGIN)
            if (overlaps || off) bad.push({ v, size, a, p })
          }
        }
      }
    }
    return { n, bad }
  }
  const got = sweep(placeClear)
  check(`never over the button and always in the window, at ${got.n} placements`, got.n > 1000 && got.bad.length === 0, got.bad.slice(0, 2))
  check('SABOTAGE placeUnfurl (opens ON its control) is judged wrong', sweep(placeUnfurl).bad.length > 0)
  const docked = placeClear({ left: 8, top: 764, right: 122, bottom: 792 }, { w: 422, h: 140 }, { w: 1280, h: 800 })
  check('a dock in the bottom-left corner opens it above, whole', docked.y + 140 <= 764 && docked.y >= POPUP_MARGIN && docked.x === 8, docked)
  const top = placeClear({ left: 929, top: 8, right: 1043, bottom: 36 }, { w: 422, h: 140 }, { w: 1280, h: 800 })
  check('a dock in the top-right corner opens it below, slid left to stay whole', top.y >= 36 && top.x + 422 <= 1280 - POPUP_MARGIN, top)
  // Every panel the dock opens is placed by the one placeClear hook. The Zero
  // leave question was not, and the dock (drawn above the page) covered its
  // Discard button in Firefox at 1280x682 (2026-12-24).
  const hook = readFileSync('src/ui/popupFocus.ts', 'utf8')
  check('usePopupClear places by placeClear', /export function usePopupClear\([^)]*\)[^{]*\{[\s\S]*?placeClear\(\s*anchor,/.test(hook))
  for (const f of ['src/ui/BlocklistControl.tsx', 'src/ui/ZeroButton.tsx']) {
    const src = readFileSync(f, 'utf8')
    check(`${f} is placed by usePopupClear, never usePopupAt`, /usePopupClear\(ref, anchor\)/.test(src) && !/usePopupAt\(/.test(src))
  }
}

console.log('\n-- never under the dock (board #3605) --')
{
  // The case that was hit: 1366x682, the dock in the bottom-left corner,
  // Manage session opened from the room list header, taller than the window.
  const v = { w: 1366, h: 682 }
  const dock = { left: 8, top: 646, right: 579, bottom: 674 }
  const meets = (p: Placement, size: Size, d: AnchorRect) => {
    const h = Math.min(size.h, p.maxH)
    return p.x < d.right && p.x + size.w > d.left && p.y < d.bottom && p.y + h > d.top
  }
  const tall = { w: 576, h: 856 }
  const before = placeUnfurl(btn(8, 70), tall, v)
  check('without the dock it ran under it (the bug, as measured)', meets(before, tall, dock), before)
  const after = placeUnfurl(btn(8, 70), tall, v, POPUP_MARGIN, dock)
  check('with it, the popup ends above the dock, capped, and scrolls',
    !meets(after, tall, dock) && after.y + after.maxH <= dock.top - DOCK_GAP && after.maxH === dock.top - DOCK_GAP - POPUP_MARGIN, after)
  check('and keeps its x, beside its control', after.x === before.x, after)
  // Dock in the top-left corner: Done in the popup's head sat under it.
  const top = { left: 8, top: 8, right: 579, bottom: 36 }
  const t = placeUnfurl(btn(8, 70), tall, v, POPUP_MARGIN, top)
  check('dock top-left: the popup starts below it', !meets(t, tall, top) && t.y >= top.bottom + DOCK_GAP, t)
  // The dock at its home under the header, popup opened just above it.
  const home = { left: 8, top: 110, right: 237, bottom: 137 }
  const h = placeUnfurl(btn(8, 70), tall, v, POPUP_MARGIN, home)
  check('dock at home: the popup goes to the roomier band, clear of it', !meets(h, tall, home) && h.y >= home.bottom + DOCK_GAP && h.y + h.maxH <= v.h - POPUP_MARGIN, h)
  // A short popup that fits whole on both sides takes the nearer band.
  const small = { w: 300, h: 100 }
  const mid = { left: 0, top: 400, right: 600, bottom: 430 }
  const n = placeUnfurl(btn(100, 380), small, v, POPUP_MARGIN, mid)
  // Anchored at 380, it would need to rise 86 to sit above, or drop 56 to sit below.
  check('fits either side: the nearer band, whole', !meets(n, small, mid) && n.maxH >= small.h && n.y === mid.bottom + DOCK_GAP, n)
  // A popup clear of the dock is not moved at all.
  const away = placeUnfurl(btn(700, 300), small, v, POPUP_MARGIN, dock)
  const plain = placeUnfurl(btn(700, 300), small, v)
  check('clear of the dock: placed exactly as before', JSON.stringify(away) === JSON.stringify(plain), { away, plain })
  check('no dock: clearOf returns the placement untouched', clearOf(plain, small, v, null) === plain)
  // placeClear (a dock control's own panel) obeys the same rule.
  const c = placeClear(btn(30, 650, 60, 20), { w: 340, h: 300 }, v, POPUP_MARGIN, DOCK_GAP, dock)
  check('placeClear: a dock panel sits wholly above the dock', !meets(c, { w: 340, h: 300 }, dock), c)
  // Swept: anchors across the window, both bottom and top docks, tall and
  // short popups, phone and laptop windows. Nothing may meet the dock.
  let bad: unknown = null
  let n2 = 0
  for (const vw of [{ w: 360, h: 640 }, { w: 390, h: 844 }, v, vp]) {
    for (const d of [
      { left: 8, top: vw.h - 36, right: Math.min(vw.w - 8, 579), bottom: vw.h - 8 },
      { left: 8, top: 8, right: Math.min(vw.w - 8, 579), bottom: 36 },
      { left: Math.max(8, vw.w - 579), top: vw.h - 36, right: vw.w - 8, bottom: vw.h - 8 },
    ]) {
      for (const size of [{ w: 200, h: 80 }, { w: 340, h: 300 }, { w: 576, h: 856 }]) {
        for (let ax = 0; ax < vw.w; ax += 97) {
          for (let ay = 0; ay < vw.h; ay += 61) {
            n2++
            const p = placeUnfurl(btn(ax, ay), size, vw, POPUP_MARGIN, d)
            const q = placeClear(btn(ax, ay), size, vw, POPUP_MARGIN, DOCK_GAP, d)
            if (!bad && (meets(p, size, d) || meets(q, size, d) || p.maxH <= 0)) bad = { vw, d, size, ax, ay, p, q }
          }
        }
      }
    }
  }
  check(`sweep: ${n2} anchors x sizes x docks x windows, none under the dock`, bad === null, bad)
  // The DM drop prompt skips a corner under the dock.
  const pr = promptPlacement({ x: 100, y: 600 }, { w: 200, h: 80 }, v, undefined, undefined, dock)
  check('DM drop prompt: a corner under the dock is passed over', !(pr.x < dock.right && pr.x + 200 > dock.left && pr.y < dock.bottom && pr.y + 80 > dock.top), pr)
  // Every placer hands the dock in: the source says so, so a new caller that
  // forgets it fails here rather than on a laptop.
  const src = (f: string) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8')
  check('AnchoredPopup places with dockBox() of its own document', /dockBox\(pop\.ownerDocument\)/.test(src('ui/AnchoredPopup.tsx')) && /POPUP_MARGIN,\s*dock,/.test(src('ui/AnchoredPopup.tsx')))
  const pf = src('ui/popupFocus.ts')
  check('placeAt and usePopupClear place with dockBox() of their own document', (pf.match(/dockBox\(el\.ownerDocument\)/g) ?? []).length === 2)
  check('DmDropPrompt places with dockBox() of its own document', /dockBox\(el\.ownerDocument\)/.test(src('ui/DmDropPrompt.tsx')))
}

// dockBox reads the dock's own document: the host, and the menus in its open
// shadow root that sit outside the host's box; nothing when there is no dock or
// it is hidden. Run with no global document, as the check suite has none.
{
  const { JSDOM } = await import('jsdom')
  const { dockBox } = await import('../src/ui/dockBox.ts')
  type R = { left: number; top: number; width: number; height: number }
  const at = (el: Element, r: R) => {
    ;(el as unknown as { getBoundingClientRect: () => unknown }).getBoundingClientRect = () => ({ ...r, right: r.left + r.width, bottom: r.top + r.height })
  }
  const none = new JSDOM('<p>x</p>').window.document
  check('dockBox: no dock is null', dockBox(none) === null)
  const doc = new JSDOM('<fourier-dock></fourier-dock>').window.document
  const dock = doc.querySelector('fourier-dock')!
  const root = dock.attachShadow({ mode: 'open' })
  root.innerHTML = '<div class="corners"></div><div class="panel"></div>'
  at(dock, { left: 8, top: 646, width: 571, height: 28 })
  at(root.querySelector('.corners')!, { left: 8, top: 484, width: 110, height: 157 })
  at(root.querySelector('.panel')!, { left: 0, top: 0, width: 0, height: 0 })
  const b = dockBox(doc)
  check('dockBox: the host and an open menu are one box', !!b && b.left === 8 && b.top === 484 && b.right === 579 && b.bottom === 674, b)
  at(root.querySelector('.corners')!, { left: 0, top: 0, width: 0, height: 0 })
  const c = dockBox(doc)
  check('dockBox: a closed menu adds nothing', !!c && c.top === 646, c)
  at(dock, { left: 0, top: 0, width: 0, height: 0 })
  check('dockBox: a hidden dock is null', dockBox(doc) === null)
}

if (failures > 0) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
