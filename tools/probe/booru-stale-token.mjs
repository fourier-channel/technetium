// Does a booru form token read before a re-exchange still validate after it?
//
// Technetium keeps the booru's form token for the page's life (booruCsrf.ts)
// and re-exchanges the booru cookie on every access-token refresh
// (tokenRefresher.ts persistTokens). This measures, on the made-up probe
// account (tcprobe), whether a token read before a second exchange is still
// accepted by the booru's own sign-out after it:
//
//   1. sign in; read the token (T1) from the booru page the client reads it from
//   2. exchange again with the stored access token, as a refresh does
//   3. read the token again (T2); say only whether T1 and T2 are equal
//   4. send the booru sign-out with T1 and record its status
//   5. sign in again and repeat 1 and 4 with no exchange between: the control
//   6. sign in again, sign out of the booru alone first (a fresh token), so the
//      token T1 is read while the booru is signed out; then 2 to 4, as when
//      an exchange signs a signed-out booru back in after the token was read
//
// Tokens are never printed. Every sign-in ends with tcprobe signed out
// everywhere (tcprobe signOut).
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/booru-stale-token.mjs <base/> firefox|chromium
//
// Exit 0 measured, 2 usage, 1 the run could not finish.

import { createRequire } from 'node:module'
import { signIn, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: booru-stale-token.mjs <origin with trailing slash> firefox|chromium'); process.exit(2)
}
const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}`)
let failed = false

// Runs in the page. Returns statuses and booleans only.
const inPage = async ({ booru, reExchange, fromSignedOut }) => {
  const tokenOf = async () => {
    const r = await fetch(`${booru}/static/site_map`, { credentials: 'include', headers: { Accept: 'text/html' } })
    if (!r.ok) return { status: r.status, token: null }
    const m = /<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i.exec(await r.text())
    return { status: r.status, token: m ? m[1] : null }
  }
  const out = {}
  if (fromSignedOut) {
    const t0 = await tokenOf()
    const b0 = new URLSearchParams({ _method: 'delete', authenticity_token: t0.token ?? '' })
    const r0 = await fetch(`${booru}/session`, { method: 'POST', credentials: 'include', body: b0, redirect: 'manual' })
    out.booruSignOutFirst = r0.type === 'opaqueredirect' ? 'redirect (accepted)' : r0.status
  }
  const t1 = await tokenOf()
  out.read1 = t1.status
  out.token1 = t1.token !== null
  if (reExchange) {
    const s = JSON.parse(localStorage.getItem('matrix-client:session') || 'null')
    if (!s?.accessToken) return { ...out, error: 'no stored access token' }
    const x = await fetch(`${booru}/fourier/exchange`, { method: 'POST', credentials: 'include', headers: { Authorization: `Bearer ${s.accessToken}` } })
    out.exchange = x.status
    const t2 = await tokenOf()
    out.read2 = t2.status
    out.sameToken = t1.token !== null && t1.token === t2.token
  }
  const body = new URLSearchParams({ _method: 'delete', authenticity_token: t1.token ?? '' })
  const r = await fetch(`${booru}/session`, { method: 'POST', credentials: 'include', body, redirect: 'manual' })
  out.signOutWithT1 = r.type === 'opaqueredirect' ? 'redirect (accepted)' : r.status
  return out
}

async function run(label, reExchange, fromSignedOut = false) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  let booru = null
  page.on('response', (r) => {
    try {
      const u = new URL(r.url())
      if (u.pathname === '/fourier/exchange' && u.origin !== new URL(base).origin) booru = u.origin
    } catch { /* not a URL */ }
  })
  try {
    await signIn(page, base, 8000)
    if (!booru) throw new Error('the client made no booru exchange after sign-in')
    console.log(`${label}:`, JSON.stringify(await page.evaluate(inPage, { booru, reExchange, fromSignedOut })))
  } catch (err) {
    failed = true
    console.log(`${label}: could not finish: ${String(err?.message ?? err).split('\n')[0]}`)
  } finally {
    await signOut(page).catch((err) => { failed = true; console.log(`${label}: cleanup failed: ${String(err?.message ?? err).split('\n')[0]}`) })
    await ctx.close()
  }
}

await run('re-exchanged', true)
await run('control', false)
await run('from signed out', true, true)
await browser.close()
process.exit(failed ? 1 : 0)
