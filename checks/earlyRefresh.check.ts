// Checks for the early token refresh (Developer ruling 2026-11-29, media-gate
// amber part a): Technetium renews its access token -- and so the booru session
// minted from it -- before the token dies, through the SDK's one refresh.
//
// WHAT THIS CANNOT SEE: MAS and the media gate. It proves the timing over its
// input space, that the SDK still has the shape and the 60 s logout test the
// timing is built against, and the watcher's behaviour against a fake SDK
// refresher that shares one refresh in flight the way the real one does.
import { readFileSync } from 'node:fs'
import {
  EARLY_REFRESH_LEAD_MS,
  EARLY_REFRESH_RETRY_MS,
  MAX_TIMER_MS,
  SDK_REFUSED_LOGOUT_WINDOW_MS,
  refreshDelay,
  retryDelay,
  signInExpiry,
} from '../src/client/earlyRefresh.ts'
import { watchTokenLife } from '../src/client/earlyRefreshWatch.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const sdkFile = (p: string) => readFileSync(new URL('../node_modules/matrix-js-sdk/src/' + p, import.meta.url), 'utf8')
const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')

console.log('== the timing')
const T = 1_800_000_000_000
check('an unknown expiry schedules nothing',
  refreshDelay(undefined, T) === null && refreshDelay(null, T) === null && refreshDelay(NaN, T) === null && refreshDelay(T + 1, NaN) === null)
check('a dead token is refreshed at once', refreshDelay(T - 1, T) === 0 && refreshDelay(T, T) === 0)
check('a five-minute token is refreshed 45 s before it dies', refreshDelay(T + 300_000, T) === 255_000, refreshDelay(T + 300_000, T))
check('a 60 s token at half its life', refreshDelay(T + 60_000, T) === 30_000)
check('a far expiry is held to the timer ceiling', refreshDelay(T + 10 * MAX_TIMER_MS, T) === MAX_TIMER_MS)
{
  // Over a sweep of lives: never more than the lead left when it fires (so a
  // request refused afterwards never meets the SDK's logout test), and never
  // sooner than half a life (so no refresh loop on a short-lived token).
  let bad: unknown = null
  for (let life = 1; life <= 3_600_000; life = Math.ceil(life * 1.07) + 1) {
    const d = refreshDelay(T + life, T)!
    const left = life - d
    if (!(left <= EARLY_REFRESH_LEAD_MS && d >= life / 2 && d >= 0)) { bad = { life, d, left }; break }
  }
  check('every life: fires with at most the lead left and no sooner than half-life', bad === null, bad)
}
check('the lead sits below the SDK logout window by at least 10 s',
  EARLY_REFRESH_LEAD_MS + 10_000 <= SDK_REFUSED_LOGOUT_WINDOW_MS)
check('a passing failure is retried only while the token outlives the retry',
  retryDelay(T + EARLY_REFRESH_RETRY_MS + 1, T) === EARLY_REFRESH_RETRY_MS &&
  retryDelay(T + EARLY_REFRESH_RETRY_MS, T) === null && retryDelay(T - 1, T) === null && retryDelay(undefined, T) === null)

console.log('== the life of the token handed over at sign-in')
check('expires_in, where present, is counted from when we asked', signInExpiry({ expires_in: 300 }, T) === T + 300_000)
check('expires_at alone is epoch SECONDS', signInExpiry({ expires_at: 1_800_000_300 }, T) === T + 300_000)
check('expires_in wins over expires_at', signInExpiry({ expires_in: 300, expires_at: 1 }, T) === T + 300_000)
check('no stated life is unknown, not a guess',
  signInExpiry({}, T) === undefined && signInExpiry({ expires_in: '300', expires_at: null }, T) === undefined &&
  signInExpiry({ expires_in: 0, expires_at: NaN }, T) === undefined)
{
  const authorize = sdkFile('oidc/authorize.ts')
  const norm = authorize.slice(authorize.indexOf('const normalizeBearerTokenResponseTokenType'), authorize.indexOf('});', authorize.indexOf('const normalizeBearerTokenResponseTokenType')))
  check('the SDK passes expires_at, not expires_in, out of a sign-in (why signInExpiry reads both)',
    /expires_at:\s*response\.expires_at/.test(norm) && !/expires_in/.test(norm), norm)
  const ctx = src('client/ClientContext.tsx')
  const login = ctx.slice(ctx.indexOf('completeAuthorizationCodeGrant'), ctx.indexOf('async function resumeSession'))
  check('sign-in takes its expiry from signInExpiry and hands it to both the stored session and the client',
    /signInExpiry\(result\.tokenResponse, issuedAt\)/.test(login) && (login.match(/accessTokenExpiresAt,/g) ?? []).length === 2 && !/expires_in/.test(login))
}

console.log('== the SDK the timing is built against (matrix-js-sdk 41.6.0)')
{
  const refresh = sdkFile('http-api/refresh.ts')
  const fetch = sdkFile('http-api/fetch.ts')
  const win = /const REFRESH_ON_ERROR_IF_TOKEN_EXPIRES_WITHIN_MS = ([\d_ *]+);/.exec(refresh)
  // eslint-disable-next-line no-new-func
  const winMs = win ? Number(Function(`return ${win[1].replace(/_/g, '')}`)()) : NaN
  check('the SDK logout window is still the mirrored 60 s', winMs === SDK_REFUSED_LOGOUT_WINDOW_MS, win?.[1])
  check('the logout test applies only to a snapshot carrying an expiry',
    /if \(snapshot\?\.expiry\) \{[\s\S]{0,400}?expiresIn >= REFRESH_ON_ERROR_IF_TOKEN_EXPIRES_WITHIN_MS[\s\S]{0,80}?TokenRefreshOutcome\.Logout/.test(refresh))
  check('every caller with the current token shares one refresh in flight',
    /snapshot\?\.accessToken === this\.opts\.accessToken[\s\S]{0,300}?this\.tokenRefreshPromise \?\?= this\.doTokenRefresh\(attempt\)/.test(refresh))
  check('handleUnknownToken is still public with (snapshot, attempt)',
    /public async handleUnknownToken\(snapshot: Snapshot, attempt: number\): Promise<TokenRefreshOutcome>/.test(refresh))
  check('backoff sleeps only past attempt 1', /if \(attempt && attempt > 1\)/.test(refresh))
  check('the http api holds it as tokenRefresher', /this\.tokenRefresher = new TokenRefresher\(opts\)/.test(fetch))
  check('the outcomes are the strings the watcher compares',
    /Success = "success",\s*Failure = "failure",\s*Logout = "logout"/.test(refresh))
}

console.log('== the watcher, against a fake SDK refresher')
type Snap = { accessToken: string; refreshToken?: string; expiry?: Date }
function fakeWorld(opts: { outcome?: string; refreshMs?: number; noRefresher?: boolean } = {}) {
  const state = { access: 'a0', refresh: 'r0', fnCalls: 0, snaps: [] as Snap[] }
  const listeners = new Set<(e: Date | undefined) => void>()
  let nextExpiry: Date | undefined
  const fn = Object.assign(async (rt: string) => {
    state.fnCalls++
    await new Promise((r) => setTimeout(r, opts.refreshMs ?? 5))
    const n = state.fnCalls
    for (const l of listeners) l(nextExpiry)
    return { accessToken: 'a' + n, refreshToken: rt.replace(/\d+$/, String(n)), expiry: nextExpiry }
  }, {
    onRefreshed(l: (e: Date | undefined) => void) { listeners.add(l); return () => { listeners.delete(l) } },
  })
  let inflight: Promise<string> | undefined
  const sdk = {
    async handleUnknownToken(snap: Snap, _attempt: number) {
      state.snaps.push(snap)
      if (opts.outcome) return opts.outcome
      if (snap.accessToken !== state.access) return 'success'
      inflight ??= fn(state.refresh).then((t) => { state.access = t.accessToken; state.refresh = t.refreshToken; return 'success' })
      try { return await inflight } finally { inflight = undefined }
    },
  }
  const client = {
    http: opts.noRefresher ? {} : { tokenRefresher: sdk },
    getAccessToken: () => state.access,
    getRefreshToken: () => state.refresh,
  }
  return { state, fn, sdk, client, setNextExpiry: (d: Date | undefined) => { nextExpiry = d }, listeners }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Resolves when `ok()` holds or the deadline passes; the check that follows reads the outcome. */
async function until(ok: () => boolean, deadlineMs: number): Promise<void> {
  const end = Date.now() + deadlineMs
  while (!ok() && Date.now() < end) await wait(5)
}
// The watcher reports through console.warn; keep the check output readable
// and count what it said.
const warned: string[] = []
const realWarn = console.warn
console.warn = (...a: unknown[]) => { warned.push(a.join(' ')) }

async function main() {
  {
    const w = fakeWorld()
    const stop = watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    await wait(30)
    check('a dead token at start: one refresh, through the SDK, with no expiry in the snapshot',
      w.state.fnCalls === 1 && w.state.snaps.length === 1 && w.state.snaps[0].expiry === undefined && w.state.snaps[0].accessToken === 'a0',
      w.state)
    check('the SDK took the new tokens', w.state.access === 'a1' && w.state.refresh === 'r1')
    stop()
  }
  {
    // The SDK is already refreshing (a refused request) when the timer fires:
    // the refresh token is spent once, not twice.
    const w = fakeWorld({ refreshMs: 40 })
    const sdkOwn = w.sdk.handleUnknownToken({ accessToken: 'a0', refreshToken: 'r0' }, 1)
    const stop = watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    await sdkOwn
    await wait(20)
    check('a timer firing during the SDK\'s own refresh joins it: one use of the refresh token', w.state.fnCalls === 1, w.state.fnCalls)
    stop()
  }
  {
    // Every refresh re-arms from its new expiry, whoever asked for it.
    const w = fakeWorld()
    // Waits are on the observed refresh count, not fixed sleeps: a gate run
    // at nice 19 on a busy box once took past 15 ms to make the first refresh,
    // which then read the cleared expiry and armed nothing.
    w.setNextExpiry(new Date(Date.now() + 400))
    const stop = watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    // The fake reads the expiry after its own sleep: wait for the new token,
    // which lands only once the refresh hook has been told the expiry.
    await until(() => w.state.access === 'a1', 2000)
    w.setNextExpiry(undefined)
    await until(() => w.state.fnCalls >= 2, 2000)
    check('a new expiry re-arms the timer (second refresh at half its short life)', w.state.fnCalls === 2, w.state.fnCalls)
    await wait(300)
    check('an unknown expiry arms nothing further', w.state.fnCalls === 2, w.state.fnCalls)
    stop()
  }
  {
    const w = fakeWorld()
    let current = false
    watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => current)
    await wait(20)
    check('a client that is no longer this tab\'s never refreshes', w.state.fnCalls === 0 && w.state.snaps.length === 0)
    check('and its watch lets go of the refresh hook', w.listeners.size === 0, w.listeners.size)
    current = true
  }
  {
    const w = fakeWorld()
    const stop = watchTokenLife(w.client as never, w.fn, Date.now() + 10 * 60_000, () => true)
    stop()
    check('stop releases the hook', w.listeners.size === 0)
    for (const l of w.listeners) l(new Date(Date.now() - 1))
    await wait(15)
    check('a stopped watch refreshes nothing', w.state.snaps.length === 0)
  }
  {
    warned.length = 0
    const w = fakeWorld({ outcome: 'logout' })
    watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    await wait(15)
    check('a refused refresh token is reported with its remedy and the watch stops',
      w.listeners.size === 0 && warned.some((m) => m.includes('early token refresh') && m.includes('Sign in again')), warned)
  }
  {
    warned.length = 0
    const w = fakeWorld({ outcome: 'failure' })
    const stop = watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    await wait(15)
    check('a passing failure is reported, and with the token dead no retry is armed',
      w.state.snaps.length === 1 && warned.some((m) => m.includes('could not reach MAS')), warned)
    stop()
  }
  {
    warned.length = 0
    const w = fakeWorld({ noRefresher: true })
    watchTokenLife(w.client as never, w.fn, Date.now() - 1, () => true)
    await wait(15)
    check('an SDK without the refresher is reported loudly, naming the files to re-read, and the watch stops',
      w.listeners.size === 0 && warned.some((m) => m.includes('http.tokenRefresher') && m.includes('earlyRefreshWatch.ts')), warned)
  }
  console.warn = realWarn

  console.log('== wiring')
  const ctx = src('client/ClientContext.tsx')
  const refresher = src('client/tokenRefresher.ts')
  check('the client arms the watch before its first request, ending when it is no longer this tab\'s',
    /watchTokenLife\(c, params\.tokenRefreshFunction, params\.accessTokenExpiresAt, \(\) => clientRef\.current === c && stillOurs\(\)\)[\s\S]*?const who = await c\.whoami\(\)/.test(ctx))
  check('both start paths hand it the token\'s expiry',
    (ctx.match(/accessTokenExpiresAt: s\.accessTokenExpiresAt,\n\s*tokenRefreshFunction: createTokenRefreshFunction/g) ?? []).length === 1 &&
    (ctx.match(/\n\s*accessTokenExpiresAt,\n\s*tokenRefreshFunction: createTokenRefreshFunction/g) ?? []).length === 1)
  check('every refresh tells the watch its new expiry',
    /const tokens = await refresher\.doRefreshAccessToken\(refreshToken\)\n\s*for \(const l of listeners\) l\(tokens\.expiry\)/.test(refresher))
  check('every refresh re-exchanges the booru session with the new token',
    /void ensureBooruSession\(tokens\.accessToken\)/.test(refresher))
  check('the watcher refreshes only through the SDK refresher, never the refresh function itself',
    !/refresh\(\s*client\.getRefreshToken|doRefreshAccessToken/.test(src('client/earlyRefreshWatch.ts')))

  if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
}
void main()
