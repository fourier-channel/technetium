// The extension's background (Firefox MV3, module). Wires extension/relay.js
// to Firefox: browser.dns for the address rule before the connect, webRequest
// for the address rule after it (the peer actually connected to) and for
// redirects (a 3xx is stopped and handed back, never followed). Every fetch
// goes through relay.js handleReq / fetchRange, which run allowlist.js
// decide() first.
/* global browser */
import { handleReq, fetchRange, peerAllowed } from './relay.js'
import { hostAllowed } from './allowlist.js'

const SELF = browser.runtime.getURL('')
const PAGE_ORIGINS = ['https://tc.41chan.net', 'https://build.tc.41chan.net', 'http://127.0.0.1:5173']

// A 3xx this extension's own fetch received, keyed by URL, for relay.js
// redirectFor(): the request is cancelled at the headers, so fetch rejects.
const redirects = new Map()

// The Origin the engine asked for, keyed by URL. Origin is a header no script
// may set: Firefox sends this extension's own moz-extension origin instead,
// and YouTube's player API answers that with its bot page (live run,
// 2026-12-06). onBeforeSendHeaders puts back the one the engine named, which
// allowlist.js already admitted, or drops Origin when it named none -- only on
// this extension's own requests.
const origins = new Map()

function ours(details) {
  return typeof details.originUrl === 'string' && details.originUrl.startsWith(SELF)
}

// Backstop: nothing this extension starts may leave for a host off the list,
// whatever path got it there.
browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!ours(details)) return {}
    let u
    try { u = new URL(details.url) } catch { return { cancel: true } }
    if (u.protocol !== 'https:' || u.port !== '' || !hostAllowed(u.hostname)) return { cancel: true }
    return {}
  },
  { urls: ['<all_urls>'] },
  ['blocking'],
)

browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (!ours(details)) return {}
    if (!peerAllowed(details.ip)) return { cancel: true }
    if (details.statusCode >= 300 && details.statusCode < 400) {
      const loc = (details.responseHeaders || []).find((h) => h.name.toLowerCase() === 'location')
      redirects.set(details.url, { status: details.statusCode, location: loc ? loc.value : null })
      return { cancel: true }
    }
    return {}
  },
  { urls: ['https://*.youtube.com/*', 'https://youtube.com/*', 'https://*.googlevideo.com/*'] },
  ['blocking', 'responseHeaders'],
)

browser.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!ours(details)) return {}
    const want = origins.get(details.url)
    origins.delete(details.url)
    const headers = (details.requestHeaders || []).filter((h) => h.name.toLowerCase() !== 'origin')
    if (want) headers.push({ name: 'Origin', value: want })
    return { requestHeaders: headers }
  },
  { urls: ['https://*.youtube.com/*', 'https://youtube.com/*', 'https://*.googlevideo.com/*'] },
  ['blocking', 'requestHeaders'],
)

function wantedOrigin(headers) {
  if (!headers) return null
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === 'origin') return String(v)
  return null
}

async function resolve(host) {
  const r = await browser.dns.resolve(host)
  return r.addresses
}

function deps() {
  return {
    cookieOptIn: false, // no opt-in UI yet: cookies never go
    resolve,
    fetch: (url, init) => {
      redirects.delete(url)
      const o = wantedOrigin(init && init.headers)
      if (o) origins.set(url, o)
      else origins.delete(url)
      return fetch(url, { ...init, cache: 'no-store' })
    },
    redirectFor: (url) => { const r = redirects.get(url); redirects.delete(url); return r || null },
  }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== browser.runtime.id) return undefined
  const from = sender.url ? new URL(sender.url).origin : ''
  if (!PAGE_ORIGINS.includes(from)) return undefined
  if (msg.op === 'hello') return Promise.resolve({ hello: 1, v: 1, version: browser.runtime.getManifest().version })
  if (msg.op === 'req') return handleReq(msg.frame, deps())
  if (msg.op === 'range') {
    const { url, start, end } = msg.range || {}
    return fetchRange(url, start, end, deps()).then(
      (bytes) => ({ bytes: bytes.buffer }),
      (e) => ({ error: String((e && e.message) || e).slice(0, 200) }),
    )
  }
  if (msg.op === 'pot') {
    const id = msg.frame && msg.frame.id
    return Promise.resolve({ t: 'refused', id, reason: 'PO token minting is not built yet' })
  }
  return Promise.resolve({ error: 'unknown op' })
})
