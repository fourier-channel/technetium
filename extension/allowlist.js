// The clip relay's hard allowlist: what the extension will fetch on 41chan's
// behalf, whatever 41chan asks (Deck design, docs/design/IMMERSIVE_CONTENT_POSTING.md
// section 9, row k). The client is NEVER a general proxy for the server: a
// compromised 41chan must not be able to aim every person's browser at anything
// from their home address. So this module, not 41chan, has the last word.
//
// Pure and synchronous: the caller resolves DNS and passes the addresses in, so
// the check suite proves every refusal without a network
// (checks/clipRelayAllowlist.check.ts). Anything doubtful is refused; a refusal
// names its reason so the person and 41chan can both see what was stopped.
//
// 41chan's relay handler keeps its own copy of these lists (defence in depth);
// the check compares that copy with this module (D-tc01).

/** Hosts relayed exactly. music.youtube.com is deliberately absent (we pin a
 *  non-music client); so is i.ytimg.com (thumbnails are not needed). */
export const EXACT_HOSTS = Object.freeze([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'consent.youtube.com',
])

/** Stream hosts: any subdomain of this, which come from responses. */
export const STREAM_SUFFIX = '.googlevideo.com'

export const METHODS = Object.freeze(['GET', 'POST'])

/** The only request headers 41chan may set. Cookie is separately gated on
 *  the person's opt-in. User-Agent is absent on purpose: the browser's own is
 *  sent, never one 41chan chose. */
export const HEADERS = Object.freeze([
  'accept',
  'accept-language',
  'content-type',
  'range',
  'origin',
  'referer',
  'x-goog-visitor-id',
  'x-youtube-client-name',
  'x-youtube-client-version',
  'x-goog-api-format-version',
  'x-origin',
  'cookie',
])

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** Is this hostname on the list? Exact names, or one-or-more DNS labels
 *  before `.googlevideo.com`. Lookalikes (`youtube.com.example.net`,
 *  `notgooglevideo.com`) and a trailing dot are off the list. */
export function hostAllowed(host) {
  if (typeof host !== 'string') return false
  const h = host.toLowerCase()
  if (EXACT_HOSTS.includes(h)) return true
  if (!h.endsWith(STREAM_SUFFIX)) return false
  const head = h.slice(0, -STREAM_SUFFIX.length)
  if (head === '') return false
  return head.split('.').every((l) => LABEL.test(l))
}

function v4(addr) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr)
  if (!m) return null
  const o = m.slice(1).map(Number)
  return o.every((n) => n <= 255) ? o : null
}

function v4Public(o) {
  const [a, b] = o
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT
  if (a === 169 && b === 254) return false // link-local
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && o[2] === 0) return false // IETF protocol
  if (a === 198 && (b === 18 || b === 19)) return false // benchmarking
  if (a >= 224) return false // multicast, reserved, broadcast
  return true
}

function v6Public(addr) {
  const a = addr.toLowerCase().replace(/^\[|\]$/g, '')
  if (!a.includes(':')) return false
  if (a === '::' || a === '::1') return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)
  if (mapped) {
    const o = v4(mapped[1])
    return o !== null && v4Public(o)
  }
  const first = parseInt(a.split(':')[0] || '0', 16)
  if (Number.isNaN(first)) return false
  if ((first & 0xfe00) === 0xfc00) return false // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return false // link-local fe80::/10
  if ((first & 0xff00) === 0xff00) return false // multicast
  if (first === 0) return false // ::/8 and the rest of the reserved low block
  return true
}

/** A resolved address the relay may connect to: public unicast only. */
export function addressAllowed(addr) {
  if (typeof addr !== 'string') return false
  const o = v4(addr)
  if (o) return v4Public(o)
  return v6Public(addr)
}

function refuse(reason) {
  return { allow: false, reason }
}

/**
 * decide({ method, url, headers }, { addresses, cookieOptIn })
 *   -> { allow: true } | { allow: false, reason }
 *
 * `addresses` is what the caller's DNS lookup returned for the URL's host; an
 * empty or missing list is a refusal (fail closed). Every address must be
 * public: one private answer among public ones is still a refusal, since the
 * connection may land on it.
 */
export function decide(request, ctx = {}) {
  if (!request || typeof request !== 'object') return refuse('no request')
  const method = String(request.method || '').toUpperCase()
  if (!METHODS.includes(method)) return refuse(`method ${method || '(none)'} is not GET or POST`)
  let u
  try {
    u = new URL(String(request.url))
  } catch {
    return refuse('not a URL')
  }
  if (u.protocol !== 'https:') return refuse('not HTTPS')
  if (u.port !== '') return refuse(`custom port ${u.port}`)
  if (u.username || u.password) return refuse('credentials in the URL')
  if (v4(u.hostname) || u.hostname.startsWith('[')) return refuse('an IP literal, not a name')
  if (!hostAllowed(u.hostname)) return refuse(`host ${u.hostname} is not on the list`)
  const headers = request.headers || {}
  for (const name of Object.keys(headers)) {
    const n = name.toLowerCase()
    if (!HEADERS.includes(n)) return refuse(`header ${n} is not on the list`)
    if (n === 'cookie' && ctx.cookieOptIn !== true) return refuse('cookies without the person\'s opt-in')
  }
  const addrs = ctx.addresses
  if (!Array.isArray(addrs) || addrs.length === 0) return refuse('no resolved address')
  const bad = addrs.find((a) => !addressAllowed(a))
  if (bad !== undefined) return refuse('resolves to a private, loopback, link-local or reserved address')
  return { allow: true }
}

/**
 * A 3xx is never followed by the extension: it goes back to 41chan as a
 * response. This answers whether its target may be fetched next, so the
 * extension can mark an off-list Location as refused in what it returns.
 */
export function decideRedirect(location, base) {
  let u
  try {
    u = new URL(String(location), String(base))
  } catch {
    return refuse('redirect target is not a URL')
  }
  if (u.protocol !== 'https:') return refuse('redirect target is not HTTPS')
  if (u.port !== '') return refuse(`redirect target has custom port ${u.port}`)
  if (!hostAllowed(u.hostname)) return refuse(`redirect target ${u.hostname} is not on the list`)
  return { allow: true }
}

/**
 * The lists in the shape 41chan's relay handler reads
 * (fourier-soundbench clipengine/relay_allowlist.json), so its copy can be
 * compared with this module rather than retyped (D-tc01). extension/
 * relay_allowlist.json is this, written by extension/export-allowlist.mjs and
 * checked equal by checks/clipRelayAllowlist.check.ts. The address and cookie
 * rules are the client's alone (the engine resolves nothing and sends no
 * cookie), so they are not in it; cookie is left out of the headers for the
 * same reason.
 */
export function relayAllowlistExport() {
  return {
    version: 1,
    schemes: ['https'],
    ports: [443],
    methods: [...METHODS],
    hosts: [...EXACT_HOSTS],
    host_suffixes: [STREAM_SUFFIX],
    request_headers: HEADERS.filter((h) => h !== 'cookie').sort(),
  }
}
