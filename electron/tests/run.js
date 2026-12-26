'use strict'

// Plain-node checks for the shell's two pure modules. No test framework: these
// are pure functions with table-driven cases, and the root project's own
// `checks/` are standalone harnesses run the same way.
//
// Both tables exist because the behaviour they pin was got WRONG first, live,
// and neither failure was visible by reading the code:
//   - argv: Chromium hoists switches ahead of positional args
//   - nav:  the identity provider lives on a host the first allow-list missed

const { parseArgv } = require('../quickqueue')
const { isFirstParty, externalUrl, frameMayLoad, opensInApp, permissionAllowed, isConsentSender } = require('../navpolicy')

const APP_PATH = '/opt/technetium/resources/app'
const APP_ORIGIN = 'https://tc.41chan.net'

const argvCases = [
  ['dev, flag last', ['electron', '.', '--qq', '/a.png', '/b.png'], 2],
  ['chromium-reordered', ['electron', '--qq', '.', '/a.png', '/b.png', '/c.png'], 3],
  ['packaged, no dot', ['Technetium.exe', '--qq', 'C:\\a.png'], 1],
  ['app path spelled out', ['electron', '--qq', APP_PATH, '/a.png'], 1],
  ['no flag at all', ['electron', '.', '/a.png'], 0],
  ['chromium switch trails', ['electron', '--qq', '.', '--disable-gpu', '/a.png'], 1],
  ['flag but empty selection', ['electron', '--qq', '.'], 0],
]

const navCases = [
  ['app origin itself', 'https://tc.41chan.net/room/x', true],
  ['MAS issuer', 'https://auth.41chan.net/authorize?x=1', true],
  ['homeserver', 'https://matrix.41chan.net/_matrix/x', true],
  ['media gateway', 'https://mxc.41chan.net/media/a/b', true],
  ['apex', 'https://41chan.net/', true],
  ['suffix impersonation', 'https://tc.41chan.net.evil.tld/', false],
  ['lookalike domain', 'https://evil-41chan.net/', false],
  ['plain external link', 'https://example.com/thread', false],
  ['http downgrade', 'http://auth.41chan.net/', false],
]

let failed = 0
const report = (ok, label, detail) => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(26)} ${detail}`)
}

console.log('-- quickqueue.parseArgv')
for (const [name, argv, want] of argvCases) {
  const got = parseArgv(argv, APP_PATH)
  report(got.length === want, name, `${got.length}/${want} ${JSON.stringify(got)}`)
}

console.log('-- navpolicy.isFirstParty')
for (const [name, url, want] of navCases) {
  const got = isFirstParty(url, APP_ORIGIN)
  report(got === want, name, `${got} ${url}`)
}

// A dev origin has no meaningful sibling zone; it must not inherit a suffix rule.
report(isFirstParty('https://auth.41chan.net/', 'http://localhost:5173') === false,
  'localhost has no siblings', 'false')
report(isFirstParty('http://localhost:5173/cb', 'http://localhost:5173') === true,
  'localhost matches itself', 'true')

// What the shell hands the OS. Anything but a plain web address must stay in
// the app: file: and UNC open or run files, smb: authenticates to a remote
// host, ms-* and search-ms reach Windows handlers.
const externalCases = [
  ['https link', 'https://example.com/thread?x=1', 'https://example.com/thread?x=1'],
  ['http link', 'http://example.com/', 'http://example.com/'],
  ['file url', 'file:///C:/Windows/win.ini', null],
  ['file url to a host (UNC)', 'file://attacker.example/share/x.exe', null],
  ['bare UNC path', '\\\\attacker.example\\share\\x.exe', null],
  ['smb', 'smb://attacker.example/share', null],
  ['ms-msdt', 'ms-msdt:/id PCWDiagnostic', null],
  ['ms-settings', 'ms-settings:', null],
  ['search-ms', 'search-ms:query=x&crumb=location:\\\\attacker.example', null],
  ['javascript', 'javascript:alert(1)', null],
  ['data', 'data:text/html,x', null],
  ['credentials in a web address', 'https://user:pw@example.com/', null],
  ['not a string', undefined, null],
]
console.log('-- navpolicy.externalUrl')
for (const [name, url, want] of externalCases) {
  const got = externalUrl(url)
  report(got === want, name, `${got} ${url}`)
}

const frameCases = [
  ['booru panel', 'https://booru.41chan.net/posts/1', true],
  ['sign-in door', 'https://auth.41chan.net/login', true],
  ['frame start', 'about:blank', true],
  ['off-site link in a frame', 'https://attacker.example/', false],
  ['file url in a frame', 'file:///etc/passwd', false],
  ['data url in a frame', 'data:text/html,x', false],
]
console.log('-- navpolicy.frameMayLoad')
for (const [name, url, want] of frameCases) {
  const got = frameMayLoad(url, APP_ORIGIN)
  report(got === want, name, `${got} ${url}`)
}

// What a new window opens INSIDE the app rather than in the user's browser: a
// first-party picture or video, which the media gate answers from the cookie
// this app's session holds and the system browser does not. Pages, other
// first-party paths and every other site still leave.
const inAppCases = [
  ['booru original', 'https://booru.41chan.net/data/original/ab/cd/abcd.png', true],
  ['booru gate address', 'https://booru.41chan.net/fourier/booru/abcd.png?w=850', true],
  ['matrix download', 'https://matrix.41chan.net/_matrix/client/v1/media/download/41chan.net/madeUpId01', true],
  ['matrix thumbnail', 'https://matrix.41chan.net/_matrix/client/v1/media/thumbnail/41chan.net/madeUpId01?width=96', true],
  ['legacy matrix media', 'https://matrix.41chan.net/_matrix/media/v3/download/41chan.net/madeUpId01', true],
  ['booru post page', 'https://booru.41chan.net/posts/1', false],
  ['post page with a media path in its query', 'https://booru.41chan.net/posts/1?next=/data/original/x.png', false],
  ['post page with a media path deeper in its path', 'https://booru.41chan.net/posts/1/data/x.png', false],
  ['post page with a media path in its fragment', 'https://booru.41chan.net/posts/1#/fourier/x.png', false],
  ['account page', 'https://auth.41chan.net/account/', false],
  ['the client itself', 'https://tc.41chan.net/room/x', false],
  ['a path that only starts alike', 'https://booru.41chan.net/database', false],
  ['media path off-site', 'https://attacker.example/_matrix/client/v1/media/download/x/y', false],
  ['media path, lookalike host', 'https://tc.41chan.net.evil.tld/data/x.png', false],
  ['media path over http', 'http://booru.41chan.net/data/x.png', false],
  ['credentials in a media address', 'https://u:p@booru.41chan.net/data/x.png', false],
  ['file url', 'file:///data/x.png', false],
  ['not a string', undefined, false],
]
console.log('-- navpolicy.opensInApp')
for (const [name, url, want] of inAppCases) {
  const got = typeof opensInApp === 'function' ? opensInApp(url, APP_ORIGIN) : 'missing'
  report(got === want, name, `${got} ${url}`)
}
report(typeof opensInApp === 'function' && opensInApp('http://localhost:5173/data/x.png', 'http://localhost:5173') === false,
  'dev origin opens nothing', 'false')

// What a page may be granted. Electron approves everything with no handler,
// openExternal included, so the table pins the refusals as well as the grants.
const permCases = [
  ['copy, from the client', 'clipboard-sanitized-write', 'https://tc.41chan.net/room/x', true],
  ['full screen, from the client', 'fullscreen', 'https://tc.41chan.net/', true],
  ['copy, from the booru panel', 'clipboard-sanitized-write', 'https://booru.41chan.net/posts/1', true],
  ['openExternal, first party', 'openExternal', 'https://tc.41chan.net/', false],
  ['openExternal, off-site frame', 'openExternal', 'https://attacker.example/', false],
  ['copy, off-site frame', 'clipboard-sanitized-write', 'https://attacker.example/', false],
  ['notifications', 'notifications', 'https://tc.41chan.net/', false],
  ['camera and microphone', 'media', 'https://tc.41chan.net/', false],
  ['location', 'geolocation', 'https://tc.41chan.net/', false],
  ['clipboard read', 'clipboard-read', 'https://tc.41chan.net/', false],
  ['a local file page', 'fullscreen', 'file:///opt/technetium/consent/consent.html', false],
  ['no requesting url', 'fullscreen', undefined, false],
]
console.log('-- navpolicy.permissionAllowed')
for (const [name, permission, url, want] of permCases) {
  const got = permissionAllowed(permission, url, APP_ORIGIN)
  report(got === want, name, `${got} ${permission} ${url}`)
}

// Who the QuickQueue channels answer: the consent file, nothing else.
const CONSENT = 'file:///opt/technetium/resources/app/consent/consent.html'
const consentCases = [
  ['the consent page', CONSENT, true],
  ['the consent page with a hash', CONSENT + '#x', true],
  ['the remote client', 'https://tc.41chan.net/', false],
  ['a sibling host', 'https://booru.41chan.net/', false],
  ['another local file', 'file:///opt/technetium/resources/app/other.html', false],
  ['a file url on a host', 'file://attacker.example/opt/technetium/resources/app/consent/consent.html', false],
  ['no sender frame', undefined, false],
]
console.log('-- navpolicy.isConsentSender')
for (const [name, url, want] of consentCases) {
  const got = isConsentSender(url, CONSENT)
  report(got === want, name, `${got} ${url}`)
}

console.log(failed === 0 ? '\nALL CHECKS PASS' : `\n${failed} CHECK(S) FAILED`)
process.exit(failed === 0 ? 0 : 1)
