// The extension's relay handler (extension/relay.js): decide() runs before
// EVERY network call, so 41chan cannot aim the person's browser anywhere the
// allowlist refuses. Driven with a fake DNS and a fake fetch that record
// every call; a refusal must leave both untouched where the design says so.
//
// Section 0 is the control: the same battery against a handler that fetches
// first and decides afterwards must show a fetch to a refused target.
//
// WHAT THIS CANNOT SEE: Firefox's real fetch, its webRequest redirect
// observation and dns API (extension/background.js), which a browser run
// proves; and the engine on the other end of the socket.
import { readFileSync } from 'node:fs'
import { EXACT_HOSTS, STREAM_SUFFIX } from '../extension/allowlist.js'
import { handleReq, fetchRange, peerAllowed, b64encode, RESPONSE_HEADERS } from '../extension/relay.js'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

type Resp = { status: number, headers: [string, string][], body?: Uint8Array }
function fakes(answer: Resp = { status: 200, headers: [['content-type', 'text/html'], ['set-cookie', 'a=b'], ['x-secret', '1']], body: new TextEncoder().encode('ok') }, addrs: string[] = ['142.250.80.46']) {
  const log = { dns: [] as string[], fetch: [] as { url: string, init: Record<string, unknown> }[] }
  return {
    log,
    deps: {
      cookieOptIn: false,
      resolve: async (h: string) => { log.dns.push(h); return addrs },
      fetch: async (url: string, init: Record<string, unknown>) => {
        log.fetch.push({ url, init })
        return { status: answer.status, headers: answer.headers, arrayBuffer: async () => (answer.body ?? new Uint8Array()).buffer }
      },
    },
  }
}
const req = (url: string, method = 'GET', headers: Record<string, string> = {}, body: string | null = null) => ({ t: 'req', id: 7, method, url, headers, body })

const REFUSED_BEFORE_DNS = [
  req('https://example.net/'),
  req('http://www.youtube.com/'),
  req('https://music.youtube.com/youtubei/v1/player', 'POST'),
  req('https://www.youtube.com/', 'DELETE'),
  req('https://www.youtube.com/', 'GET', { 'User-Agent': 'x' }),
  req('https://www.youtube.com/', 'GET', { Cookie: 'a=b' }),
  req('https://10.0.0.1/'),
]

console.log('0. control: fetch-then-decide reaches a refused target')
{
  const f = fakes()
  const naive = async (fr: ReturnType<typeof req>) => { await f.deps.fetch(fr.url, {}); return handleReq(fr, f.deps) }
  for (const fr of REFUSED_BEFORE_DNS) await naive(fr)
  check('the naive order fetches refused URLs', f.log.fetch.some((x) => x.url.startsWith('https://example.net')))
}

console.log('1. refused on the request alone: no DNS, no fetch')
for (const fr of REFUSED_BEFORE_DNS) {
  const f = fakes()
  const r = await handleReq(fr, f.deps)
  check(`refused, untouched: ${fr.method} ${fr.url} ${Object.keys(fr.headers).join(',')}`, r.t === 'refused' && r.id === 7 && f.log.dns.length === 0 && f.log.fetch.length === 0, { r, log: f.log })
}

console.log('2. refused on the resolved address: DNS asked, no fetch')
for (const a of [['127.0.0.1'], ['10.1.1.1'], ['142.250.80.46', '192.168.0.2'], []]) {
  const f = fakes(undefined, a)
  const r = await handleReq(req('https://www.youtube.com/watch?v=x'), f.deps)
  check(`addresses ${JSON.stringify(a)}: refused, not fetched`, r.t === 'refused' && f.log.dns.length === 1 && f.log.fetch.length === 0, r)
}
{
  const f = fakes()
  f.deps.resolve = async () => { throw new Error('NXDOMAIN') }
  const r = await handleReq(req('https://www.youtube.com/'), f.deps)
  check('a failed lookup is an error, not a fetch', r.t === 'error' && f.log.fetch.length === 0, r)
}

console.log('3. allowed: fetched once, as asked, nothing extra')
{
  const f = fakes()
  const body = b64encode(new TextEncoder().encode('{"x":1}'))
  const r = await handleReq(req('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 'POST', { 'content-type': 'application/json' }, body), f.deps)
  check('one fetch', f.log.fetch.length === 1)
  const init = f.log.fetch[0]?.init ?? {}
  check('never follows a redirect', init.redirect === 'manual')
  check('no cookies without the opt-in', init.credentials === 'omit')
  check('body passed as bytes', init.body instanceof Uint8Array && new TextDecoder().decode(init.body as Uint8Array) === '{"x":1}')
  check('res frame', r.t === 'res' && r.id === 7 && r.status === 200)
  const names = (r.headers as [string, string][]).map(([k]) => k)
  check('set-cookie and others never cross back', names.every((n) => RESPONSE_HEADERS.includes(n)) && !names.includes('set-cookie'), names)
  check('body comes back base64', r.body === b64encode(new TextEncoder().encode('ok')))
}
{
  const f = fakes()
  f.deps.cookieOptIn = true
  await handleReq(req('https://www.youtube.com/', 'GET', { cookie: 'a=b' }), f.deps)
  check('with the opt-in, cookies go', f.log.fetch[0]?.init.credentials === 'include')
}

console.log('4. redirects come back, never followed')
{
  const f = fakes({ status: 302, headers: [['location', 'https://evil.example/x']] })
  const r = await handleReq(req('https://www.youtube.com/'), f.deps)
  check('off-list 3xx: res with redirect_refused', r.t === 'res' && r.status === 302 && typeof r.redirect_refused === 'string', r)
  const g = fakes({ status: 302, headers: [['location', 'https://consent.youtube.com/m']] })
  const s = await handleReq(req('https://www.youtube.com/'), g.deps)
  check('on-list 3xx: res without redirect_refused', s.t === 'res' && s.status === 302 && s.redirect_refused === undefined, s)
  const h = fakes()
  h.deps.fetch = async () => { throw new Error('cancelled') }
  ;(h.deps as Record<string, unknown>).redirectFor = () => ({ status: 301, location: 'https://example.org/' })
  const t = await handleReq(req('https://www.youtube.com/'), h.deps)
  check('a 3xx the browser stopped is returned as a res', t.t === 'res' && t.status === 301 && typeof t.redirect_refused === 'string', t)
}

console.log('5. byte ranges go through the same rule')
{
  const f = fakes({ status: 206, headers: [['content-range', 'bytes 0-1/10']], body: new Uint8Array([1, 2]) })
  const bytes = await fetchRange('https://rr1---sn-x.googlevideo.com/videoplayback?id=1', 0, 1, f.deps)
  check('range fetched with a Range header', (f.log.fetch[0]?.init.headers as Record<string, string>).range === 'bytes=0-1' && bytes.length === 2)
  const g = fakes()
  let threw = false
  try { await fetchRange('https://example.net/x', 0, 1, g.deps) } catch { threw = true }
  check('an off-list range is refused unfetched', threw && g.log.fetch.length === 0)
  let bad = false
  try { await fetchRange('https://rr1---sn-x.googlevideo.com/v', 5, 1, fakes().deps) } catch { bad = true }
  check('a backwards range is refused', bad)
}

console.log('6. the connected peer is checked too')
check('public peer allowed', peerAllowed('142.250.80.46'))
check('private peer refused', !peerAllowed('192.168.1.1') && !peerAllowed('::1'))
check('unknown peer refused', !peerAllowed('') && !peerAllowed(undefined as never))

console.log('7. the manifest asks for exactly the allowlist, and the page origins agree')
{
  const man = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'))
  const want = [...EXACT_HOSTS.map((h: string) => `https://${h}/*`), `https://*${STREAM_SUFFIX}/*`].sort()
  check('host_permissions == allowlist hosts', JSON.stringify([...man.host_permissions].sort()) === JSON.stringify(want), man.host_permissions)
  check('only dns and webRequest permissions', JSON.stringify([...man.permissions].sort()) === JSON.stringify(['dns', 'webRequest', 'webRequestBlocking']))
  const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8')
  const m = /PAGE_ORIGINS = (\[[^\]]*\])/.exec(bg)
  const origins = m ? JSON.parse(m[1].replace(/'/g, '"')) as string[] : []
  const matches = man.content_scripts[0].matches.map((x: string) => x.replace(/\/\*$/, ''))
  check('content script runs exactly on the page origins background trusts', JSON.stringify([...origins].sort()) === JSON.stringify([...matches].sort()), { origins, matches })
  check('background routes every req through handleReq', /msg\.op === 'req'\) return handleReq\(/.test(bg))
  check('no cookies until an opt-in exists', /cookieOptIn: false/.test(bg))
  // Firefox sends the extension's own moz-extension origin in place of the
  // engine's, and YouTube's player API answers that with its bot page (live
  // run 2026-12-06). The header is put back only on this extension's own
  // requests, only to what the engine named, and dropped when it named none.
  const osh = /onBeforeSendHeaders\.addListener\(([\s\S]*?)\['blocking', 'requestHeaders'\]/.exec(bg)?.[1] ?? ''
  check('Origin restored on own requests only', /if \(!ours\(details\)\) return \{\}/.test(osh) && /toLowerCase\(\) !== 'origin'/.test(osh) && /if \(want\) headers\.push\(\{ name: 'Origin', value: want \}\)/.test(osh))
  check('the restored Origin is the one the engine sent', /const o = wantedOrigin\(init && init\.headers\)/.test(bg) && /origins\.set\(url, o\)/.test(bg))
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
