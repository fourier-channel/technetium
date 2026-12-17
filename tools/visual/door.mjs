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
    // Nothing loops at idle.
    const infinite = await page.evaluate(() =>
      document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity
        && (a.effect?.target instanceof Element) && a.effect.target.closest('.tc-door')).length)
    check('no infinite animation inside the door at idle', infinite === 0, infinite)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-closed.png` })
    await ctx.close()
  }
  // 2. The frame comes back through the callback: the code reaches the landing.
  {
    const { ctx, page } = await open('?page=consent&return=1')
    await page.waitForFunction(() => window.doorLog?.finished !== null, null, { timeout: 15000 })
    const fin = await page.evaluate(() => window.doorLog.finished)
    check('the framed callback hands code and state to the landing', fin?.kind === 'code' && fin.code === 'C0DE' && fin.state === 'ST4TE', fin)
    check('the panel says it is signing in', (await heading(page)) === 'Signed in')
    // The client comes up: the leaves slide apart, then the door is gone.
    await page.evaluate(() => window.setStatus('ready'))
    await page.waitForTimeout(250)
    const opening = await page.locator('.tc-door').getAttribute('data-opening')
    check('on sign-in the door opens', opening === 'true', opening)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-opening.png` })
    await page.waitForTimeout(900)
    check('and unmounts on its timer', (await page.locator('.tc-door').count()) === 0)
    // Signed in, Settings' "Show me the door" shows it over the app, with no
    // sign-in behind it and no purge on it, and its own button opens it.
    await page.evaluate(() => window.showDoorPreview())
    await page.waitForSelector('.tc-door', { timeout: 5000 })
    check('signed in, Show me the door shows the door', (await page.locator('.tc-door').getAttribute('data-opening')) === 'false')
    check('the preview frames nothing and offers no purge',
      (await page.locator('.tc-door-frame').count()) === 0 && (await page.locator('.tc-door fourier-dock').count()) === 0)
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-preview.png` })
    await page.getByRole('button', { name: 'Open the door' }).click()
    await page.waitForTimeout(250)
    check('its button opens it', (await page.locator('.tc-door').getAttribute('data-opening')) === 'true')
    await page.waitForTimeout(900)
    check('and the preview unmounts on its timer', (await page.locator('.tc-door').count()) === 0)
    await ctx.close()
  }
  // 3. A frame that never shows MAS is said, loudly.
  {
    const { ctx, page } = await open('?silent=1')
    await page.waitForSelector('.tc-door-problem', { timeout: 12000 })
    const text = await page.locator('.tc-door-problem').textContent()
    check('no page name in time: the panel says it could not be shown here', /could not be shown here/.test(text), text)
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
    if (shots) await page.screenshot({ path: `${shots}/door-${engine}-phone.png`, fullPage: false })
    await ctx.close()
  }
  // 5. Reduced motion: no slide.
  {
    const { ctx, page } = await open('?page=login', undefined, 'reduce')
    const t = await page.evaluate(() => getComputedStyle(document.querySelector('.tc-door-leaf')).transitionDuration)
    check('reduced motion: the leaves do not slide', /^0s(, 0s)*$/.test(t), t)
    await ctx.close()
  }
} finally {
  await browser.close()
}
process.exit(failures ? 1 : 0)
