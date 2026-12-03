// The administrator step-up: a short, separate sign-in that asks MAS for
// `urn:mas:admin`, used for one action and then thrown away.
//
// WHY NOT THE NORMAL SIGN-IN. MAS refuses `urn:mas:admin` (policy violation
// admin-scope-not-allowed, shown on its own page with no way back) to any
// account it does not mark as able to request admin. Asking for it at every
// sign-in would break every other account's login (serverAdmin.ts). So only an
// administrator ever starts this, from Server settings, and only for the action
// in front of them.
//
// THE SHAPE. A pop-up window runs an ordinary authorization-code grant with
// PKCE against the same static client and redirect address the login uses (no
// new client, no new route, nothing stored on any box). The verifier lives in
// this window's memory only. The pop-up comes back to this origin with the
// code; main.tsx sees the step-up state, hands the code over a same-origin
// BroadcastChannel and closes, without starting the app (stepUpCallback.ts).
// This window exchanges the code, checks the granted scope really carries
// admin, and the caller revokes the token when its action is done
// (masAdmin.ts). Nothing of it is written to storage.
//
// Pure parts are exported for checks/masAdmin.check.ts; the window and network
// parts take their effects as arguments.
import { MAS_GRAPHQL_SCOPE } from './oidcAuthorize'
import { revokeTokens } from './signOut'

export const MAS_ADMIN_SCOPE = 'urn:mas:admin'
// Marks a callback as a step-up and not the login: the login's state is the
// SDK's, which never starts with this.
export const STEP_UP_STATE_PREFIX = 'tcstepup.'
export const STEP_UP_CHANNEL = 'tc-step-up'
// How long the pop-up may take before this gives up on it.
export const STEP_UP_DEADLINE_MS = 5 * 60_000
// A pop-up that closed itself may close a moment before its message lands.
export const STEP_UP_CLOSE_GRACE_MS = 1_500

export function stepUpScope(): string {
  return `openid ${MAS_GRAPHQL_SCOPE} ${MAS_ADMIN_SCOPE}`
}

export function hasAdminScope(scope: string | undefined | null): boolean {
  if (!scope) return false
  const s = scope.split(' ')
  return s.includes(MAS_ADMIN_SCOPE) && s.includes(MAS_GRAPHQL_SCOPE)
}

export function base64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes)
  crypto.getRandomValues(a)
  return base64url(a)
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(new Uint8Array(d))
}

export function stepUpUrl(o: {
  authorizationEndpoint: string
  clientId: string
  redirectUri: string
  state: string
  challenge: string
}): string {
  const u = new URL(o.authorizationEndpoint)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('response_mode', 'query')
  u.searchParams.set('client_id', o.clientId)
  u.searchParams.set('redirect_uri', o.redirectUri)
  u.searchParams.set('scope', stepUpScope())
  u.searchParams.set('state', o.state)
  u.searchParams.set('code_challenge', o.challenge)
  u.searchParams.set('code_challenge_method', 'S256')
  return u.toString()
}

// What the pop-up hands back: the code, or the error MAS redirected with.
export type StepUpCallback =
  | { kind: 'code'; state: string; code: string }
  | { kind: 'error'; state: string; error: string }

// The pop-up's landing, read from its query string. Anything that is not a
// step-up (the login's own callback, an ordinary load) is null, so main.tsx
// starts the app as before.
export function readStepUpCallback(search: string): StepUpCallback | null {
  const p = new URLSearchParams(search)
  const state = p.get('state')
  if (!state || !state.startsWith(STEP_UP_STATE_PREFIX)) return null
  const code = p.get('code')
  if (code) return { kind: 'code', state, code }
  return { kind: 'error', state, error: p.get('error') || 'no code' }
}

export type StepUpFailure =
  | 'blocked' // the browser refused to open the pop-up
  | 'closed' // the pop-up closed without handing anything back
  | 'timeout' // the pop-up never finished
  | 'denied' // MAS redirected back with an error
  | 'no-admin' // signed in, but the token does not carry admin
  | 'exchange' // the code could not be exchanged
  | 'metadata' // the sign-in service did not say where to sign in

export interface StepUpToken {
  accessToken: string
  refreshToken: string | null
  // When it was granted, ms; MAS tokens live five minutes.
  at: number
}

export type StepUpResult = { ok: true; token: StepUpToken } | { ok: false; why: StepUpFailure; detail?: string }

export function stepUpMessage(why: StepUpFailure, detail?: string): string {
  switch (why) {
    case 'blocked':
      return 'The browser blocked the sign-in window. Allow pop-ups for this site, then press the button again.'
    case 'closed':
      return 'The sign-in window closed before it finished. Press the button again and finish signing in there. ' +
        'If the sign-in service said you may not request administrator access, this account is not marked as an ' +
        'administrator there, and whoever runs the sign-in service can mark it.'
    case 'timeout':
      return 'The sign-in window waited five minutes without finishing. Press the button again.'
    case 'denied':
      return `The sign-in service said no (${detail ?? 'no reason given'}). Press the button again; if it says the same, ` +
        'whoever runs the sign-in service can say why.'
    case 'no-admin':
      return 'You signed in, but the sign-in service did not grant administrator access, so nothing was changed. ' +
        'Whoever runs the sign-in service can mark this account as an administrator.'
    case 'exchange':
      return 'The sign-in finished but could not be completed here, so nothing was changed. Press the button again.'
    case 'metadata':
      return 'The sign-in service did not say where to sign in, so nothing was changed. Reload the page and try again.'
  }
}

interface Endpoints { authorization: string; token: string }

function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch {
    return null
  }
}

async function endpoints(issuer: string, doFetch: typeof fetch): Promise<Endpoints | null> {
  try {
    const r = await doFetch(new URL('.well-known/openid-configuration', issuer).toString())
    if (!r.ok) return null
    const m = (await r.json()) as { authorization_endpoint?: unknown; token_endpoint?: unknown }
    const authorization = httpsUrl(m.authorization_endpoint)
    const token = httpsUrl(m.token_endpoint)
    return authorization && token ? { authorization, token } : null
  } catch {
    return null
  }
}

// Wait for the pop-up's answer for THIS state. Resolves with the callback, or
// with why there is none.
function awaitCallback(popup: Window, state: string): Promise<StepUpCallback | 'closed' | 'timeout'> {
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(STEP_UP_CHANNEL)
    let done = false
    let closedAt = 0
    const finish = (v: StepUpCallback | 'closed' | 'timeout') => {
      if (done) return
      done = true
      clearInterval(poll)
      clearTimeout(deadline)
      channel.close()
      resolve(v)
    }
    channel.onmessage = (e: MessageEvent) => {
      const cb = e.data as StepUpCallback | null
      // Another tab's step-up, or a stale one: not ours.
      if (!cb || cb.state !== state) return
      finish(cb)
    }
    const poll = setInterval(() => {
      if (!popup.closed) return
      if (closedAt === 0) closedAt = Date.now()
      else if (Date.now() - closedAt >= STEP_UP_CLOSE_GRACE_MS) finish('closed')
    }, 250)
    const deadline = setTimeout(() => {
      try { popup.close() } catch { /* already gone; the timeout is the report */ }
      finish('timeout')
    }, STEP_UP_DEADLINE_MS)
  })
}

export async function stepUp(o: {
  issuer: string
  clientId: string
  redirectUri: string
  doFetch?: typeof fetch
}): Promise<StepUpResult> {
  const doFetch = o.doFetch ?? fetch
  // Open the window FIRST, in the click's own task, or the browser treats it
  // as an unrequested pop-up. It is pointed at the sign-in service once the
  // URL is ready.
  const popup = window.open('about:blank', 'tc-step-up', 'popup,width=520,height=720')
  if (!popup) return { ok: false, why: 'blocked' }
  const ep = await endpoints(o.issuer, doFetch)
  if (!ep) { popup.close(); return { ok: false, why: 'metadata' } }
  const verifier = randomToken(32)
  const state = STEP_UP_STATE_PREFIX + randomToken(16)
  const challenge = await pkceChallenge(verifier)
  popup.location.href = stepUpUrl({
    authorizationEndpoint: ep.authorization,
    clientId: o.clientId,
    redirectUri: o.redirectUri,
    state,
    challenge,
  })
  const cb = await awaitCallback(popup, state)
  if (cb === 'closed' || cb === 'timeout') return { ok: false, why: cb }
  if (cb.kind === 'error') return { ok: false, why: 'denied', detail: cb.error }
  let body: { access_token?: unknown; refresh_token?: unknown; scope?: unknown }
  try {
    const r = await doFetch(ep.token, {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: cb.code,
        redirect_uri: o.redirectUri,
        client_id: o.clientId,
        code_verifier: verifier,
      }).toString(),
    })
    if (!r.ok) return { ok: false, why: 'exchange', detail: String(r.status) }
    body = (await r.json()) as typeof body
  } catch {
    return { ok: false, why: 'exchange' }
  }
  if (typeof body.access_token !== 'string') return { ok: false, why: 'exchange' }
  const token: StepUpToken = {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : null,
    at: Date.now(),
  }
  if (!hasAdminScope(typeof body.scope === 'string' ? body.scope : null)) {
    // A token without the admin scope is no use here, and is not kept either.
    await revokeStepUp(o.issuer, o.clientId, token, doFetch)
    return { ok: false, why: 'no-admin' }
  }
  return { ok: true, token }
}

// The token is thrown away the moment the action is done: refresh first, so
// the session ends at MAS and not just this access token.
export async function revokeStepUp(issuer: string, clientId: string, token: StepUpToken, doFetch: typeof fetch = fetch): Promise<boolean> {
  const r = await revokeTokens(
    { issuer, clientId, accessToken: token.accessToken, refreshToken: token.refreshToken },
    (url, init) => doFetch(url, init),
  )
  return r.ok
}

// In the pop-up, on its way back from the sign-in service: hand the answer to
// the window that asked and close, without starting the app (a second app in
// the pop-up would try to finish a login that is not one). True when this
// page load was a step-up callback; main.tsx then renders nothing else.
export function handleStepUpCallback(): boolean {
  const cb = readStepUpCallback(window.location.search)
  if (!cb) return false
  // The code must not sit in the address bar or history.
  window.history.replaceState(null, '', window.location.pathname)
  try {
    const ch = new BroadcastChannel(STEP_UP_CHANNEL)
    ch.postMessage(cb)
    ch.close()
  } catch {
    // No channel: the asking window times out and says so.
  }
  document.body.textContent = 'Signed in. This window closes by itself; if it does not, close it.'
  setTimeout(() => window.close(), 300)
  return true
}
