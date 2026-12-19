// #2258: drive door-react.html in a real engine and say whether the closed
// door does what canon TC_LANDING.md says. Firefox first (operator uses Tc on
// Firefox), cookieBehavior pinned to its release default (G-54e617).
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/visual/door.mjs http://127.0.0.1:PORT firefox|chromium [shots-dir]
//
// The page must be served by a dev server running THIS tree. The stand-in MAS
// is the same server on http://localhost:PORT -- another origin, same site.
// Exit 0 only when every observation held.
import { createRequire } from 'node:module'
const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', shots] = process.argv.slice(2)
if (!base) { console.error('usage: door.mjs <base-url> [firefox|chromium] [shots-dir]'); process.exit(2) }

let failures = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra)))
  if (!cond) failures++
}
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } }
  : { headless: true }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)

async function open(query, viewport = { width: 1280, height: 800 }, reducedMotion = 'no-preference') {
  const ctx = await browser.newContext({ viewport, reducedMotion })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { console.log('  page error: ' + e.message); failures++ })
  await page.goto(`${base}/tools/visual/door-react.html${query}`)
  await page.waitForFunction(() => document.getElementById('result')?.textContent === 'mounted', null, { timeout: 20000 })
  return { ctx, page }
}
const heading = (page) => page.locator('.tc-door-panel .tc-door-heading').first().textContent()
const firstSaid = (page) => page.locator('.tc-door-fourier .fc-bubble').first().textContent()
const signinHeight = (page) => page.evaluate(() => Math.round(document.querySelector(".tc-door-panel[data-panel='signin']").getBoundingClientRect().height))
const visibleLeaves = (page) => page.evaluate(() => [...document.querySelectorAll('.tc-door-leaf')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.dataset.leaf))
// The first line of each of Fourier's runs the harness drives (src/onboarding/fourierLines.ts).
const SAYS = { 'register/index': "Let's make you an account!", 'register/steps/display_name': 'Last thing to pick for your account!' }
const heights = {}

try {
  // 1. The frame shows the stand-in MAS; its page name is believed.
  {
    const { ctx, page } = await open('?page=register')
    await page.waitForFunction(() => document.querySelector('.tc-door-panel .tc-door-heading')?.textContent === 'Create account', null, { timeout: 10000 })
    check('MAS\'s page name from the MAS origin and the panel\'s frame sets the heading', (await heading(page)) === 'Create account')
    const where = await page.locator('.tc-door-where').textContent()
    check('the panel names where you are typing, as text', /Signing in at localhost:/.test(where), where)
    check('and offers its own window', (await page.locator('.tc-door-link').count()) === 1)
    const allow = await page.locator('.tc-door-frame').getAttribute('allow')
    check('passkeys delegated to the MAS origin only', /^publickey-credentials-get http:\/\/localhost:\d+; publickey-credentials-create http:\/\/localhost:\d+$/.test(allow ?? ''), allow)
    // A message shaped like MAS's but from the page itself: not the panel, not MAS.
    await page.evaluate(() => window.postMessage({ source: '41chan-mas', page: 'error' }, '*'))
    await page.waitForTimeout(400)
    check('a forged page name from another window is ignored', (await heading(page)) === 'Create account')
    check('Fourier speaks the register page\'s line, in her area above the sign-in', (await firstSaid(page)) === SAYS['register/index'], await firstSaid(page))
    await page.evaluate(() => window.postMessage({ source: '41chan-mas', page: 'register', step: 'register/steps/display_name' }, '*'))
    await page.waitForTimeout(300)
    check('a forged step from another window does not move her', (await firstSaid(page)) === SAYS['register/index'])
    check('four leaves on a desktop', JSON.stringify(await visibleLeaves(page)) === JSON.stringify(['left', 'centre-left', 'centre-right', 'right']), await visibleLeaves(page))
    const order = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel).getBoundingClientRect()
      const col = r('.tc-door-panels'), fc = r('.tc-door-fourier'), si = r(".tc-door-panel[data-panel='signin']"), keys = r(".tc-door-panel[data-panel='keys']")
      const seam = r("[data-leaf='centre-left']").right
      return { stacked: fc.bottom <= si.top && si.bottom <= keys.top, centred: Math.abs((col.left + col.right) / 2 - seam) < 2 }
    })
    check('one column on the seam: Fourier, then the sign-in, then the keys', order.stacked && order.centred, order)
    heights.register = await signinHeight(page)
    const title = await page.locator('#keys-arrival-title').getAttribute('aria-label')
    check('the keys panel starts with the whole sentence', title === 'Alright then, keep your secrets.', title)
    const fits = () => page.evaluate(() => { const t = document.querySelector('#keys-arrival-title'); return t.scrollWidth <= t.clientWidth })
    check('and it fits on one line', await fits())
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-closed.png` })
    await page.evaluate(() => window.setCrypto('downloading'))
    await page.waitForTimeout(250)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-keys-flicker.png` })
    await page.waitForTimeout(1300)
    const keys = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('#keys-arrival-title > span')]
      const shown = spans.filter((e) => Number(getComputedStyle(e).opacity) > 0.5).map((e) => e.textContent).join('').replace(/ /g, '')
      const left = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('#keys-arrival-title')).length
      return { shown, label: document.querySelector('#keys-arrival-title').getAttribute('aria-label'), left }
    })
    check('once loading starts, only "Argh the keys" stays, and the flicker has finished', keys.shown === 'Arghthekeys' && keys.label === 'Argh the keys' && keys.left === 0, keys)
    // Nothing loops at idle.
    const infinite = await page.evaluate(() =>
      document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity
        && (a.effect?.target instanceof Element) && a.effect.target.closest('.tc-door')).length)
    check('no infinite animation inside the door at idle', infinite === 0, infinite)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-keys-after.png` })
    await ctx.close()
  }
  // 1b. MAS's finer step picks her line; the sign-in panel keeps its size.
  {
    const { ctx, page } = await open('?page=register&step=register/steps/display_name')
    await page.waitForFunction((t) => document.querySelector('.tc-door-fourier .fc-bubble')?.textContent === t, SAYS['register/steps/display_name'], { timeout: 10000 })
    check('MAS\'s step picks her line for that step', (await firstSaid(page)) === SAYS['register/steps/display_name'])
    heights.step = await signinHeight(page)
    await ctx.close()
  }
  // 2. The frame comes back through the callback: the code reaches the landing.
  {
    const { ctx, page } = await open('?page=consent&return=1')
    await page.waitForFunction(() => window.doorLog?.finished !== null, null, { timeout: 15000 })
    const fin = await page.evaluate(() => window.doorLog.finished)
    check('the framed callback hands code and state to the landing', fin?.kind === 'code' && fin.code === 'C0DE' && fin.state === 'ST4TE', fin)
    check('the panel says it is signing in', (await heading(page)) === 'Signed in')
    heights.signedIn = await signinHeight(page)
    // The client comes up: the leaves slide apart, then the door is gone.
    await page.evaluate(() => window.setStatus('ready'))
    await page.waitForTimeout(120)
    const opening = await page.locator('.tc-door').getAttribute('data-opening')
    check('on sign-in the door opens', opening === 'true', opening)
    const anims = await page.evaluate(() => document.getAnimations().map((a) => a.animationName).filter(Boolean).sort())
    check('the centre leaves slam and the side leaves clang, then open', JSON.stringify(anims) === JSON.stringify(
      ['tc-door-clang', 'tc-door-clang', 'tc-door-open-left', 'tc-door-open-right', 'tc-door-slam-left', 'tc-door-slam-right']), anims)
    const timing = await page.evaluate(() => Object.fromEntries(document.getAnimations().filter((a) => a.animationName)
      .map((a) => { const t = a.effect.getTiming(); return [a.animationName, `${t.delay}+${t.duration}`] })))
    check('in two beats: slam 0+700, clang at the strike 504+140, sides open 640+480 (ui/door.ts)',
      timing['tc-door-slam-left'] === '0+700' && timing['tc-door-clang'] === '504+140' && timing['tc-door-open-left'] === '640+480', timing)
    // About 260, 520 and 800 ms into the opening, best effort: a screenshot
    // takes time of its own, so these frames are for looking, not measuring.
    for (const [wait, name] of [[140, 'a'], [260, 'b'], [280, 'c']]) {
      await page.waitForTimeout(wait)
      if (shots) await page.screenshot({ path: `${shots}/door-${engine}-opening-${name}.png` }).catch(() => {})
    }
    await page.waitForTimeout(1300)
    check('and unmounts on its timer', (await page.locator('.tc-door').count()) === 0)
    // Signed in, Settings' "Show me the door" shows it over the app, with no
    // sign-in behind it and no purge on it, and its own button opens it.
    // Signed in, the module is installed, as in the app.
    await page.evaluate(() => window.setCrypto('ready'))
    await page.evaluate(() => window.showDoorPreview())
    await page.waitForSelector('.tc-door', { timeout: 5000 })
    check('signed in, Show me the door shows the door', (await page.locator('.tc-door').getAttribute('data-opening')) === 'false')
    check('the preview frames nothing and offers no purge',
      (await page.locator('.tc-door-frame').count()) === 0 && (await page.locator('.tc-door fourier-dock').count()) === 0)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-preview.png` })
    check('the preview shows the keys as before sign-in', (await page.locator('#keys-arrival-title').getAttribute('aria-label')) === 'Alright then, keep your secrets.')
    await page.getByRole('button', { name: 'Open the door' }).click()
    await page.waitForTimeout(250)
    check('its button plays the keys first', (await page.locator('#keys-arrival-title').getAttribute('aria-label')) === 'Argh the keys'
      && (await page.locator('.tc-door').getAttribute('data-opening')) === 'false')
    await page.waitForTimeout(1300)
    check('then it opens', (await page.locator('.tc-door').getAttribute('data-opening')) === 'true')
    await page.waitForTimeout(1400)
    check('and the preview unmounts on its timer', (await page.locator('.tc-door').count()) === 0)
    await ctx.close()
  }
  // 3. A frame that never shows MAS is said, loudly.
  {
    const { ctx, page } = await open('?silent=1')
    await page.waitForSelector('.tc-door-problem', { timeout: 12000 })
    const text = await page.locator('.tc-door-problem').textContent()
    check('no page name in time: the panel says it could not be shown here', /could not be shown here/.test(text), text)
    heights.stuck = await signinHeight(page)
    check('the sign-in panel is one size on every page and state', new Set(Object.values(heights)).size === 1 && Object.keys(heights).length === 4, heights)
    await page.locator('.tc-door-primary').click()
    check('and its own window is the primary way on', (await page.evaluate(() => window.doorLog.login)) === 1)
    await ctx.close()
  }
  // 4. A phone is one slot: panels stack and stay reachable.
  {
    const { ctx, page } = await open('?page=login', { width: 390, height: 780 })
    await page.waitForFunction(() => document.querySelector('.tc-door-panel .tc-door-heading')?.textContent === 'Log in', null, { timeout: 10000 })
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.tc-door-panel')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width, y: r.y } }))
    check('on a phone the panels stack in one column', boxes.length === 2 && boxes[1].y > boxes[0].y && Math.abs(boxes[0].x - boxes[1].x) < 2, boxes)
    check('within the screen\'s width', boxes.every((b) => b.x >= 0 && b.x + b.w <= 390), boxes)
    check('the keys title fits on one line on a phone', await page.evaluate(() => { const t = document.querySelector('#keys-arrival-title'); return t.scrollWidth <= t.clientWidth }))
    check('one slot: no side columns, so two leaves', JSON.stringify(await visibleLeaves(page)) === JSON.stringify(['centre-left', 'centre-right']), await visibleLeaves(page))
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-phone.png`, fullPage: false })
    await ctx.close()
  }
  // 5. Reduced motion: the finished state, at once.
  {
    const { ctx, page } = await open('?page=consent&return=1', undefined, 'reduce')
    await page.waitForFunction(() => window.doorLog?.finished !== null, null, { timeout: 15000 })
    await page.evaluate(() => window.setStatus('ready'))
    await page.waitForTimeout(60)
    const st = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll('.tc-door-leaf')].every((e) => getComputedStyle(e).visibility === 'hidden'),
      anims: document.getAnimations().filter((a) => a.effect?.target?.closest?.('.tc-door')).length,
    }))
    check('reduced motion: the leaves are open at once, nothing moves', st.hidden && st.anims === 0, st)
    await ctx.close()
  }
} finally {
  await browser.close()
}
process.exit(failures ? 1 : 0)
