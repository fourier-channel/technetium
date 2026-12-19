// The closed door's framed sign-in, live: tcprobe signs in through the panel
// on a Technetium origin and is signed out again whatever happens (canon
// docs/design/TC_LANDING.md sec 6; board #2258, #2305).
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/probe/door-live.mjs https://build.tc.41chan.net/ firefox|chromium
//
// PASS needs: the sign-in completes, the top page never leaves the origin,
// and the door unmounts. Firefox runs with cookieBehavior 5, its release
// default. It also needs the sign-in server's page names (MAS 1.31 onward,
// #2434): at least "login", every one from the issuer's origin and in the
// panel's closed set, and the panel's "could not be shown here" alert never
// rendered, after a 9 s dwell on the login page that passes its 8 s deadline.
// And Fourier speaks once: the login page sends its step, Tc's area holds her
// bubbles and MAS's own stand down in the frame (synapse-deploy a6bbe17).
// And every Log out brings the door back (#2594): after the first, tcprobe
// signs in again at that door with no reload, logs out again, and the door
// must stand closed with its sign-in panel up both times.
import { createRequire } from 'node:module'
import { signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: door-live.mjs <origin with trailing slash> firefox|chromium'); process.exit(2)
}
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${engine === 'firefox' ? ' cookieBehavior=5' : ''}`)
const page = await (await browser.newContext()).newPage()
const fails = []
let seen = null
try {
  seen = await signInFramed(page, base, 3000, 9000)
  console.log('signed in through the panel: yes')
  if (seen.topLeft.length) fails.push('the top page left the origin for ' + [...new Set(seen.topLeft)].join(', '))
  else console.log('top page stayed on the origin: yes')
  if (!seen.doorGone) fails.push('the door is still mounted after sign-in')
  else console.log('door unmounted after sign-in: yes')
  const names = new Set(['login', 'register', 'consent', 'error', 'other'])
  const issuer = seen.issuer ? new URL(seen.issuer).origin : '(no authorize request seen)'
  console.log('page names:', JSON.stringify(seen.masPages.map((m) => m.page)))
  if (!seen.masPages.some((m) => m.page === 'login')) fails.push('no "login" page name arrived')
  const stray = seen.masPages.filter((m) => m.origin !== issuer || !names.has(m.page))
  if (stray.length) fails.push('page names outside the issuer or the closed set: ' + JSON.stringify(stray))
  const login = seen.masPages.find((m) => m.page === 'login')
  console.log('steps:', JSON.stringify(seen.masPages.map((m) => m.step)))
  if (!login || login.step !== 'login') fails.push('the login page did not send its step "login"')
  if (seen.masPages.some((m) => m.step === '(not a step)')) fails.push('a step outside its shape arrived')
  console.log('speakers on the login page:', JSON.stringify(seen.speakers))
  // masPresent: MAS's bubbles are on the page and hidden, so a zero shown is
  // a measurement and not a selector that found nothing.
  if (!(seen.speakers.tc > 0 && seen.speakers.masPresent > 0 && seen.speakers.masShown === 0)) fails.push('Fourier does not speak exactly once (Tc area ' + seen.speakers.tc + ', MAS frame ' + seen.speakers.masShown + ')')
  if (seen.problemSeen) fails.push('the panel showed "could not be shown here"')
  else console.log('could-not-show alert after a 9 s dwell: never rendered')
} catch (e) {
  fails.push('sign-in: ' + String(e?.message ?? e).split('\n')[0].slice(0, 200))
}
// The door is back, closed, its sign-in panel up: not the bare backdrop.
async function doorBack(n) {
  const there = await page.locator('.tc-door').waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false)
  if (!there) { fails.push(`after the ${n} Log out the door did not come back (the bare backdrop)`); return false }
  await page.waitForFunction(() => document.querySelector('.tc-door')?.dataset.closing === 'false', null, { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(400)
  const st = await page.evaluate(() => ({
    closing: document.querySelector('.tc-door')?.dataset.closing ?? null,
    panels: Number(getComputedStyle(document.querySelector('.tc-door-panels')).opacity),
    frame: !!document.querySelector('iframe.tc-door-frame'),
  }))
  console.log(`after the ${n} Log out:`, JSON.stringify(st))
  if (!(st.closing === 'false' && st.panels > 0.99 && st.frame)) { fails.push(`after the ${n} Log out the door is not standing closed with its sign-in up`); return false }
  return true
}
try { console.log('signed out', JSON.stringify(await signOut(page))) } catch (e) { fails.push(String(e?.message ?? e).split('\n')[0]) }
if (await doorBack('first')) {
  try {
    // The door's frame asked MAS while tcprobe's MAS browser session was
    // still live, and signOut then ended that session from another tab: the
    // frame shows a page that is no longer true. Reload the frame alone; the
    // page, and the door state #2594 is about, stay as they are.
    await page.evaluate(() => { const f = document.querySelector('iframe.tc-door-frame'); f.src = f.src })
    const again = await signInFramed(page, base, 3000, 0, { fresh: false })
    console.log('signed in again at the same door, no reload: yes')
    if (!again.doorGone) fails.push('the door is still mounted after the second sign-in')
  } catch (e) {
    fails.push('second sign-in: ' + String(e?.message ?? e).split('\n')[0].slice(0, 200))
  }
  try { console.log('signed out', JSON.stringify(await signOut(page))) } catch (e) { fails.push(String(e?.message ?? e).split('\n')[0]) }
  await doorBack('second')
}
await browser.close().catch(() => {})
if (fails.length) { for (const f of fails) console.log('FAIL', f); process.exit(1) }
console.log('PASS')
