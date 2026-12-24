// Is any control of the Manage session popup under <fourier-dock>? (board #3605)
//
//   PLAYWRIGHT_CORE=<playwright-core dir> node tools/probe/dock-over-popup.mjs <origin/> firefox|chromium [WxH]
//
// Signs tcprobe in (tcprobe.mjs probeRun, which signs out again however the
// run ends), opens Manage session and reads, for each state below, what
// document.elementFromPoint finds at the centre of EVERY button in the popup:
// the button itself (or something inside it) is clear; anything else covers
// it, and is named with its box. Layout facts only: no page text is read
// beyond the popup's own button labels.
//
// States: the dock where the app put it; popup scrolled to the bottom and to
// the top; the dock's corner menu open (opened by a contextmenu event sent to
// the dock in the page, which presses nothing outside the popup and so does
// not close it); and the dock moved to each corner for the measurement only
// (the attribute, never the saved choice).
//
// Exit 0 nothing covered, 1 something covered (each case printed), 2 usage,
// 3 unmeasured (the popup or the dock was not there to measure).
import { createRequire } from 'node:module'
import { probeRun } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1366x682'] = process.argv.slice(2)
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims) {
  console.error('usage: dock-over-popup.mjs <origin with trailing slash> firefox|chromium [WxH]'); process.exit(2)
}
const viewport = { width: +dims[1], height: +dims[2] }
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } }
  : { headless: true }

// Runs in the page: every button of the popup, and who is on top at its centre.
function measure() {
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
  const name = (el) => {
    if (!el) return 'nothing'
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''
    const b = box(el)
    return `${el.tagName.toLowerCase()}${cls}${el.dataset?.button ? `[data-button=${el.dataset.button}]` : ''}@${b.x},${b.y},${b.w}x${b.h}`
  }
  const dock = document.querySelector('fourier-dock')
  const pop = document.querySelector('.tc-anchored-pop.tc-manage-session')
  if (!pop) return { error: 'no Manage session popup' }
  const covered = []
  let clear = 0
  for (const b of pop.querySelectorAll('button')) {
    const r = b.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const pr = pop.getBoundingClientRect()
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    // Scrolled out of the popup's own box is not covered, only not in view.
    if (cy < pr.top || cy > pr.bottom) continue
    const at = document.elementFromPoint(cx, cy)
    if (at && (at === b || b.contains(at))) { clear++; continue }
    // Under the popup's own sticky head or foot is scrolled out of view, the
    // same as above: the popup's chrome does not scroll, its content passes
    // under it. Only something outside the popup covers.
    if (at && pop.contains(at)) continue
    const inner = at?.shadowRoot?.elementFromPoint(cx, cy) ?? null
    covered.push({ button: b.textContent.trim().slice(0, 24), at: name(b), by: name(at), inner: inner ? name(inner) : null })
  }
  const open = dock ? [...dock.shadowRoot.querySelectorAll('.panel, .corners, .volume')].filter((e) => e.getClientRects().length).map(name) : []
  return {
    vp: `${innerWidth}x${innerHeight}`,
    dock: dock ? { box: name(dock), corner: dock.getAttribute('corner'), folded: dock.hasAttribute('data-open') ? 'open' : null, open } : null,
    home: document.querySelector('[data-dock-home]') ? name(document.querySelector('[data-dock-home]')) : null,
    pop: { box: name(pop), scrollTop: Math.round(pop.scrollTop), scrollHeight: pop.scrollHeight, clientHeight: pop.clientHeight },
    logOut: (() => { const l = [...pop.querySelectorAll('.tc-manage-session-foot button')].find((b) => b.textContent.trim() === 'Log out'); return l ? name(l) : null })(),
    clear,
    covered,
  }
}

let anyCovered = false
let unmeasured = false
const report = (state, m) => {
  if (m.error) { unmeasured = true; console.log(`${state}: UNMEASURED ${m.error}`); return }
  if (m.covered.length) anyCovered = true
  console.log(`${state}: ${m.covered.length ? 'COVERED' : 'clear'} (${m.clear} clear) logOut=${m.logOut} dock=${JSON.stringify(m.dock)} home=${m.home} pop=${JSON.stringify(m.pop)}`)
  for (const c of m.covered) console.log(`  ${c.button} ${c.at} under ${c.by}${c.inner ? ' > ' + c.inner : ''}`)
}

console.log(`engine: ${engine}; viewport ${size}`)
try {
  await probeRun(pw[engine], base, async (page) => {
    const manage = page.locator('button.tc-manage-session-btn')
    await manage.waitFor({ state: 'visible', timeout: 20000 })
    await page.locator('fourier-dock').waitFor({ state: 'attached', timeout: 20000 })
    await page.waitForTimeout(1500)
    if ((await manage.getAttribute('aria-expanded')) !== 'true') await manage.click()
    await page.locator('.tc-manage-session-foot button.tc-pill').first().waitFor({ state: 'visible', timeout: 10000 })
    await page.waitForTimeout(800)
    const pop = '.tc-anchored-pop.tc-manage-session'
    report('as placed', await page.evaluate(measure))
    await page.evaluate((s) => { const p = document.querySelector(s); p.scrollTop = p.scrollHeight }, pop)
    await page.waitForTimeout(300)
    report('scrolled bottom', await page.evaluate(measure))
    await page.evaluate((s) => { document.querySelector(s).scrollTop = 0 }, pop)
    await page.waitForTimeout(300)
    report('scrolled top', await page.evaluate(measure))
    // What a WebDriver click does to a control out of view: scroll it in with
    // block "end", which puts its bottom on the popup's bottom edge.
    const endScroll = () => page.evaluate(() => {
      const l = [...document.querySelectorAll('.tc-manage-session-foot button')].find((b) => b.textContent.trim() === 'Log out')
      document.querySelector('.tc-anchored-pop.tc-manage-session').scrollTop = 0
      l.scrollIntoView({ block: 'end', inline: 'nearest' })
    })
    await endScroll()
    await page.waitForTimeout(300)
    report('Log out scrolled in as WebDriver does', await page.evaluate(measure))
    await page.evaluate(() => document.querySelector('fourier-dock').place('anchor'))
    await page.waitForTimeout(300)
    for (const end of ['top', 'bottom']) {
      await page.evaluate(([s, end]) => { const p = document.querySelector(s); p.scrollTop = end === 'top' ? 0 : p.scrollHeight }, [pop, end])
      await page.waitForTimeout(200)
      report(`dock at its home, ${end}`, await page.evaluate(measure))
    }
    await page.evaluate(() => document.querySelector('fourier-dock').placeFromMemory())
    await page.evaluate((s) => { document.querySelector(s).scrollTop = 0 }, pop)
    await page.evaluate(() => document.querySelector('fourier-dock').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true })))
    await page.waitForTimeout(300)
    report('corner menu open, top', await page.evaluate(measure))
    await page.evaluate((s) => { const p = document.querySelector(s); p.scrollTop = p.scrollHeight }, pop)
    await page.waitForTimeout(300)
    report('corner menu open, bottom', await page.evaluate(measure))
    await page.keyboard.press('Escape').catch(() => {})
    const was = await page.evaluate(() => document.querySelector('fourier-dock').getAttribute('corner'))
    for (const c of ['bottom-left', 'bottom-right', 'top-left', 'top-right']) {
      if (!(await page.locator(pop).count())) { await manage.click(); await page.waitForTimeout(500) }
      await page.evaluate((c) => document.querySelector('fourier-dock').setAttribute('corner', c), c)
      await page.waitForTimeout(300)
      for (const end of ['bottom', 'top']) {
        await page.evaluate(([s, end]) => { const p = document.querySelector(s); if (p) p.scrollTop = end === 'top' ? 0 : p.scrollHeight }, [pop, end])
        await page.waitForTimeout(200)
        report(`corner ${c}, ${end}`, await page.evaluate(measure))
      }
      await endScroll()
      await page.waitForTimeout(200)
      report(`corner ${c}, Log out scrolled in as WebDriver does`, await page.evaluate(measure))
    }
    await page.evaluate((w) => { const d = document.querySelector('fourier-dock'); if (w) d.setAttribute('corner', w); else d.removeAttribute('corner') }, was)
  }, { launch, context: { viewport }, settleMs: 3000 })
} catch (e) {
  console.log('UNMEASURED', String(e?.message ?? e).split('\n')[0].slice(0, 240))
  process.exit(3)
}
if (unmeasured) process.exit(3)
console.log(anyCovered ? 'RESULT: COVERED' : 'RESULT: clear')
process.exit(anyCovered ? 1 : 0)
