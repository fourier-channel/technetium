// The extension's one job: perform a fetch 41chan's clip engine planned, from
// the person's own address, and only if extension/allowlist.js allows it
// (Waveboard design section 9, row k; protocol: fourier-soundbench
// docs/RELAY.md v1).
//
// Pure apart from what is injected (DNS, fetch, the redirect a browser
// observed), so checks/clipRelayHandler.check.ts drives it with fakes and
// proves decide() runs before EVERY network call: a refusal never reaches
// fetch. background.js wires it to Firefox's real dns and fetch; a node probe
// can wire it to node's.

import { decide, decideRedirect, addressAllowed } from './allowlist.js'

/** The only response headers that cross back (RELAY.md "res"). Set-Cookie
 *  never does. */
export const RESPONSE_HEADERS = Object.freeze(['content-type', 'content-length', 'content-range', 'location'])

/** RELAY.md: a body of at most 16 MiB either way. */
export const MAX_BODY = 16 * 1024 * 1024

export function b64encode(bytes) {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

export function b64decode(text) {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/**
 * One relayed request.
 *
 *   frame: the engine's {t:"req", id, method, url, headers, body}
 *   deps:  { resolve(host) -> Promise<string[]>,
 *            fetch(url, init) -> Promise<{status, headers: Iterable<[k,v]>, arrayBuffer()}>,
 *            redirectFor?(url) -> {status, location} | null,   // a 3xx the browser stopped
 *            cookieOptIn: boolean }
 *   -> the frame to send back: res, refused or error.
 *
 * Order is the design: parse, decide on the request as given, resolve the
 * host and decide again with the addresses, THEN fetch. Nothing is fetched
 * on any refusal.
 */
export async function handleReq(frame, deps) {
  const id = frame && frame.id
  const headers = (frame && frame.headers) || {}
  const req = { method: frame && frame.method, url: frame && frame.url, headers }
  const cookieOptIn = deps.cookieOptIn === true
  // First pass without addresses, so a bad method, URL or host is refused
  // before any DNS lookup is made for it.
  const pre = decide(req, { addresses: ['8.8.8.8'], cookieOptIn })
  if (!pre.allow) return { t: 'refused', id, reason: pre.reason }
  let addresses
  try {
    addresses = await deps.resolve(new URL(req.url).hostname)
  } catch (e) {
    return { t: 'error', id, reason: 'DNS lookup failed: ' + String(e && e.message || e).slice(0, 120) }
  }
  const d = decide(req, { addresses, cookieOptIn })
  if (!d.allow) return { t: 'refused', id, reason: d.reason }

  let body
  if (frame.body != null) {
    try { body = b64decode(frame.body) } catch { return { t: 'refused', id, reason: 'body is not base64' } }
    if (body.length > MAX_BODY) return { t: 'refused', id, reason: 'body over 16 MiB' }
  }
  let resp
  try {
    resp = await deps.fetch(req.url, {
      method: String(req.method).toUpperCase(),
      headers,
      body,
      redirect: 'manual',
      credentials: cookieOptIn ? 'include' : 'omit',
    })
  } catch (e) {
    const r = deps.redirectFor ? deps.redirectFor(req.url) : null
    if (r) return redirectRes(id, req.url, r.status, r.location)
    return { t: 'error', id, reason: String(e && e.message || e).slice(0, 160) }
  }
  const out = []
  let location = null
  for (const [k, v] of resp.headers) {
    const n = String(k).toLowerCase()
    if (!RESPONSE_HEADERS.includes(n)) continue
    out.push([n, String(v)])
    if (n === 'location') location = String(v)
  }
  if (resp.status >= 300 && resp.status < 400) {
    return redirectRes(id, req.url, resp.status, location, out)
  }
  const buf = new Uint8Array(await resp.arrayBuffer())
  if (buf.length > MAX_BODY) return { t: 'error', id, reason: 'response body over 16 MiB' }
  return { t: 'res', id, status: resp.status, headers: out, body: b64encode(buf) }
}

function redirectRes(id, base, status, location, headers) {
  const h = headers && headers.length ? headers : (location ? [['location', location]] : [])
  const res = { t: 'res', id, status, headers: h, body: '' }
  const d = location ? decideRedirect(location, base) : { allow: false, reason: 'redirect without a location' }
  if (!d.allow) res.redirect_refused = d.reason
  return res
}

/**
 * The connection's actual peer, as the browser reports it after connecting
 * (webRequest details.ip). A second check on the address rule, after DNS:
 * a lookup that changed between the check and the connect is caught here.
 */
export function peerAllowed(ip) {
  return typeof ip === 'string' && ip !== '' && addressAllowed(ip)
}

/**
 * A planned byte range (RELAY.md "plan"): GET with Range from the stream URL,
 * through the same decide(). Returns the bytes, or throws a refusal the page
 * can show. Never follows a redirect: a range that redirects fails.
 */
export async function fetchRange(url, start, end, deps) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    throw new Error('bad range')
  }
  const frame = { id: 0, method: 'GET', url, headers: { range: `bytes=${start}-${end}` }, body: null }
  const r = await handleReq(frame, { ...deps, cookieOptIn: false })
  if (r.t !== 'res') throw new Error(r.reason || 'refused')
  if (r.status !== 206 && r.status !== 200) throw new Error(`range answered ${r.status}`)
  return b64decode(r.body)
}
