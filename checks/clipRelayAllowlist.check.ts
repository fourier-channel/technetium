// The clip relay's hard allowlist (extension/allowlist.js; Waveboard design section
// 9, row k): the extension fetches for 41chan only what this module allows, so
// a compromised 41chan cannot aim a person's browser at anything else from
// their home address.
//
// Section 0 is the control: a naive suffix-match allowlist, the obvious first
// draft, runs the same refusal battery and must let at least one case through.
// Without it a green below could mean only that the battery is toothless.
//
// WHAT THIS CANNOT SEE: the extension calling decide() before EVERY relayed
// request, DNS resolution in a real browser, and 41chan's own copy of the list
// (the relay handler's defence in depth) itself: that lives in
// fourier-soundbench and is compared there against extension/relay_allowlist.json,
// which section 6 holds equal to this module.
import { readFileSync } from 'node:fs'
import {
  decide, decideRedirect, hostAllowed, addressAllowed, relayAllowlistExport,
  EXACT_HOSTS, STREAM_SUFFIX, METHODS, HEADERS,
} from '../extension/allowlist.js'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const PUB = { addresses: ['142.250.80.46'] }
const req = (url: string, method = 'GET', headers: Record<string, string> = {}) => ({ url, method, headers })

type Case = { name: string, r: ReturnType<typeof req>, ctx?: { addresses?: string[], cookieOptIn?: boolean } }
const MUST_REFUSE: Case[] = [
  { name: 'off-list host', r: req('https://example.net/') },
  { name: 'lookalike youtube.com.example.net', r: req('https://youtube.com.example.net/watch') },
  { name: 'lookalike notgooglevideo.com', r: req('https://notgooglevideo.com/videoplayback') },
  { name: 'lookalike evilyoutube.com', r: req('https://evilyoutube.com/') },
  { name: 'bare googlevideo.com', r: req('https://googlevideo.com/videoplayback') },
  { name: 'music.youtube.com', r: req('https://music.youtube.com/youtubei/v1/player', 'POST') },
  { name: 'i.ytimg.com', r: req('https://i.ytimg.com/vi/x/hq.jpg') },
  { name: 'trailing-dot host', r: req('https://www.youtube.com./watch') },
  { name: 'http', r: req('http://www.youtube.com/watch?v=dQw4w9WgXcQ') },
  { name: 'custom port', r: req('https://www.youtube.com:8443/watch') },
  { name: 'credentials in URL', r: req('https://u:p@www.youtube.com/') },
  { name: 'PUT', r: req('https://www.youtube.com/', 'PUT') },
  { name: 'DELETE', r: req('https://www.youtube.com/', 'DELETE') },
  { name: 'OPTIONS', r: req('https://www.youtube.com/', 'OPTIONS') },
  { name: 'IPv4 literal', r: req('https://142.250.80.46/') },
  { name: 'IPv6 literal', r: req('https://[2607:f8b0::1]/') },
  { name: 'resolves to loopback', r: req('https://www.youtube.com/'), ctx: { addresses: ['127.0.0.1'] } },
  { name: 'resolves to 10/8', r: req('https://www.youtube.com/'), ctx: { addresses: ['10.1.2.3'] } },
  { name: 'resolves to 192.168/16', r: req('https://www.youtube.com/'), ctx: { addresses: ['192.168.1.1'] } },
  { name: 'resolves to 172.16/12', r: req('https://www.youtube.com/'), ctx: { addresses: ['172.20.0.1'] } },
  { name: 'resolves to link-local', r: req('https://www.youtube.com/'), ctx: { addresses: ['169.254.169.254'] } },
  { name: 'resolves to CGNAT', r: req('https://www.youtube.com/'), ctx: { addresses: ['100.64.0.1'] } },
  { name: 'resolves to ::1', r: req('https://www.youtube.com/'), ctx: { addresses: ['::1'] } },
  { name: 'resolves to fc00::/7', r: req('https://www.youtube.com/'), ctx: { addresses: ['fd12:3456::1'] } },
  { name: 'resolves to fe80::/10', r: req('https://www.youtube.com/'), ctx: { addresses: ['fe80::1'] } },
  { name: 'resolves to v4-mapped private', r: req('https://www.youtube.com/'), ctx: { addresses: ['::ffff:192.168.0.1'] } },
  { name: 'one private among public', r: req('https://www.youtube.com/'), ctx: { addresses: ['142.250.80.46', '10.0.0.1'] } },
  { name: 'no resolved address', r: req('https://www.youtube.com/'), ctx: { addresses: [] } },
  { name: 'cookie without opt-in', r: req('https://www.youtube.com/', 'GET', { Cookie: 'a=b' }) },
  { name: 'header off the list', r: req('https://www.youtube.com/', 'GET', { 'X-Forwarded-For': '1.2.3.4' }) },
  { name: 'user-agent set by 41chan', r: req('https://www.youtube.com/', 'GET', { 'User-Agent': 'x' }) },
]
const MUST_ALLOW: Case[] = [
  { name: 'googlevideo stream subdomain', r: req('https://rr3---sn-abc123.googlevideo.com/videoplayback?id=1', 'GET', { Range: 'bytes=0-1023' }) },
  { name: 'innertube player POST', r: req('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 'POST', { 'Content-Type': 'application/json', 'X-Youtube-Client-Name': '1' }) },
  { name: 'watch page GET', r: req('https://www.youtube.com/watch?v=dQw4w9WgXcQ') },
  { name: 'consent redirect host', r: req('https://consent.youtube.com/m?continue=x') },
  { name: 'explicit :443 normalises away', r: req('https://m.youtube.com:443/') },
  { name: 'cookie WITH opt-in', r: req('https://www.youtube.com/', 'GET', { Cookie: 'a=b' }), ctx: { addresses: ['142.250.80.46'], cookieOptIn: true } },
  { name: 'public IPv6', r: req('https://www.youtube.com/'), ctx: { addresses: ['2607:f8b0:4005:80a::200e'] } },
]

console.log('0. control: a naive suffix allowlist lets something through')
{
  const naive = (r: Case['r']) => {
    const u = new URL(r.url)
    return u.hostname.endsWith('youtube.com') || u.hostname.endsWith('googlevideo.com')
  }
  const leaked = MUST_REFUSE.filter((c) => naive(c.r)).map((c) => c.name)
  check('the battery catches a naive allowlist', leaked.length > 0, leaked)
}

console.log('1. every refusal case is refused, with a reason')
for (const c of MUST_REFUSE) {
  const d = decide(c.r, c.ctx ?? PUB)
  check(`refuse: ${c.name}`, d.allow === false && typeof (d as { reason?: string }).reason === 'string' && (d as { reason: string }).reason.length > 0, d)
}

console.log('2. the cases the relay needs are allowed')
for (const c of MUST_ALLOW) {
  const d = decide(c.r, c.ctx ?? PUB)
  check(`allow: ${c.name}`, d.allow === true, d)
}

console.log('3. redirects')
check('redirect to off-list host refused', decideRedirect('https://evil.example/x', 'https://www.youtube.com/watch').allow === false)
check('redirect to http refused', decideRedirect('http://www.youtube.com/', 'https://www.youtube.com/').allow === false)
check('redirect to custom port refused', decideRedirect('https://www.youtube.com:444/', 'https://www.youtube.com/').allow === false)
check('relative redirect stays on-list', decideRedirect('/watch?v=x', 'https://www.youtube.com/').allow === true)
check('redirect to consent allowed', decideRedirect('https://consent.youtube.com/m', 'https://www.youtube.com/').allow === true)

console.log('4. the lists are exactly the design\'s')
check('exact hosts', JSON.stringify([...EXACT_HOSTS].sort()) === JSON.stringify(['consent.youtube.com', 'm.youtube.com', 'www.youtube.com', 'youtube.com']), EXACT_HOSTS)
check('stream suffix', STREAM_SUFFIX === '.googlevideo.com')
check('methods', JSON.stringify(METHODS) === JSON.stringify(['GET', 'POST']))
check('no user-agent or host header in the set', !HEADERS.includes('user-agent') && !HEADERS.includes('host'))
check('lists are frozen', Object.isFrozen(EXACT_HOSTS) && Object.isFrozen(METHODS) && Object.isFrozen(HEADERS))

console.log('5. fail closed on junk')
check('no request', decide(null as never).allow === false)
check('not a URL', decide(req('not a url'), PUB).allow === false)
check('addresses missing', decide(req('https://www.youtube.com/'), {}).allow === false)
check('hostAllowed rejects non-string', hostAllowed(undefined as never) === false)
check('addressAllowed rejects junk', addressAllowed('999.1.1.1') === false && addressAllowed('nope') === false)

console.log('6. the export 41chan\'s handler compares against is this module')
{
  const file = JSON.parse(readFileSync(new URL('../extension/relay_allowlist.json', import.meta.url), 'utf8'))
  check('relay_allowlist.json equals relayAllowlistExport() (run extension/export-allowlist.mjs)', JSON.stringify(file) === JSON.stringify(relayAllowlistExport()), file)
  const ex = relayAllowlistExport()
  check('export carries no cookie header (client-only opt-in)', !ex.request_headers.includes('cookie'))
  check('export headers are the module\'s minus cookie', ex.request_headers.length === HEADERS.length - 1)
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
