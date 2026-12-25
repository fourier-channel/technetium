// Measures what the booru answers to Technetium's sign-out, and what the
// screen says about it, for an ordinary Log out and for one with the sign-in
// server's GraphQL refused. Made-up probe account only (tcprobe); every
// sign-in ends with tcprobe signed out everywhere (tcprobe signOut).
//
// Records, per case, every booru request the page makes from sign-in to the
// end of the Log out: method, path, status, and for an answer of 400 or more
// the first 80 characters of its body (addresses masked), so a 403 from the
// booru's edge ("error code: ...") is told apart from one Rails gave.
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/booru-signout-measure.mjs <base/> firefox|chromium [wait-s]
//
// wait-s: seconds to stay signed in before logging out (default 0), so a run
// can cross the five-minute access-token life and its booru re-exchange.
// Exit 0 measured, 2 usage, 1 the run could not finish.

import { createRequire } from 'node:module'
import { signIn, signOut, appLogOut, rememberDevice } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', waitArg = '0', settleArg = '8000', casesArg = 'plain,refused'] = process.argv.slice(2)
const settleMs = Number(settleArg)
const cases = casesArg.split(',')
const waitS = Number(waitArg)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !Number.isFinite(waitS) || !Number.isFinite(settleMs)) {
  console.error('usage: booru-signout-measure.mjs <origin with trailing slash> firefox|chromium [wait-s] [sign-in-settle-ms] [plain,refused]'); process.exit(2)
}
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()} wait=${waitS}s`)
const mask = (s) => String(s).replace(/https?:\/\/[^ )"]+/g, '<url>').replace(/\s+/g, ' ')
const BOORU_PATHS = /^\/(session|fourier\/logout|fourier\/exchange|static\/site_map)\b/
let failed = false

async function measure(label, refuse) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  const seen = []
  page.on('response', async (r) => {
    let u
    try { u = new URL(r.url()) } catch { return }
    if (u.origin === new URL(base).origin || !BOORU_PATHS.test(u.pathname)) return
    const row = { t: Math.round(performance.now() / 1000), method: r.request().method(), path: u.pathname, status: r.status() }
    if (r.status() >= 400) {
      const h = r.headers()
      // Which layer answered: Cloudflare, the gate in front of the booru, or the booru itself.
      row.from = { server: h['server'] ?? null, cfRay: 'cf-ray' in h, type: h['content-type'] ?? null }
      row.sentCookie = 'cookie' in (await r.request().allHeaders().catch(() => ({})))
      row.body = await r.text().then((b) => mask(b).slice(0, 200)).catch(() => '(unreadable)')
    }
    seen.push(row)
  })
  try {
    await signIn(page, base, settleMs)
    if (waitS > 0) await page.waitForTimeout(waitS * 1000)
    await rememberDevice(page)
    const isGraphql = (u) => { try { return new URL(u).pathname.endsWith('/graphql') } catch { return false } }
    if (refuse) await page.route(isGraphql, (r) => r.abort('failed'))
    const mark = seen.length
    await appLogOut(page)
    const said = await page.waitForFunction(() => {
      const s = document.querySelector('.tc-signout-status')
      return s && s.getAttribute('data-tone') !== 'active' ? true : null
    }, null, { timeout: 30000 }).then(() => page.evaluate(() => {
      const s = document.querySelector('.tc-signout-status')
      return { tone: s?.getAttribute('data-tone') ?? null, items: [...(s?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '') }
    }), () => ({ tone: 'never settled', items: [] }))
    if (refuse) await page.unroute(isGraphql)
    console.log(`${label}: booru before Log out`, JSON.stringify(seen.slice(0, mark)))
    console.log(`${label}: booru during Log out`, JSON.stringify(seen.slice(mark)))
    console.log(`${label}: screen`, JSON.stringify({ tone: said.tone, items: said.items.map((t) => mask(t).slice(0, 120)) }))
  } catch (e) {
    failed = true
    console.log(`${label}: could not finish: ${mask(String(e?.message ?? e).split('\n')[0]).slice(0, 200)}`)
  } finally {
    try { await signOut(page) } catch (e) { failed = true; console.log(`${label}: cleanup: ${mask(String(e?.message ?? e).split('\n')[0]).slice(0, 200)}`) }
    await ctx.close().catch(() => {})
  }
}

for (const c of cases) await measure(c, c === 'refused')
await browser.close().catch(() => {})
process.exit(failed ? 1 : 0)
