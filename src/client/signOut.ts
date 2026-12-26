import { gql, END_BROWSER, type TokenSource } from './masSessions'

// ---------------------------------------------------------------------------
// Signing out on the servers' side: what a logout does beyond this browser.
//
// PIP2 says logging out "automatically clears that data, wherever possible".
// Until 2026-10-05 a Technetium logout cleared its own session record and sync
// cache and nothing else: the booru stayed signed in, the picture gate kept its
// session, the sign-in's leftovers sat in session storage, and the tokens stayed
// live on the sign-in server until someone ended them by hand (PIP2 claims
// sweep, 2026-10-04). This module is the rest of it, as four steps:
//
//   browser -- this browser's session at the sign-in server (MAS), the one the
//              login came through. Until 2026-12-24 nothing ended it: the
//              tokens died, but the browser stayed signed in there, so the
//              next person at the same browser met the consent page and was
//              in as the last person with one click. Ended through MAS's own
//              GraphQL mutation (endBrowserSession), FIRST, while the access
//              token still works: GraphQL takes a live bearer token with the
//              graphql scope, and the revocation below kills it. The session
//              is the one MAS names for THIS sign-in (viewerSession ->
//              Oauth2Session.browserSession), never one picked from a list by
//              user agent or recency, so other browsers and devices stay
//              signed in. A sign-in with no browser session, or one already
//              ended, has nothing to end: said as that, neither a failure nor
//              "ended". Field names introspected on the running MAS 1.31.
//   booru   -- the booru account's own sign-out, the call its Purge makes
//              (chanbooru modulation_site_reset.js: DELETE /session). Sent as
//              a POST carrying `_method=delete`, which Rails reads as DELETE:
//              a real DELETE from this origin is CORS-non-simple, its
//              preflight carries no cookies, and the booru's edge refuses it
//              before Rails is asked (booruCsrf.ts, measured 2026-09-19). The
//              form token rides in the body for the same reason.
//   gate    -- the picture gate's session, POST /fourier/logout, the booru
//              purge's second call. The gate destroys it and expires its cookie.
//              Asked FIRST, with the body field booru=end: a gate that knows the
//              field ends the booru session as well, from inside, and says so
//              in `booru.ok`; then the two booru calls above are not made. A
//              gate that does not know it (no `booru` in the answer), or whose
//              booru half failed (`booru.ok` false), leaves them to us, done as
//              before. A 400 means the gate refused the field and ended
//              NEITHER session: the plain request is sent, then our own two.
//              The field rides as a form body, the one header a form needs and
//              no other, so the request stays CORS-simple: a preflight is
//              answered by nobody on that path.
//   tokens  -- RFC 7009 revocation at the sign-in server, refresh token first
//              (ending it ends the whole session there, and with it this
//              device), then the access token.
//
// WHAT A GREEN HERE PROVES, and what it does not. A revocation endpoint answers
// 200 for a token it does not know (RFC 7009 2.2; MAS does, measured with a
// made-up token 2026-10-05), so 200 proves the request reached the server and
// was accepted -- not that a live session ended. Nothing a public client holds
// can ask afterwards: the revoked token is the only credential it had. The
// booru and gate answers are their own words about their own sessions.
//
// Every step runs whatever the others did (the browser step only delays the
// revocation, never stops it, and for SIGN_OUT_STEP_LIMIT_MS at most), no
// step waits longer than that limit, and every failure comes back as a
// sentence that says what did not happen and how to finish it by hand (G-tc05;
// memory errors-must-carry-their-own-remedy). The local sign-out never waits
// on any of it: ClientContext has already forgotten the session before this
// starts.
//
// Pure apart from the fetch and the token source handed in, so the checks
// drive it.
// ---------------------------------------------------------------------------

// The SDK and oidcAuthorize.ts keep the sign-in's in-flight state (the PKCE
// verifier, the nonce, the state the server echoes) under this prefix in
// session storage. Spent once the login completes, and left behind by it.
export const OIDC_STATE_PREFIX = 'mx_oidc_'

export interface KeyedStore {
  readonly length: number
  key(i: number): string | null
  removeItem(k: string): void
}

// Every mx_oidc_* entry, removed. Keys are collected FIRST: removing while
// walking by index skips the entry that slides into the removed one's place.
export function clearOidcState(store: KeyedStore): { removed: string[]; failed: boolean } {
  const keys: string[] = []
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k !== null && k.startsWith(OIDC_STATE_PREFIX)) keys.push(k)
    }
  } catch {
    return { removed: [], failed: true }
  }
  const removed: string[] = []
  let failed = false
  for (const k of keys) {
    try {
      store.removeItem(k)
      removed.push(k)
    } catch {
      failed = true
    }
  }
  return { removed, failed }
}

export interface SignOutCredentials {
  accessToken: string | null
  refreshToken: string | null
  // The sign-in server, and this client's id there: revocation names both.
  issuer: string | null
  clientId: string | null
}

export type SignOutStep = 'browser' | 'booru' | 'gate' | 'tokens'

export interface SignOutStepResult {
  step: SignOutStep
  ok: boolean
  // What happened, in a few words: an HTTP status, "no answer", or why the
  // step could not be attempted at all.
  detail: string
  // The browser step only: whether a session was ended, or there was none to
  // end (ok either way), or the token could not ask (a failure of its own).
  outcome?: 'ended' | 'nothing' | 'no-scope'
}

export interface FetchAnswer {
  ok: boolean
  status: number
  type?: string
  json?: () => Promise<unknown>
}
export type SignOutFetch = (url: string, init: RequestInit) => Promise<FetchAnswer>

export interface SignOutDeps {
  fetch: SignOutFetch
  // The booru's form token, read fresh: one cached from an older booru
  // session no longer validates.
  csrfToken: () => Promise<string | null>
  booruOrigin: string
  // Make the access token live again after a 401 (TokenSource.refresh): MAS
  // access tokens live five minutes and the stopped client refreshes only
  // when asked. Absent, a 401 is final.
  renew?: () => Promise<void>
  // How long each of the three server-side parts may take before it is
  // reported as unanswered (SIGN_OUT_STEP_LIMIT_MS when absent). Handed in
  // only by the checks, which cannot wait ten seconds per case.
  limitMs?: number
  // The browser step's own, shorter limit (SIGN_OUT_BROWSER_LIMIT_MS when
  // absent; limitMs when only that is handed in).
  browserLimitMs?: number
  // The homeserver this session spoke to, whose browser cache holds the
  // account's pictures (emptyHomeserverCache). Absent, nothing is asked.
  homeserverUrl?: string | null
  // Told what the cache request came back with, for the console (G-tc05):
  // nothing waits on it, so this is the only place its answer is said.
  cacheSaid?: (detail: string) => void
}

// Every picture Technetium shows is fetched from the homeserver's own origin,
// so the browser's HTTP cache holds the account's pictures under that origin
// after sign-out, readable from the disk by the next person at the browser.
// The homeserver's proxy answers a POST to the logout path with
// `Clear-Site-Data: "cache"`, which empties that origin's cache; this sends
// it. Synapse under the sign-in server does not take that call itself and
// answers 404 M_UNRECOGNIZED -- the proxy's header rides on the 404, and
// Firefox 157 honours it there (measured on a two-origin stand-in,
// 2026-12-25: the next fetch of a cached picture went to the network, and
// without the header it did not). The cache emptied is the one keyed to the
// top-level site the sign-out runs under (Firefox partitions it).
//
// A CORS simple request on purpose: no Authorization (the token is about to
// be revoked and the proxy needs none), no body, no header of our own, so the
// browser sends it with no preflight and reads the answer under the proxy's
// `Access-Control-Allow-Origin: *` -- which is why no cookies go either. Its
// answer, whatever it is, changes nothing about the sign-out: this resolves
// with a few words for the console and never throws.
export const HOMESERVER_LOGOUT_PATH = '/_matrix/client/v3/logout'
export async function emptyHomeserverCache(homeserverUrl: string, send: SignOutFetch): Promise<string> {
  try {
    const r = await send(`${homeserverUrl.replace(/\/+$/, '')}${HOMESERVER_LOGOUT_PATH}`, { method: 'POST', credentials: 'omit' })
    return status(r)
  } catch (err) {
    return noAnswer(err)
  }
}

// No step waits without end (#3691). Until 2026-12-24 none of these requests
// had a limit, so a sign-in server or booru that took the request and never
// answered left the landing saying "Signing you out..." for as long as the
// tab stayed open: the person was out of Technetium, and nothing said that
// the next person at the browser could still continue as them. Each part --
// the browser step, the booru pair, the revocation -- gets this long, then
// its requests are aborted and it is reported as "no answer in N s", which
// signOutFailures turns into the same remedy any other failure gets. The
// browser step's limit also bounds how long it can hold the revocation back.
// Ten seconds: every step answers in well under one on a working server
// (logout-live, 2026-12-24), and the person reads the landing while it runs.
export const SIGN_OUT_STEP_LIMIT_MS = 10_000
// The browser step holds the revocation back, and the tokens stay live while
// it waits, so it gets a few seconds rather than the full limit: past that the
// revocation goes ahead and the screen says the browser was not confirmed
// signed out (board post 4079).
export const SIGN_OUT_BROWSER_LIMIT_MS = 5_000

const inWords = (ms: number) => (ms >= 1000 ? `${Math.round(ms / 1000)} s` : `${ms} ms`)

// `work` given a fetch whose requests are aborted at the deadline; if it has
// not finished by then, `late` answers for it instead. Promise.race as well as
// the abort, because an abort reaches only the fetches: a renew or a form-token
// read in progress is not a fetch this module sends, and a fetch that ignores
// its signal must not hold the screen either.
async function withinLimit<T>(ms: number, send: SignOutFetch, work: (send: SignOutFetch) => Promise<T>, late: (detail: string) => T): Promise<T> {
  const stop = new AbortController()
  const bounded: SignOutFetch = (url, init) => send(url, { ...init, signal: stop.signal })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      stop.abort()
      resolve(late(`no answer in ${inWords(ms)}`))
    }, ms)
  })
  try {
    return await Promise.race([work(bounded), deadline])
  } finally {
    clearTimeout(timer)
  }
}

const status = (r: FetchAnswer) => (r.type === 'opaqueredirect' ? 'a redirect' : `HTTP ${r.status}`)

// The booru answers its sign-out with a 303 to its front page. Not followed
// (`redirect: 'manual'` hands back an opaque redirect instead), because
// following it would load the booru's front page for nothing.
function booruAccepted(r: FetchAnswer): boolean {
  return r.type === 'opaqueredirect' || (r.status >= 200 && r.status < 400)
}

// What a throw from fetch says, for the detail: "no answer" alone hid a
// client bug for as long as this code existed (tc.158), so the browser's own
// words ride along.
const noAnswer = (err: unknown) => `no answer: ${err instanceof Error ? err.message : String(err)}`

// What the gate's answer settles about the booru session, or null when it
// settles nothing and our own two calls must run. Two answers settle it: the
// gate ended it (`booru.ok` true), or there was none to end (detail
// "no-cookie": this browser holds no booru session). The second is not a
// failure, and our own token read would by then go out without the sign-in
// cookie, meet the edge's challenge, and tell a person who never opened the
// booru that it did not confirm. Every other detail is a failure, left to us.
function booruSettled(answer: { booru?: { ok?: unknown; detail?: unknown } } | null): SignOutStepResult | null {
  if (answer?.booru?.ok === true) return { step: 'booru', ok: true, detail: 'ended by the picture gate' }
  if (answer?.booru?.ok === false && answer.booru.detail === 'no-cookie') return { step: 'booru', ok: true, detail: 'there was no booru session in this browser' }
  return null
}

// The gate's sign-out, with or without asking it to end the booru session.
async function gateLogout(send: SignOutFetch, booruOrigin: string, endBooru: boolean): Promise<{ result: SignOutStepResult; status: number; booru: SignOutStepResult | null }> {
  const init: RequestInit = endBooru
    ? { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'booru=end' }
    : { method: 'POST', credentials: 'include' }
  try {
    const r = await send(`${booruOrigin}/fourier/logout`, init)
    let booru: SignOutStepResult | null = null
    if (endBooru && r.ok && r.json) {
      try {
        booru = booruSettled((await r.json()) as { booru?: { ok?: unknown; detail?: unknown } } | null)
      } catch {
        // An answer that is not JSON says nothing about the booru: our own
        // two calls end it, and their result is what the screen reports.
        booru = null
      }
    }
    return { result: { step: 'gate', ok: r.ok, detail: status(r) }, status: r.status, booru }
  } catch (err) {
    return { result: { step: 'gate', ok: false, detail: noAnswer(err) }, status: 0, booru: null }
  }
}

// The booru's own sign-out from here: its form token, then DELETE /session.
async function booruOwnSignOut(send: SignOutFetch, deps: SignOutDeps): Promise<SignOutStepResult> {
  let token: string | null
  try {
    token = await deps.csrfToken()
  } catch {
    token = null
  }
  if (!token) return { step: 'booru', ok: false, detail: "its form token could not be read, so the sign-out was not sent" }
  try {
    const body = new URLSearchParams({ _method: 'delete', authenticity_token: token })
    const r = await send(`${deps.booruOrigin}/session`, {
      method: 'POST',
      credentials: 'include',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' },
      body: body.toString(),
    })
    return { step: 'booru', ok: booruAccepted(r), detail: status(r) }
  } catch (err) {
    return { step: 'booru', ok: false, detail: noAnswer(err) }
  }
}

// `out` collects each result as it lands, so a caller whose time limit runs
// out mid-way still has the half that answered.
export async function signOutOfBooru(deps: SignOutDeps, out: SignOutStepResult[] = []): Promise<SignOutStepResult[]> {
  // DETACHED, never called as a method of deps (tc.158). The app hands in
  // the browser's own fetch, and called as `deps.fetch` it runs with `this`
  // set to deps, which every engine refuses before sending anything (Firefox:
  // "'fetch' called on an object that does not implement interface Window",
  // Chromium: "Illegal invocation"). Both booru POSTs died that way in every
  // browser, reported as "no answer", while the bare call in revokeTokens
  // worked. Held by checks/signOut.check.ts with a fetch that refuses a `this`.
  const send = deps.fetch
  let gate = await gateLogout(send, deps.booruOrigin, true)
  // Only a 400 is the gate refusing the field; any other status is its
  // answer, and asking again would not change it.
  if (gate.status === 400) gate = await gateLogout(send, deps.booruOrigin, false)
  out.push(gate.result)
  out.push(gate.booru ?? await booruOwnSignOut(send, deps))
  return out
}

// Where this sign-in server takes revocations, from its own published
// metadata. Only an http(s) URL is used: the answer comes off the network.
async function revocationEndpoint(issuer: string, fetchImpl: SignOutFetch): Promise<string | null> {
  const r = await fetchImpl(new URL('.well-known/openid-configuration', issuer).toString(), { method: 'GET' })
  if (!r.ok || !r.json) return null
  const meta = (await r.json()) as { revocation_endpoint?: unknown } | null
  const url = meta?.revocation_endpoint
  if (typeof url !== 'string') return null
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

export async function revokeTokens(creds: SignOutCredentials, fetchImpl: SignOutFetch): Promise<SignOutStepResult> {
  const tokens: [string, 'refresh_token' | 'access_token'][] = []
  if (creds.refreshToken) tokens.push([creds.refreshToken, 'refresh_token'])
  if (creds.accessToken) tokens.push([creds.accessToken, 'access_token'])
  if (tokens.length === 0) return { step: 'tokens', ok: true, detail: 'no token was held' }
  if (!creds.issuer || !creds.clientId) {
    return { step: 'tokens', ok: false, detail: 'the sign-in server this session came from is not on record' }
  }
  let endpoint: string | null
  try {
    endpoint = await revocationEndpoint(creds.issuer, fetchImpl)
  } catch {
    endpoint = null
  }
  if (!endpoint) return { step: 'tokens', ok: false, detail: 'the sign-in server did not say where to send it' }
  const refused: string[] = []
  for (const [token, hint] of tokens) {
    try {
      // No cookies: the endpoint answers any origin (`*`), which a browser
      // refuses to pair with credentials, and a public client has none to send.
      const r = await fetchImpl(endpoint, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, token_type_hint: hint, client_id: creds.clientId }).toString(),
      })
      if (!r.ok) refused.push(`${hint === 'refresh_token' ? 'refresh' : 'access'} token: ${status(r)}`)
    } catch {
      refused.push(`${hint === 'refresh_token' ? 'refresh' : 'access'} token: no answer`)
    }
  }
  return refused.length === 0
    ? { step: 'tokens', ok: true, detail: 'accepted' }
    : { step: 'tokens', ok: false, detail: refused.join('; ') }
}

const VIEWER_SESSION = `query { viewerSession { __typename ... on Oauth2Session { state browserSession { id finishedAt } } } }`
const AFTER_END = `query { viewerSession { __typename ... on Oauth2Session { state } } }`

interface ViewerSessionAnswer {
  viewerSession: { __typename: string; state?: string; browserSession?: { id: string; finishedAt: string | null } | null }
}

// This sign-in's browser session at MAS, ended. The access token names the
// session (viewerSession); nothing else is consulted.
export async function endThisBrowserSession(issuer: string | null, source: TokenSource, fetchImpl: SignOutFetch): Promise<SignOutStepResult> {
  const fail = (detail: string): SignOutStepResult => ({ step: 'browser', ok: false, detail })
  if (!source.get()) return fail('no token was held to ask with')
  if (!issuer) return fail('the sign-in server this session came from is not on record')
  try {
    const who = await gql<ViewerSessionAnswer>(issuer, source, VIEWER_SESSION, {}, fetchImpl)
    if (who === 'unauthorized') return fail('the sign-in server refused the token')
    if (who === 'failed') return fail('the sign-in server did not answer the question')
    const v = who.data.viewerSession
    // A token without the graphql scope (a sign-in from before Technetium
    // asked for it) is answered as no one at all.
    if (v.__typename === 'Anonymous') return { step: 'browser', ok: false, detail: 'this sign-in may not ask', outcome: 'no-scope' }
    if (v.__typename !== 'Oauth2Session') return fail(`an answer of the wrong kind (${v.__typename})`)
    const b = v.browserSession
    if (!b) return { step: 'browser', ok: true, detail: 'this sign-in did not come through a browser session', outcome: 'nothing' }
    if (b.finishedAt) return { step: 'browser', ok: true, detail: 'its browser session had already ended', outcome: 'nothing' }
    const end = await gql<{ endBrowserSession: { status: string } }>(issuer, source, END_BROWSER, { id: b.id }, fetchImpl)
    if (end === 'unauthorized') return fail('the sign-in server refused the token')
    if (end === 'failed') return fail('the sign-in server did not answer the request')
    if (end.data.endBrowserSession.status !== 'ENDED') return fail(`the sign-in server answered ${end.data.endBrowserSession.status}`)
    // Measured, not assumed: did ending the browser session finish the
    // sign-in it started? Asked once, with no refresh (a refresh of a dead
    // sign-in would only fail), and said in the console for the record.
    const after = await gql<ViewerSessionAnswer>(issuer, { get: source.get, refresh: async () => {} }, AFTER_END, {}, fetchImpl)
    const cascade = after === 'failed' ? 'not measured'
      : after === 'unauthorized' || after.data.viewerSession.__typename !== 'Oauth2Session' || after.data.viewerSession.state === 'FINISHED'
        ? 'this sign-in ended with it' : 'this sign-in outlived it'
    return { step: 'browser', ok: true, detail: `ended; ${cascade}`, outcome: 'ended' }
  } catch (err) {
    return fail(noAnswer(err))
  }
}

// The browser step first, then the revocation it must not outlive: GraphQL
// needs the live token the revocation kills. The booru pair runs alongside,
// and a user watching the landing waits for the slower chain only.
//
// `creds` may be a function, read when each step starts: a 401 in the
// browser step refreshes the token, and MAS may hand back a new refresh token
// with it, which is then the one to revoke.
export async function signOutServerSide(creds: SignOutCredentials | (() => SignOutCredentials), deps: SignOutDeps): Promise<SignOutStepResult[]> {
  const read = typeof creds === 'function' ? creds : () => creds
  const send = deps.fetch
  const renew = deps.renew
  const limit = deps.limitMs ?? SIGN_OUT_STEP_LIMIT_MS
  const browserLimit = deps.browserLimitMs ?? deps.limitMs ?? SIGN_OUT_BROWSER_LIMIT_MS
  const source: TokenSource = { get: () => read().accessToken, refresh: async () => { if (renew) await renew() } }
  // Sent first and never waited on: the revocation does not hold for it, and
  // the result below does not include it.
  if (deps.homeserverUrl) {
    const said = deps.cacheSaid
    void emptyHomeserverCache(deps.homeserverUrl, send).then((detail) => said?.(detail)).catch(() => {})
  }
  const chain = async (): Promise<SignOutStepResult[]> => {
    const browser = await withinLimit(browserLimit, send, (f) => endThisBrowserSession(read().issuer, source, f),
      (detail): SignOutStepResult => ({ step: 'browser', ok: false, detail }))
    const tokens = await withinLimit(limit, send, (f) => revokeTokens(read(), f),
      (detail): SignOutStepResult => ({ step: 'tokens', ok: false, detail }))
    return [browser, tokens]
  }
  const booruSeen: SignOutStepResult[] = []
  const booruPair = withinLimit(limit, send, (f) => signOutOfBooru({ ...deps, fetch: f }, booruSeen), (detail): SignOutStepResult[] => {
    const answered = [...booruSeen]
    const missing = (['booru', 'gate'] as const).filter((step) => !answered.some((r) => r.step === step))
    return [...answered, ...missing.map((step): SignOutStepResult => ({ step, ok: false, detail }))]
  })
  const [pair, [browser, tokens]] = await Promise.all([booruPair, chain()])
  // The gate is asked first now, but the screen keeps the order a person
  // reads: the booru account, then the gate.
  const booru = (['booru', 'gate'] as const).flatMap((step) => pair.filter((r) => r.step === step))
  return [browser, ...booru, tokens]
}

export interface SignOutFailure {
  step: SignOutStep
  text: string
  // Where to finish it by hand, when there is a page for that.
  href: string | null
}

// What did not happen, each with its remedy.
//
// The booru pair is phrased "if you were signed in there": this browser cannot
// see the booru's cookies, so a browser that never had a booru session (a
// signed-out purge on a fresh browser, say) is refused at the booru's edge
// exactly as a real failure would be. The sentence says what was not
// confirmed, and does not claim a session existed.
export function signOutFailures(results: readonly SignOutStepResult[], booruOrigin: string, issuer: string | null): SignOutFailure[] {
  return results.filter((r) => !r.ok).map((r) => {
    switch (r.step) {
      case 'booru':
        return {
          step: r.step,
          text: `The booru did not confirm you are signed out of it (${r.detail}). If you were signed in there, open the booru and use its Purge, or sign out from its Manage Session card.`,
          href: booruOrigin,
        }
      case 'gate':
        return {
          step: r.step,
          text: `The booru's picture gate did not confirm it ended your session there (${r.detail}). If you had one, it ends by itself within a day; Purge on the booru ends it now.`,
          href: booruOrigin,
        }
      case 'browser':
        return r.outcome === 'no-scope'
          ? {
              step: r.step,
              text: 'This browser is still signed in at the sign-in server: this sign-in began before Technetium asked for permission to end it there, so the next person here could continue as you. Open your account page and sign out the browser session marked as this one.',
              href: issuer ? `${issuer}account/?action=org.matrix.sessions_list` : null,
            }
          : {
              step: r.step,
              text: `The sign-in server did not confirm it signed this browser out (${r.detail}), so the next person here could continue as you. Open your account page and sign out the browser session marked as this one.`,
              href: issuer ? `${issuer}account/?action=org.matrix.sessions_list` : null,
            }
      case 'tokens':
        return {
          step: r.step,
          text: `The sign-in server did not confirm it ended this sign-in (${r.detail}). End it from the session list on your account page.`,
          href: issuer ? `${issuer}account/?action=org.matrix.sessions_list` : null,
        }
    }
  })
}

// What the signed-out screen says while this runs and once it has.
export type SignOutProgress =
  | { phase: 'running' }
  | { phase: 'done'; failures: SignOutFailure[]; done: string }

export const SIGN_OUT_RUNNING = 'Signing you out of the booru and the sign-in server...'
// Two sentences (board post 3794): what happened, then what is still in this
// browser. The three heads are each a different fact and none contains another.
const DONE_HEAD = 'Signed out of Technetium and the booru, and the sign-in server ended this sign-in.'
const DONE_TAIL = 'Your settings and encryption keys stay in this browser.'
export const SIGN_OUT_BROWSER_ENDED = 'Signed out of Technetium, the booru and the sign-in server.'
export const SIGN_OUT_BROWSER_NOTHING = 'Signed out of Technetium, the booru and the sign-in server, which had no session open in this browser.'

// What the screen says when nothing failed. Ending this browser's session and
// finding none to end are different facts, and each is said as itself.
export function signOutDoneText(results: readonly SignOutStepResult[]): string {
  const b = results.find((r) => r.step === 'browser')
  const head = b?.outcome === 'ended' ? SIGN_OUT_BROWSER_ENDED : b?.outcome === 'nothing' ? SIGN_OUT_BROWSER_NOTHING : DONE_HEAD
  return `${head} ${DONE_TAIL}`
}

// Every text the screen can say when nothing failed, the running one first:
// the notice's box is as tall as the longest of them from its first frame, so
// running turning to done moves nothing (board post 3815).
export const SIGN_OUT_TEXTS: readonly string[] = [
  SIGN_OUT_RUNNING,
  ...[DONE_HEAD, SIGN_OUT_BROWSER_ENDED, SIGN_OUT_BROWSER_NOTHING].map((h) => `${h} ${DONE_TAIL}`),
]
