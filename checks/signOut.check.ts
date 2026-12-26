// Logout clears what PIP2 says it clears (operator remedy, PIP2 claims sweep
// 2026-10-04): the booru's own sign-out, the picture gate's, the sign-in's
// mx_oidc_* leftovers, and the tokens revoked at the sign-in server.
//
// The request SHAPES are the point, not only that a request went out. A
// cross-origin DELETE, or any header outside the CORS-safelisted set, makes
// the booru request non-simple; its preflight carries no cookies and the
// booru's edge refuses it before Rails sees it -- a sign-out that "ran" and
// did nothing. Revocation with cookies would be refused by the browser
// (the endpoint answers `*`). Each is held here.
import { readFileSync } from 'node:fs'
import {
  OIDC_STATE_PREFIX,
  SIGN_OUT_BROWSER_ENDED,
  SIGN_OUT_BROWSER_NOTHING,
  SIGN_OUT_RUNNING,
  SIGN_OUT_TEXTS,
  HOMESERVER_LOGOUT_PATH,
  clearOidcState,
  emptyHomeserverCache,
  endThisBrowserSession,
  revokeTokens,
  signOutDoneText,
  signOutFailures,
  signOutOfBooru,
  signOutServerSide,
  type FetchAnswer,
  type SignOutCredentials,
  type SignOutDeps,
  type SignOutStepResult,
} from '../src/client/signOut.ts'
import { SESSION_END_REASONS, planSessionEnd } from '../src/client/sessionEnd.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

type Call = { url: string; init: RequestInit }
function fakeFetch(answer: (url: string, init: RequestInit) => FetchAnswer | Promise<FetchAnswer>) {
  const calls: Call[] = []
  const f = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer(url, init)
  }
  return { f, calls }
}
const ok = (status = 200): FetchAnswer => ({ ok: status >= 200 && status < 300, status })
const ISSUER = 'https://auth.example/'
const META = { revocation_endpoint: 'https://auth.example/oauth2/revoke' }
const metaAnswer = (url: string): FetchAnswer | null =>
  url === 'https://auth.example/.well-known/openid-configuration' ? { ok: true, status: 200, json: async () => META } : null
// MAS GraphQL, answered by what the query asks. `viewer` is viewerSession's
// answer; `end` the mutation's status. Every request is recorded.
const GQL = 'https://auth.example/graphql'
type Gql = { query: string; variables: Record<string, unknown>; auth: string }
function gqlAnswer(init: RequestInit, gqls: Gql[], viewer: () => unknown, end: () => string = () => 'ENDED', after: () => unknown = () => ({ __typename: 'Anonymous' })): FetchAnswer {
  const body = JSON.parse(String(init.body)) as { query: string; variables: Record<string, unknown> }
  gqls.push({ ...body, auth: String((init.headers as Record<string, string>).authorization ?? '') })
  const data = body.query.includes('endBrowserSession') ? { endBrowserSession: { status: end() } }
    : body.query.includes('browserSession') ? { viewerSession: viewer() }
      : { viewerSession: after() }
  return { ok: true, status: 200, json: async () => ({ data }) }
}
const OPEN = { __typename: 'Oauth2Session', state: 'ACTIVE', browserSession: { id: 'BS1', finishedAt: null } }
const CREDS: SignOutCredentials = { accessToken: 'mat_A', refreshToken: 'mar_R', issuer: ISSUER, clientId: 'TCWEB' }
const SAFELISTED = new Set(['accept', 'accept-language', 'content-language', 'content-type'])
const SIMPLE_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'])
function corsSimple(init: RequestInit): boolean {
  const method = (init.method ?? 'GET').toUpperCase()
  if (!['GET', 'HEAD', 'POST'].includes(method)) return false
  const h = Object.entries((init.headers ?? {}) as Record<string, string>)
  return h.every(([k, v]) => SAFELISTED.has(k.toLowerCase()) && (k.toLowerCase() !== 'content-type' || SIMPLE_TYPES.has(v)))
}

console.log('== the sign-in leftovers in session storage')
{
  const store = new Map<string, string>([
    ['mx_oidc_a', '1'], ['mx_oidc_b', '1'], ['keep_me', '1'], ['mx_oidc_c', '1'], ['net.41chan.x', '1'],
  ])
  const ks = {
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i] ?? null,
    removeItem: (k: string) => { store.delete(k) },
  }
  const r = clearOidcState(ks)
  check('every mx_oidc_ entry goes, adjacent ones included', r.removed.length === 3 && ![...store.keys()].some((k) => k.startsWith(OIDC_STATE_PREFIX)), [...store.keys()])
  check('nothing else is touched', JSON.stringify([...store.keys()]) === JSON.stringify(['keep_me', 'net.41chan.x']))
  check('and it says nothing failed', r.failed === false)
  const broken = { length: 1, key: () => 'mx_oidc_z', removeItem: () => { throw new Error('denied') } }
  check('a removal that throws is reported, not swallowed', clearOidcState(broken).failed === true)
}

console.log('== the booru: the gate first, asked to end the booru session too')
const at = (r: SignOutStepResult[], step: string) => r.find((x) => x.step === step)
const jsonAnswer = (status: number, body: unknown): FetchAnswer => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const GATE_ENDED = { ok: true, revoked: null, gate: { ok: true, revoked: null }, booru: { asked: true, ok: true, detail: 'ended' } }
const GATE_BOORU_FAILED = { ok: false, revoked: null, gate: { ok: true, revoked: null }, booru: { asked: true, ok: false, detail: 'not-303' } }
const GATE_OLD = { ok: true, revoked: null }
const GATE_REFUSED = { ok: false, reason: 'origin-not-allowed', error: 'only Technetium may ask. Fix: ...' }
{
  // The gate ends both: our own token read and DELETE /session are skipped.
  const seen: Call[] = []
  let csrfReads = 0
  const r = await signOutOfBooru({
    fetch: async (u, i) => { seen.push({ url: u, init: i }); return u.endsWith('/fourier/logout') ? jsonAnswer(200, GATE_ENDED) : ok() },
    csrfToken: async () => { csrfReads++; return 't' }, booruOrigin: 'https://booru.example',
  })
  const g = seen[0]
  check('the gate is asked first, POST /fourier/logout, with cookies',
    g?.url === 'https://booru.example/fourier/logout' && g.init.method === 'POST' && g.init.credentials === 'include', seen.map((c) => c.url))
  check('carrying booru=end as a form body', String(g?.init.body) === 'booru=end' &&
    new URLSearchParams(String(g?.init.body)).get('booru') === 'end', g?.init)
  check('with the form\'s content type and no other header: CORS-simple, no preflight',
    corsSimple(g?.init ?? {}) && JSON.stringify(g?.init.headers) === JSON.stringify({ 'Content-Type': 'application/x-www-form-urlencoded' }), g?.init.headers)
  check('booru.ok true: no form-token read and no DELETE /session of our own',
    csrfReads === 0 && seen.length === 1 && !seen.some((c) => c.url.endsWith('/session')), { csrfReads, seen: seen.map((c) => c.url) })
  check('and both steps are confirmed, the booru one as the gate\'s doing',
    at(r, 'gate')?.ok === true && at(r, 'booru')?.ok === true && at(r, 'booru')?.detail === 'ended by the picture gate', r)
}
for (const [name, answer] of [['booru.ok false', GATE_BOORU_FAILED], ['no booru in the answer (an older gate)', GATE_OLD]] as const) {
  const seen: Call[] = []
  const r = await signOutOfBooru({
    fetch: async (u, i) => { seen.push({ url: u, init: i }); return u.endsWith('/fourier/logout') ? jsonAnswer(200, answer) : { ok: false, status: 0, type: 'opaqueredirect' } },
    csrfToken: async () => 'tok+/=', booruOrigin: 'https://booru.example',
  })
  const del = seen.find((c) => c.url.endsWith('/session'))
  check(`${name}: the gate is asked once, then our own DELETE /session goes`,
    seen.length === 2 && seen[0].url.endsWith('/fourier/logout') && del?.url === 'https://booru.example/session', seen.map((c) => c.url))
  check(`${name}: as a POST Rails reads as DELETE, with the form token in the BODY`,
    del?.init.method === 'POST' && new URLSearchParams(String(del.init.body)).get('_method') === 'delete' &&
    new URLSearchParams(String(del.init.body)).get('authenticity_token') === 'tok+/=', del?.init)
  check(`${name}: with the browser's cookies, the redirect not followed, CORS-simple`,
    del?.init.credentials === 'include' && del?.init.redirect === 'manual' && corsSimple(del?.init ?? {}), del?.init)
  check(`${name}: the booru's 303 counts as signed out, and so does the gate's 200`,
    at(r, 'booru')?.ok === true && at(r, 'booru')?.detail === 'a redirect' && at(r, 'gate')?.ok === true, r)
}
{
  // A 400: the gate refused the field and ended NEITHER session.
  const seen: Call[] = []
  const r = await signOutOfBooru({
    fetch: async (u, i) => {
      seen.push({ url: u, init: i })
      if (u.endsWith('/fourier/logout')) return i.body === undefined ? jsonAnswer(200, GATE_OLD) : jsonAnswer(400, GATE_REFUSED)
      return { ok: false, status: 0, type: 'opaqueredirect' }
    },
    csrfToken: async () => 't', booruOrigin: 'https://b',
  })
  const gates = seen.filter((c) => c.url === 'https://b/fourier/logout')
  check('a 400: the plain request goes again, without the field, then our own DELETE /session',
    JSON.stringify(seen.map((c) => c.url)) === JSON.stringify(['https://b/fourier/logout', 'https://b/fourier/logout', 'https://b/session']) &&
    String(gates[0].init.body) === 'booru=end' && gates[1].init.body === undefined && gates[1].init.headers === undefined, seen.map((c) => [c.url, c.init.body]))
  check('a 400: the result is the plain request\'s and our own booru call\'s, one each',
    r.length === 2 && at(r, 'gate')?.ok === true && at(r, 'gate')?.detail === 'HTTP 200' && at(r, 'booru')?.ok === true, r)
}
{
  const r = await signOutOfBooru({ fetch: async (u) => (u.endsWith('/session') ? ok(422) : ok(500)), csrfToken: async () => 't', booruOrigin: 'https://b' })
  check('a refused form token is a failure that names its status', at(r, 'booru')?.ok === false && at(r, 'booru')?.detail === 'HTTP 422', r)
  check('a gate error is a failure that names its status, and our own booru call still goes', at(r, 'gate')?.ok === false && at(r, 'gate')?.detail === 'HTTP 500', r)
}
{
  // "no-cookie": this browser holds no booru session, so there was nothing to
  // end. Done, in words that say so, and neither request of our own.
  const seen: string[] = []
  let csrfReads = 0
  const r = await signOutOfBooru({
    fetch: async (u) => { seen.push(u); return u.endsWith('/fourier/logout') ? jsonAnswer(200, { ...GATE_BOORU_FAILED, booru: { asked: true, ok: false, detail: 'no-cookie' } }) : ok() },
    csrfToken: async () => { csrfReads++; return 't' }, booruOrigin: 'https://b',
  })
  check('booru detail no-cookie: nothing to end, so no form-token read and no DELETE /session',
    csrfReads === 0 && JSON.stringify(seen) === JSON.stringify(['https://b/fourier/logout']), { csrfReads, seen })
  check('and the booru step is done, saying there was no booru session in this browser',
    at(r, 'booru')?.ok === true && at(r, 'booru')?.detail === 'there was no booru session in this browser' && at(r, 'gate')?.ok === true, r)
}
for (const detail of ['no-token', 'refused', 'not-303', 'timeout', 'unreachable']) {
  // Every other failing detail is left to our own two calls.
  const seen: string[] = []
  await signOutOfBooru({
    fetch: async (u) => { seen.push(u); return u.endsWith('/fourier/logout') ? jsonAnswer(200, { ...GATE_BOORU_FAILED, booru: { asked: true, ok: false, detail } }) : ok() },
    csrfToken: async () => 't', booruOrigin: 'https://b',
  })
  check(`booru detail ${detail}: our own DELETE /session goes`, seen.includes('https://b/session'), seen)
}
for (const code of [401, 403, 404, 409, 429, 500, 502, 503]) {
  // Only a 400 is the gate refusing the field: no other status brings the retry.
  const seen: Call[] = []
  await signOutOfBooru({
    fetch: async (u, i) => { seen.push({ url: u, init: i }); return u.endsWith('/fourier/logout') ? ok(code) : ok() },
    csrfToken: async () => 't', booruOrigin: 'https://b',
  })
  check(`a gate ${code} brings no plain retry`, seen.filter((c) => c.url.endsWith('/fourier/logout')).length === 1, seen.map((c) => c.url))
}
{
  // A 200 whose body is not JSON says nothing about the booru.
  const seen: string[] = []
  const r = await signOutOfBooru({
    fetch: async (u) => { seen.push(u); return u.endsWith('/fourier/logout') ? { ok: true, status: 200, json: async () => { throw new SyntaxError('not json') } } : ok() },
    csrfToken: async () => 't', booruOrigin: 'https://b',
  })
  check('a gate answer that is not JSON: our own DELETE /session goes', seen.includes('https://b/session') && at(r, 'booru')?.detail === 'HTTP 200', { r, seen })
}
{
  const seen: string[] = []
  const r = await signOutOfBooru({ fetch: async (u) => { seen.push(u); return ok() }, csrfToken: async () => null, booruOrigin: 'https://b' })
  check('no form token: the account sign-out is NOT sent, and says why', at(r, 'booru')?.ok === false && /form token/.test(at(r, 'booru')?.detail ?? '') && !seen.includes('https://b/session'), { r, seen })
  check('and the gate is still signed out', at(r, 'gate')?.ok === true && seen.includes('https://b/fourier/logout'))
}
{
  const r = await signOutOfBooru({ fetch: async () => { throw new TypeError('network') }, csrfToken: async () => 't', booruOrigin: 'https://b' })
  check('no answer at all is a failure on each step, never a throw', r.length === 2 && r.every((x) => !x.ok && x.detail.startsWith('no answer')), r)
  check('and the detail carries what was thrown, so a client bug cannot pass for the network', r.every((x) => x.detail === 'no answer: network'), r)
}
{
  // tc.158: the browser's fetch refuses to run as a method of anything but
  // the window (Firefox: "'fetch' called on an object that does not
  // implement interface Window"; Chromium: "Illegal invocation"), and the
  // app hands it in as deps.fetch. This stub refuses the same way, so a
  // `deps.fetch(...)` call anywhere in the sign-out kills these checks.
  const seen: string[] = []
  const strict = function (this: unknown, u: string, init: RequestInit): Promise<FetchAnswer> {
    if (this !== undefined && this !== globalThis) throw new TypeError("'fetch' called on an object that does not implement interface Window.")
    seen.push(u)
    return Promise.resolve(u === GQL ? gqlAnswer(init, [], () => OPEN) : metaAnswer(u) ?? (u.endsWith('/session') ? { ok: false, status: 0, type: 'opaqueredirect' } : ok()))
  }
  const r = await signOutServerSide(CREDS, { fetch: strict as never, csrfToken: async () => 't', booruOrigin: 'https://booru.example' })
  check('with the browser\'s own fetch handed in, POST /session is SENT', seen.includes('https://booru.example/session'), seen)
  check('and POST /fourier/logout is SENT', seen.includes('https://booru.example/fourier/logout'), seen)
  check('and the sign-in server is asked to end this browser\'s session', seen.filter((u) => u === GQL).length >= 2, seen)
  check('and every step is confirmed', r.length === 4 && r.every((x) => x.ok), r)
}

console.log('== the tokens, revoked at the sign-in server')
{
  const { f, calls } = fakeFetch((u) => metaAnswer(u) ?? ok())
  const r = await revokeTokens(CREDS, f)
  const posts = calls.filter((c) => c.init.method === 'POST')
  check('the endpoint comes from the issuer\'s own metadata', calls[0]?.url === 'https://auth.example/.well-known/openid-configuration', calls[0])
  check('refresh token first, then the access token, both to that endpoint',
    posts.length === 2 && posts.every((p) => p.url === META.revocation_endpoint) &&
    new URLSearchParams(String(posts[0].init.body)).get('token') === 'mar_R' &&
    new URLSearchParams(String(posts[0].init.body)).get('token_type_hint') === 'refresh_token' &&
    new URLSearchParams(String(posts[1].init.body)).get('token') === 'mat_A', posts.map((p) => String(p.init.body)))
  check('naming this client, as a public client must', posts.every((p) => new URLSearchParams(String(p.init.body)).get('client_id') === 'TCWEB'))
  check('without cookies (the endpoint answers *, which a browser will not pair with credentials)', posts.every((p) => p.init.credentials === 'omit'))
  check('accepted is ok', r.ok && r.step === 'tokens', r)
}
{
  const { f, calls } = fakeFetch((u) => metaAnswer(u) ?? ok(503))
  const r = await revokeTokens(CREDS, f)
  check('a refusal is a failure naming each token and status', !r.ok && /refresh token: HTTP 503/.test(r.detail) && /access token: HTTP 503/.test(r.detail), r)
  check('and the second token is still tried after the first fails', calls.filter((c) => c.init.method === 'POST').length === 2)
}
{
  const { f, calls } = fakeFetch((u) => (u.includes('.well-known') ? { ok: true, status: 200, json: async () => ({ revocation_endpoint: 'javascript:alert(1)' }) } : ok()))
  const r = await revokeTokens(CREDS, f)
  check('an endpoint that is not http(s) is refused, and nothing is sent to it', !r.ok && calls.length === 1, { r, calls: calls.map((c) => c.url) })
}
{
  const { f, calls } = fakeFetch(() => ok())
  const none = await revokeTokens({ ...CREDS, accessToken: null, refreshToken: null }, f)
  check('no token held: nothing to revoke, no request', none.ok && calls.length === 0, none)
  const noIssuer = await revokeTokens({ ...CREDS, issuer: null }, f)
  check('a token with no issuer on record cannot be revoked, and says so', !noIssuer.ok && /not on record/.test(noIssuer.detail) && calls.length === 0, noIssuer)
}

console.log('== this browser\'s session at the sign-in server')
{
  // The order is the point: GraphQL takes the live access token the
  // revocation kills, so every GraphQL call comes before the first revoke.
  const gqls: Gql[] = []
  const { f, calls } = fakeFetch((u, i) => (u === GQL ? gqlAnswer(i, gqls, () => OPEN) : metaAnswer(u) ?? ok()))
  const r = await signOutServerSide(CREDS, { fetch: f, csrfToken: async () => 't', booruOrigin: 'https://b' })
  const lastGql = calls.map((c) => c.url).lastIndexOf(GQL)
  const firstRevoke = calls.findIndex((c) => c.url === META.revocation_endpoint)
  check('every GraphQL call comes before the first revocation', lastGql >= 0 && firstRevoke > lastGql, calls.map((c) => c.url))
  check('the session ended is the one viewerSession names, by its id',
    gqls.some((g) => g.query.includes('endBrowserSession') && g.variables.id === 'BS1'), gqls)
  check('no list of browser sessions is ever asked for (never picked by agent or recency)',
    gqls.every((g) => !/browserSessions|userAgent|lastActiveAt/.test(g.query)), gqls.map((g) => g.query))
  check('asked with this sign-in\'s own access token', gqls.every((g) => g.auth === 'Bearer mat_A'), gqls.map((g) => g.auth))
  const b = r.find((x) => x.step === 'browser')
  check('ENDED is ok, said as ended, and the cascade is measured',
    !!b && b.ok && b.outcome === 'ended' && b.detail === 'ended; this sign-in ended with it', b)
  check('the done text says this browser is signed out there too',
    signOutDoneText(r).includes(SIGN_OUT_BROWSER_ENDED) && !signOutDoneText(r).includes(SIGN_OUT_BROWSER_NOTHING), signOutDoneText(r))
}
{
  const gqls: Gql[] = []
  const f = async (u: string, i: RequestInit) => (u === GQL ? gqlAnswer(i, gqls, () => OPEN, () => 'ENDED', () => ({ __typename: 'Oauth2Session', state: 'ACTIVE' })) : ok())
  const b = await endThisBrowserSession(ISSUER, { get: () => 'mat_A', refresh: async () => {} }, f)
  check('a sign-in that outlives its browser session is said as that', b.ok && b.detail === 'ended; this sign-in outlived it', b)
}
for (const [name, viewer] of [
  ['no browser session', { __typename: 'Oauth2Session', state: 'ACTIVE', browserSession: null }],
  ['a browser session already ended', { __typename: 'Oauth2Session', state: 'ACTIVE', browserSession: { id: 'BS1', finishedAt: '2026-12-24T00:00:00Z' } }],
] as const) {
  const gqls: Gql[] = []
  const f = async (u: string, i: RequestInit) => (u === GQL ? gqlAnswer(i, gqls, () => viewer) : ok())
  const b = await endThisBrowserSession(ISSUER, { get: () => 'mat_A', refresh: async () => {} }, f)
  check(`${name}: nothing to end, ok, and nothing is ended`, b.ok && b.outcome === 'nothing' && !gqls.some((g) => g.query.includes('endBrowserSession')), { b, gqls })
  check(`${name}: neither a failure nor "ended" on the screen`,
    signOutFailures([b], 'https://b', ISSUER).length === 0 && signOutDoneText([b]).includes(SIGN_OUT_BROWSER_NOTHING) && !signOutDoneText([b]).includes(SIGN_OUT_BROWSER_ENDED))
}
{
  // A sign-in from before Technetium asked for the graphql scope: MAS
  // answers it as nobody.
  const { f, calls } = fakeFetch((u, i) => (u === GQL ? gqlAnswer(i, [], () => ({ __typename: 'Anonymous' })) : metaAnswer(u) ?? ok()))
  const r = await signOutServerSide(CREDS, { fetch: f, csrfToken: async () => 't', booruOrigin: 'https://b' })
  const b = r.find((x) => x.step === 'browser')!
  check('no graphql scope: a failure of its own kind', !b.ok && b.outcome === 'no-scope', b)
  const fl = signOutFailures(r, 'https://b', ISSUER)
  check('with its own sentence and remedy: the account page, sign out this browser',
    fl.length === 1 && /before Technetium asked for permission/.test(fl[0].text) && /sign out the browser session/.test(fl[0].text) &&
    fl[0].href === 'https://auth.example/account/?action=org.matrix.sessions_list', fl)
  check('and it stops nothing: revocation, booru and gate all still ran',
    calls.filter((c) => c.url === META.revocation_endpoint).length === 2 && calls.some((c) => c.url === 'https://b/session') && calls.some((c) => c.url === 'https://b/fourier/logout'),
    calls.map((c) => c.url))
}
{
  const { f, calls } = fakeFetch((u) => (u === GQL ? { ok: false, status: 502 } : metaAnswer(u) ?? ok()))
  const r = await signOutServerSide(CREDS, { fetch: f, csrfToken: async () => 't', booruOrigin: 'https://b' })
  const fl = signOutFailures(r, 'https://b', ISSUER)
  check('the sign-in server failing to answer is a failure, never a clean sign-out', fl.length === 1 && fl[0].step === 'browser' && /did not confirm/.test(fl[0].text), fl)
  check('and the revocation still runs after it', calls.filter((c) => c.url === META.revocation_endpoint).length === 2)
}
{
  const r = await signOutServerSide(CREDS, { fetch: async (u) => { if (u === GQL) throw new TypeError('network'); return metaAnswer(u) ?? ok() }, csrfToken: async () => 't', booruOrigin: 'https://b' })
  const b = r.find((x) => x.step === 'browser')!
  check('a thrown fetch is a failure carrying what was thrown, and the rest still runs', !b.ok && b.detail === 'no answer: network' && r.filter((x) => x.step !== 'browser').every((x) => x.ok), r)
}
{
  // A 401: the token is five minutes old. renew() refreshes it once, and MAS
  // may hand back a new refresh token too: the revocation must use the
  // tokens as they are AFTER that, not as they were at the click.
  let tokens = { ...CREDS }
  let renews = 0
  const gqls: Gql[] = []
  const { f, calls } = fakeFetch((u, i) => {
    if (u === GQL) {
      if ((i.headers as Record<string, string>).authorization === 'Bearer mat_A') return { ok: false, status: 401 }
      return gqlAnswer(i, gqls, () => OPEN)
    }
    return metaAnswer(u) ?? ok()
  })
  const r = await signOutServerSide(() => tokens, {
    fetch: f, csrfToken: async () => 't', booruOrigin: 'https://b',
    renew: async () => { renews++; tokens = { ...tokens, accessToken: 'mat_B', refreshToken: 'mar_S' } },
  })
  const posts = calls.filter((c) => c.url === META.revocation_endpoint).map((c) => new URLSearchParams(String(c.init.body)).get('token'))
  check('a 401 renews once and asks again with the new token', renews === 1 && r[0].ok && r[0].outcome === 'ended' && gqls.every((g) => g.auth === 'Bearer mat_B'), { renews, r0: r[0], gqls })
  check('and the revocation uses the renewed tokens', JSON.stringify(posts) === JSON.stringify(['mar_S', 'mat_B']), posts)
}
{
  let renews = 0
  const { f } = fakeFetch((u) => (u === GQL ? { ok: false, status: 401 } : metaAnswer(u) ?? ok()))
  const r = await signOutServerSide(CREDS, { fetch: f, csrfToken: async () => 't', booruOrigin: 'https://b', renew: async () => { renews++ } })
  check('a second 401 is final: one renew, a failure, never a loop', renews === 1 && !r[0].ok && /refused the token/.test(r[0].detail), { renews, r0: r[0] })
}

console.log('== no step waits without end (#3691)')
{
  // A server that takes the request and never answers. The fake ignores its
  // abort signal on purpose: the limit must hold even for a request that
  // cannot be called off.
  const never = () => new Promise<FetchAnswer>(() => {})
  const LIMIT = 60
  const SLACK = 1500
  const timed = async (fetchImpl: (u: string, i: RequestInit) => Promise<FetchAnswer>, extra: Partial<SignOutDeps> = {}) => {
    const t0 = performance.now()
    // A guard of our own, so a limit that does not hold fails this check
    // instead of hanging the suite.
    let guard: ReturnType<typeof setTimeout> | undefined
    const r = await Promise.race([
      signOutServerSide(CREDS, { fetch: fetchImpl, csrfToken: async () => 't', booruOrigin: 'https://b', limitMs: LIMIT, ...extra }),
      new Promise<SignOutStepResult[]>((resolve) => { guard = setTimeout(() => resolve([]), 3000) }),
    ]).finally(() => clearTimeout(guard))
    return { r, ms: performance.now() - t0 }
  }
  const signals: (AbortSignal | null | undefined)[] = []
  const revoked: string[] = []
  const hangGql = await timed(async (u, i) => {
    if (u === GQL) { signals.push(i.signal); return never() }
    if (u === META.revocation_endpoint) revoked.push(new URLSearchParams(String(i.body)).get('token_type_hint') ?? '?')
    return metaAnswer(u) ?? ok()
  })
  const b = hangGql.r.find((x) => x.step === 'browser')
  check('the sign-in server never answering the browser step ends it at the limit, as unanswered',
    b?.ok === false && b.detail === `no answer in ${LIMIT} ms` && hangGql.ms < LIMIT + SLACK, { b, ms: hangGql.ms })
  check('and the revocation still goes out after it, both tokens', JSON.stringify(revoked) === JSON.stringify(['refresh_token', 'access_token']), revoked)
  check('the hung request is called off at the limit, not left open', signals.length === 1 && signals[0]?.aborted === true, signals.map((s) => s?.aborted))
  const fl = signOutFailures(hangGql.r, 'https://b', ISSUER)
  check('the screen says the browser may still be signed in, and how to finish it',
    fl.length === 1 && fl[0].step === 'browser' && /did not confirm it signed this browser out \(no answer in 60 ms\)/.test(fl[0].text) &&
    /next person here could continue as you/.test(fl[0].text) && fl[0].href === 'https://auth.example/account/?action=org.matrix.sessions_list', fl)

  // A 401, and the refresh that should make the token live again never ends.
  const hangRenew = await timed(async (u) => (u === GQL ? { ok: false, status: 401 } : metaAnswer(u) ?? ok()), { renew: () => new Promise<void>(() => {}) })
  check('a refresh that never ends holds the browser step only to the limit',
    hangRenew.r[0]?.ok === false && /no answer in/.test(hangRenew.r[0].detail) && hangRenew.r[3]?.ok === true && hangRenew.ms < LIMIT + SLACK, { r: hangRenew.r, ms: hangRenew.ms })

  const hangRevoke = await timed(async (u, i) => (u === GQL ? gqlAnswer(i, [], () => OPEN) : u === META.revocation_endpoint ? never() : metaAnswer(u) ?? ok()))
  const t = hangRevoke.r.find((x) => x.step === 'tokens')
  const tf = signOutFailures(hangRevoke.r, 'https://b', ISSUER)
  check('a revocation never answered is reported unanswered, with the session list to finish it',
    t?.ok === false && /no answer in/.test(t.detail) && tf.length === 1 && tf[0].step === 'tokens' && /End it from the session list/.test(tf[0].text) && hangRevoke.ms < LIMIT + SLACK, { t, tf, ms: hangRevoke.ms })

  const hangSession = await timed(async (u, i) => (u === GQL ? gqlAnswer(i, [], () => OPEN) : u.endsWith('/session') ? never() : metaAnswer(u) ?? ok()))
  const booru = hangSession.r.find((x) => x.step === 'booru')
  const gate = hangSession.r.find((x) => x.step === 'gate')
  check('the booru pair keeps the half that answered and marks only the silent one',
    gate?.ok === true && booru?.ok === false && /no answer in/.test(booru.detail) && hangSession.r.length === 4, hangSession.r)

  const hangGate = await timed(async (u, i) => (u === GQL ? gqlAnswer(i, [], () => OPEN) : u.endsWith('/fourier/logout') ? never() : metaAnswer(u) ?? ok()))
  check('a gate that never answers is marked unanswered, and so is the booru step it held back',
    hangGate.r.length === 4 && hangGate.r.filter((x) => x.step === 'booru' || x.step === 'gate').every((x) => !x.ok && /no answer in/.test(x.detail)) && hangGate.ms < LIMIT + SLACK, hangGate.r)

  const hangCsrf = await timed(async (u, i) => (u === GQL ? gqlAnswer(i, [], () => OPEN) : metaAnswer(u) ?? ok()), { csrfToken: () => new Promise<string | null>(() => {}) })
  check('a form-token read that never ends fails the booru step at the limit; the gate\'s answer stands',
    hangCsrf.r.length === 4 && hangCsrf.r.find((x) => x.step === 'gate')?.ok === true &&
    hangCsrf.r.filter((x) => x.step === 'booru').every((x) => !x.ok && /no answer in/.test(x.detail)) && hangCsrf.ms < LIMIT + SLACK, hangCsrf.r)

  const hangAll = await timed(() => never(), { renew: () => new Promise<void>(() => {}) })
  check('everything silent: all four reported, within two limits (browser, then revocation)',
    hangAll.r.length === 4 && hangAll.r.every((x) => !x.ok) && hangAll.ms < 2 * LIMIT + SLACK, { r: hangAll.r, ms: hangAll.ms })
  const revokedShort: string[] = []
  const hangShort = await timed(async (u, i) => {
    if (u === GQL) return never()
    if (u === META.revocation_endpoint) revokedShort.push(new URLSearchParams(String(i.body)).get('token_type_hint') ?? '?')
    return metaAnswer(u) ?? ok()
  }, { browserLimitMs: LIMIT / 2 })
  const bs = hangShort.r.find((x) => x.step === 'browser')
  check('the browser step has its own shorter limit, and the revocation goes ahead at it',
    bs?.ok === false && bs.detail === `no answer in ${LIMIT / 2} ms` && revokedShort.length === 2, { bs, revokedShort })
  check('the browser step holds the revocation back a few seconds, not the full limit',
    /export const SIGN_OUT_BROWSER_LIMIT_MS = 5_000/.test(read('src/client/signOut.ts')) && !/browserLimitMs/.test(read('src/client/ClientContext.tsx')))

  // The limits a person gets: the app hands in neither limit, so the defaults
  // are what runs in production. Time is scaled down a hundredfold so the
  // suite does not wait five real seconds; each delay asked for is recorded.
  {
    const realSetTimeout = globalThis.setTimeout
    const asked: number[] = []
    const order: string[] = []
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      asked.push(ms ?? 0)
      return realSetTimeout(() => { order.push(`fired ${ms}`); fn() }, (ms ?? 0) / 100)
    }) as unknown as typeof setTimeout
    let dr: SignOutStepResult[] = []
    try {
      dr = await signOutServerSide(CREDS, {
        fetch: async (u: string, i: RequestInit) => {
          if (u === GQL) return never()
          if (u === META.revocation_endpoint) order.push(`revoke ${new URLSearchParams(String(i.body)).get('token_type_hint')}`)
          return metaAnswer(u) ?? ok()
        },
        csrfToken: async () => 't',
        booruOrigin: 'https://b',
      })
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
    const db = dr.find((x) => x.step === 'browser')
    check('with no limit handed in, the browser step gives up at five seconds and the revocation goes out after it',
      db?.ok === false && db.detail === 'no answer in 5 s' && asked.includes(5000) &&
      order.indexOf('fired 5000') !== -1 && order.indexOf('fired 5000') < order.indexOf('revoke refresh_token') &&
      order.includes('revoke access_token'), { db, asked, order })
  }
  check('a working server is not cut short: the limit is the ten seconds the module declares',
    /export const SIGN_OUT_STEP_LIMIT_MS = 10_000/.test(read('src/client/signOut.ts')) && !/limitMs/.test(read('src/client/ClientContext.tsx')))
}

console.log('== the homeserver is asked to empty this browser\'s cache of it')
{
  // The answer carries Clear-Site-Data: "cache" (basis's edge), which Firefox
  // honours on a cross-origin 404 within the page's own site partition. The
  // request must stay CORS-simple: no headers, no body, no credentials, so no
  // preflight stands between it and the edge.
  const HS = 'https://matrix.example'
  const sent: Call[] = []
  const said: string[] = []
  const base = (u: string, i: RequestInit): FetchAnswer | Promise<FetchAnswer> =>
    u === GQL ? gqlAnswer(i, [], () => OPEN) : metaAnswer(u) ?? ok()
  const plain = await signOutServerSide(CREDS, { fetch: async (u, i) => base(u, i), csrfToken: async () => 't', booruOrigin: 'https://b' })
  const asked = await signOutServerSide(CREDS, {
    fetch: async (u, i) => { if (u.startsWith(HS)) { sent.push({ url: u, init: i }); return { ok: false, status: 404 } } return base(u, i) },
    csrfToken: async () => 't', booruOrigin: 'https://b', homeserverUrl: HS + '/', cacheSaid: (d) => said.push(d),
  })
  await new Promise((r) => setTimeout(r, 0))
  check('one POST to the homeserver\'s logout path, trailing slash stripped',
    sent.length === 1 && sent[0].url === HS + HOMESERVER_LOGOUT_PATH && HOMESERVER_LOGOUT_PATH === '/_matrix/client/v3/logout' && sent[0].init.method === 'POST', sent.map((c) => c.url))
  check('and it is a simple request: no headers, no body, credentials omitted',
    sent[0]?.init.headers === undefined && sent[0]?.init.body === undefined && sent[0]?.init.credentials === 'omit', sent[0]?.init)
  check('its 404 changes nothing the sign-out reports', JSON.stringify(asked) === JSON.stringify(plain), { asked, plain })
  check('and what it got is said', said.length === 1 && /404/.test(said[0]), said)
  const none: string[] = []
  await signOutServerSide(CREDS, { fetch: async (u, i) => { none.push(u); return base(u, i) }, csrfToken: async () => 't', booruOrigin: 'https://b', homeserverUrl: null })
  check('with no homeserver known, nothing is sent there', !none.some((u) => u.includes(HOMESERVER_LOGOUT_PATH)), none)
  const thrown = await emptyHomeserverCache(HS, async () => { throw new TypeError('network') })
  check('a request that throws is reported, never raised', typeof thrown === 'string' && thrown.length > 0, thrown)
  const throwing = await signOutServerSide(CREDS, {
    fetch: async (u, i) => { if (u.startsWith(HS)) throw new TypeError('network'); return base(u, i) },
    csrfToken: async () => 't', booruOrigin: 'https://b', homeserverUrl: HS,
  })
  check('nor does a throw change the result', JSON.stringify(throwing) === JSON.stringify(plain), throwing)
  // Never answering: the other steps answer at once; the sign-out must not wait.
  const t0 = performance.now()
  let guard: ReturnType<typeof setTimeout> | undefined
  const hung = await Promise.race([
    signOutServerSide(CREDS, {
      fetch: async (u, i) => u.startsWith(HS) ? new Promise<FetchAnswer>(() => {}) : base(u, i),
      csrfToken: async () => 't', booruOrigin: 'https://b', homeserverUrl: HS, limitMs: 60,
    }),
    new Promise<SignOutStepResult[]>((resolve) => { guard = setTimeout(() => resolve([]), 3000) }),
  ]).finally(() => clearTimeout(guard))
  const ms = performance.now() - t0
  check('one that never answers is not waited for', JSON.stringify(hung) === JSON.stringify(plain) && ms < 50, { ms, hung })
  const ctx = read('src/client/ClientContext.tsx')
  check('the client hands sign-out its homeserver, read before the session is cleared',
    /const homeserverUrl = c\?\.getHomeserverUrl\(\) \?\? stored\?\.homeserverUrl \?\? null/.test(ctx)
      && /signOutServerSide\(creds, \{[^}]*\bhomeserverUrl\b[^}]*\bcacheSaid\b[^}]*\}\)/.test(ctx))
}

console.log('== all of it, and what the screen says')
{
  const r = await signOutServerSide(CREDS, {
    fetch: async (u, i) => u === GQL ? gqlAnswer(i, [], () => OPEN) : metaAnswer(u) ?? (u.endsWith('/session') ? { ok: false, status: 0, type: 'opaqueredirect' } : u.endsWith('/fourier/logout') ? { ok: false, status: 502 } : ok(i.method === 'POST' ? 200 : 404)),
    csrfToken: async () => 't',
    booruOrigin: 'https://b',
  })
  check('four steps, one result each', JSON.stringify(r.map((x) => x.step)) === JSON.stringify(['browser', 'booru', 'gate', 'tokens']), r)
  check('one failing does not stop the others', r[0].ok && r[1].ok && !r[2].ok && r[3].ok, r)
  const f = signOutFailures(r, 'https://b', ISSUER)
  check('only the failure is reported, with its remedy and where to do it',
    f.length === 1 && f[0].step === 'gate' && /HTTP 502/.test(f[0].text) && /Purge on the booru/.test(f[0].text) && f[0].href === 'https://b', f)
  const t = signOutFailures([{ step: 'tokens', ok: false, detail: 'no answer' }], 'https://b', ISSUER)
  check('an unrevoked sign-in points at the account page\'s session list', t[0].href === 'https://auth.example/account/?action=org.matrix.sessions_list', t)
  const all = signOutFailures([{ step: 'browser', ok: false, detail: 'x' }, { step: 'browser', ok: false, detail: 'x', outcome: 'no-scope' }, { step: 'booru', ok: false, detail: 'x' }, { step: 'gate', ok: false, detail: 'x' }, { step: 'tokens', ok: false, detail: 'x' }], 'https://b', null)
  check('every failure text names what to do, ASCII only', all.every((x) => /\. [A-Z][^.]*\.$/.test(x.text) && /^[\x20-\x7e]+$/.test(x.text)), all.map((x) => x.text))
}

console.log('== which endings do the server-side half')
for (const reason of SESSION_END_REASONS) {
  const p = planSessionEnd(reason)
  check(`${reason}: the mx_oidc_ leftovers are cleared`, p.clearOidcState === true)
}
check('logout, purge and revoked sign out of the booru and revoke',
  ['logout', 'purge', 'revoked'].every((r) => planSessionEnd(r as 'logout').signOutServerSide === true))
check('foreign tokens NEVER revoke: they are another tab\'s live login', planSessionEnd('foreign_tokens').signOutServerSide === false)
check('a failed resume does not either (presumed dead, user coming straight back)', planSessionEnd('resume_failed').signOutServerSide === false)

console.log('== the teardown, read from source')
{
  const ctx = read('src/client/ClientContext.tsx')
  const body = ctx.slice(ctx.indexOf('function endSession('), ctx.indexOf('const logout ='))
  check('the credentials are read BEFORE the stored session is cleared',
    body.indexOf('const stored = loadSession()') > 0 && body.indexOf('const stored = loadSession()') < body.indexOf('clearSession()') &&
    body.indexOf('c?.getRefreshToken()') > 0 && body.indexOf('c?.getRefreshToken()') < body.indexOf('clearSession()'))
  check('the local sign-out finishes before anything goes over the network',
    body.indexOf("setStatus('awaiting_login')") < body.indexOf('signOutServerSide(creds'))
  check('the credentials are a getter, read when each step starts (a renew may rotate them)', /const creds = \(\) => \(\{/.test(body))
  check('a 401 renews through the client\'s own refresher', /renew = c \? clientTokenSource\(c\)\.refresh/.test(body) && /booruOrigin: BOORU_ORIGIN, renew, homeserverUrl, cacheSaid \}/.test(body))
  check('the done screen says what happened to this browser\'s session', /done: signOutDoneText\(results\)/.test(body) && /<p>\{signOut\.phase === 'running' \? SIGN_OUT_RUNNING : signOut\.done\}<\/p>/.test(read('src/ui/SignOutStatus.tsx')))
  check('the server half runs only when the plan says so', /if \(!plan\.signOutServerSide\) return Promise\.resolve\(\[\]\)/.test(body))
  check('mx_oidc_ state is cleared from session storage when the plan says so', /if \(plan\.clearOidcState\)[\s\S]*clearOidcState\(window\.sessionStorage\)/.test(body))
  check('the booru memos are dropped after it, whatever happened', /resetBooruSession\(\)\s*\n\s*resetBooruRecovery\(\)\s*\n\s*resetBooruCsrf\(\)/.test(body))
  const purge = ctx.slice(ctx.indexOf('const purge = async'), ctx.indexOf('// The server has rejected'))
  check('purge WAITS for the server half before purging and reloading (a reload cancels it)',
    /const serverFailures = await endSession\('purge'\)/.test(purge) && purge.indexOf('await endSession') < purge.indexOf('executePurge('))
  check('and a server failure reaches the error screen rather than a clean reload',
    /failed\.length === 0 && serverFailures\.length === 0/.test(purge) && /for \(const f of serverFailures\) parts\.push\(f\.text\)/.test(purge))
  check('the landing says how it went', /<SignOutStatus \/>/.test(read('src/onboarding/AuthLanding.tsx')))
  const status = read('src/index.css')
  const rule = status.slice(status.indexOf('.tc-signout-status {'), status.indexOf('}', status.indexOf('.tc-signout-status {')))
  check('and says it out of flow, so the doors do not move when it lands', /position: fixed;/.test(rule) && /box-sizing: border-box;/.test(rule) && /100vw/.test(rule), rule)
}

{
  // Board post 3794: what happened and what is still in this browser, in two
  // sentences, whichever way the browser's session went.
  const texts = (['ended', 'nothing', null] as const).map((o) => signOutDoneText(o ? [{ step: 'browser', ok: true, outcome: o, detail: '' } as never] : []))
  check('the done text is two sentences in every case, and the three cases differ',
    texts.every((t) => (t.match(/[.!?](\s|$)/g) ?? []).length === 2) && new Set(texts).size === 3, texts)
}

console.log('== the notice moves nothing when it changes (board post 3815)')
{
  // The box holds every text it can say in one grid cell, so running turning
  // to done, whichever done, keeps its height: the list must be exactly the
  // texts the screen can show when nothing failed.
  const texts = (['ended', 'nothing', null] as const).map((o) => signOutDoneText(o ? [{ step: 'browser', ok: true, outcome: o, detail: '' } as never] : []))
  check('the sizer texts are the running text and every done text, nothing else',
    SIGN_OUT_TEXTS.length === 4 && SIGN_OUT_TEXTS[0] === SIGN_OUT_RUNNING && texts.every((t) => SIGN_OUT_TEXTS.includes(t)), SIGN_OUT_TEXTS)
  const ui = read('src/ui/SignOutStatus.tsx')
  check('the notice draws them all, hidden from screen readers, beside the one it says',
    /SIGN_OUT_TEXTS\.map\(\(t\) => \(\s*<p key=\{t\} className="tc-signout-sizer" aria-hidden="true">/.test(ui))
  check('and Dismiss keeps its place while running, unclickable and unseen',
    /disabled=\{signOut\.phase !== 'done'\}/.test(ui) && /data-held=\{signOut\.phase !== 'done' \|\| undefined\}/.test(ui))
  const css = read('src/index.css')
  check('the stylesheet stacks them in one cell and hides all but the said one',
    /\.tc-signout-say \{ display: grid; \}/.test(css) && /\.tc-signout-say > p \{ grid-area: 1 \/ 1; \}/.test(css)
      && /\.tc-signout-say > \.tc-signout-sizer \{ visibility: hidden; \}/.test(css) && /\.tc-signout-status \.tc-pill\[data-held\] \{ visibility: hidden; \}/.test(css))
  const doorCss = read('src/onboarding/door.css')
  // The short-window query, as the rule that hides Fourier's area but only up to
  // the width where the notice would lie over the column (wider, it is beside it).
  const q = '@media (max-width: 760px) and (max-height: 841px), (min-width: 761px) and (max-width: 1039px) and (max-height: 772px) {'
  const at = doorCss.indexOf(q)
  const block = at < 0 ? '' : doorCss.slice(at, doorCss.indexOf('\n}', at))
  check('on a short window the door stands it in flow, at every dock corner',
    /position: static;/.test(block) && /html\[data-fourier-dock-corner\$='right'\] \.tc-door \.tc-signout-status/.test(block)
      && /html\[data-fourier-dock-corner\^='top'\] \.tc-door \.tc-signout-status/.test(block), block)
  const door = read('src/onboarding/Door.tsx')
  const main = door.slice(door.indexOf('className="tc-door-panels"'), door.indexOf('<div className="tc-door-fourier">'))
  check('as the column\'s first child, before Fourier', /\{!preview && <SignOutStatus \/>\}/.test(main), main.slice(-300))
  check('on a phone the line naming where you sign in keeps one shape while it loads',
    /@media \(max-width: 760px\) \{\s*\.tc-door-where > span \{ flex: 1 0 calc\(100% - 14px - 8px\); \}/.test(doorCss))
}

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nsign-out: all checks passed')
