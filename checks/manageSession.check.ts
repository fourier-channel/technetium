// Manage session (operator, 2026-10-05): "Build it into Technetium via a
// 'manage session' button under the user avatar in the room list. Move the
// E2EE options to that dropdown." It shows the life of each token, live, as
// the booru's card does -- the PIP2 sentence "The life of any given token is
// displayed at all times" was true only on the booru (claims sweep 2026-10-04).
//
// The sentences are proved over the clock (tokenLife.ts is pure); the record
// that feeds them is proved to be written at sign-in and at every refresh;
// the placement and the move are read from source. The dropdown's look is
// rendered in tools/visual/session.html; the live countdown against a real
// sign-in is not something this box can show.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  accessTokenLine,
  booruLines,
  formatSpan,
  readBooruStatus,
  refreshTokenLine,
  type BooruRead,
} from '../src/client/tokenLife.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const root = fileURLToPath(new URL('../', import.meta.url))
const read = (p: string) => readFileSync(join(root, p), 'utf8')
function walk(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((n) => {
    const p = `${dir}/${n}`
    return statSync(join(root, p)).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : []
  })
}

const T = 1_800_000_000_000 // a fixed "now"
const MIN = 60_000

console.log('== the countdown reads like a countdown')
check('seconds under a minute', formatSpan(42_000) === '0m 42s', formatSpan(42_000))
check('minutes and seconds under an hour', formatSpan(4 * MIN + 5_000) === '4m 05s', formatSpan(4 * MIN + 5_000))
check('hours and minutes under a day', formatSpan(67 * MIN) === '1h 07m', formatSpan(67 * MIN))
check('days and hours beyond', formatSpan((3 * 24 + 2) * 60 * MIN) === '3d 2h')
check('never negative', formatSpan(-5_000) === '0m 00s')

console.log('== the access token')
{
  const live = accessTokenLine(T + 4 * MIN + 5_000, T)
  check('live: how long is left, and that it renews by itself', live.tone === 'ok' && /^4m 05s left\. It renews by itself shortly before then while Technetium is open/.test(live.text), live)
  const later = accessTokenLine(T + 4 * MIN + 5_000, T + 1_000)
  check('and it counts down as the clock moves', /^4m 04s left/.test(later.text), later.text)
  const lapsed = accessTokenLine(T - 90_000, T)
  check('lapsed: how long ago, and that there is nothing to do', lapsed.tone === 'warn' && /^Lapsed 1m 30s ago\. It renews by itself on the next request/.test(lapsed.text), lapsed)
  const unknown = accessTokenLine(undefined, T)
  check('not recorded: says so, invents no time', unknown.tone === 'unknown' && /not recorded/.test(unknown.text) && !/\d+m/.test(unknown.text), unknown)
}

console.log('== the refresh token')
{
  const r = refreshTokenLine(true, T - 12 * MIN, T)
  check('held: when it was issued, and that it has no clock', r.tone === 'ok' && /^Issued 12m 00s ago\./.test(r.text) && /has no clock/.test(r.text) && /ends when you log out/.test(r.text), r)
  check('held but not recorded: says so', /was not recorded/.test(refreshTokenLine(true, undefined, T).text))
  const none = refreshTokenLine(false, undefined, T)
  check('none: says this sign-in ends with the access token', none.tone === 'bad' && /sign in again/.test(none.text), none)
}

console.log('== the booru, as session_status says it')
{
  const serverNow = 1_700_000_000 // the booru's clock, seconds
  // The booru's clock an hour BEHIND ours: the remaining time must be the
  // booru's own count, not ours against its timestamp.
  const readAt = T
  const status = {
    booru: { signed_in: true, name: 'saber', started_at: serverNow - 3600 },
    matrix: { linked: true, info: { expires_at: serverNow + 5 * 3600 } },
    now: serverNow,
  }
  const lines = booruLines({ state: 'read', status, readAt }, T + 30_000, 'https://b')
  const acct = lines.find((l) => l.label === 'Booru account')
  const pass = lines.find((l) => l.label === 'Booru picture pass')
  check('the account: signed in as whom, for how long, aged by our clock since the read',
    acct?.tone === 'ok' && /^Signed in as saber, for 1h 00m\./.test(acct.text), acct)
  check('the pass: its life by the booru\'s own count, aged since the read, whatever our clock says',
    pass?.tone === 'ok' && /^4h 59m left\./.test(pass.text), pass)
  const ended = booruLines({ state: 'read', status, readAt }, T + 5 * 3600_000 + 60_000, 'https://b')
  check('a pass past its end says ended, and what happens next',
    ended.find((l) => l.label === 'Booru picture pass')?.tone === 'warn' && /^Ended 1m 00s ago/.test(ended.find((l) => l.label === 'Booru picture pass')!.text))
  const noInfo = booruLines({ state: 'read', status: { ...status, matrix: { linked: true, info: null } }, readAt }, T, 'https://b')
  check('an expiry the booru does not publish is said to be unpublished, not invented',
    noInfo.find((l) => l.label === 'Booru picture pass')?.tone === 'unknown' && !/left/.test(noInfo.find((l) => l.label === 'Booru picture pass')!.text))
  const none = booruLines({ state: 'read', status: { booru: { signed_in: false }, matrix: { linked: false }, now: serverNow }, readAt }, T, 'https://b')
  check('no account and no pass: both said', /Not signed in/.test(none[0].text) && /^None/.test(none[1].text), none)
  check('no account said: the booru sign-in page is linked', none[0].link?.href === 'https://b/login', none[0])
  const acctLine = (account: object) => booruLines({ state: 'read', status: { booru: { signed_in: false, account }, matrix: { linked: true }, now: serverNow }, readAt }, T, 'https://b')[0]
  const fresh = acctLine({ state: 'available', name: 'alice' })
  check('an account not made yet: the link makes it, in the words asked for',
    fresh.link?.href === 'https://b/login?matrix=1' && fresh.link.text === 'Create your booru account with the same name as your Matrix username', fresh)
  const out = acctLine({ state: 'linked', name: 'alice' })
  check('signed out of the booru: says so, and continues as that account', /signed out of your booru account, alice/.test(out.text) && out.link?.href === 'https://b/login?matrix=1' && out.link.text === 'Continue as alice', out)
  const twoFactor = acctLine({ state: 'two_factor', name: 'alice' })
  check('an account with two-factor sign-in: says so, and continues to its code',
    /alice, has two-factor sign-in/.test(twoFactor.text) && twoFactor.link?.href === 'https://b/login?matrix=1' && twoFactor.link.text === 'Continue as alice with your two-factor code', twoFactor)
  const deleted = acctLine({ state: 'deleted', name: 'alice' })
  check('an account the staff deactivated: says so and who restores it, and links no way on', /deactivated by the site staff/.test(deleted.text) && /administrator/.test(deleted.text) && deleted.link === undefined, deleted)
  const taken = acctLine({ state: 'taken', name: 'alice' })
  check('a same-name account not linked: says it may be yours, and links the sign-in page, not the maker',
    /alice already exists and is not linked/.test(taken.text) && /tick the box to link it/.test(taken.text) && taken.link?.href === 'https://b/login', taken)
  const invalid = acctLine({ state: 'invalid', name: 'x=y', reason: "can't contain '='" })
  check("a name the booru refuses: says why in the booru's words", /\(it can't contain '='\)/.test(invalid.text) && invalid.link?.href === 'https://b/login', invalid)
  check('a state this panel does not know: the plain line, never a guess', acctLine({ state: 'merged' }).text === 'Not signed in in this browser.')
  const failed = booruLines({ state: 'failed', why: 'HTTP 403' }, T, 'https://b')
  check('a failed read names its reason and the remedy', failed.length === 1 && failed[0].tone === 'bad' && /HTTP 403/.test(failed[0].text) && /Read it again/.test(failed[0].text), failed)
  check('reading is said as reading, never as a state', booruLines({ state: 'reading' }, T, 'https://b')[0].tone === 'unknown' && booruLines(null, T, 'https://b')[0].tone === 'unknown')
  // Board post 3703: the reading state keeps the room of the usual answer, so
  // its landing moves nothing below it.
  const readingRows = booruLines({ state: 'reading' }, T, 'https://b')
  check('reading holds the rows of the usual signed-in answer, label for label',
    JSON.stringify(readingRows.map((l) => l.label)) === JSON.stringify(lines.map((l) => l.label)) &&
    readingRows.every((l) => l.tone === 'unknown' && /Reading/.test(l.text)), readingRows)
}

console.log('== the read itself')
{
  const calls: { url: string; init: RequestInit }[] = []
  const r = await readBooruStatus(async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ now: 1 }) } }, 'https://b', () => T)
  check('GET modulation/session_status with this browser\'s cookies',
    calls[0].url === 'https://b/modulation/session_status' && calls[0].init.credentials === 'include' && (calls[0].init.method ?? 'GET') === 'GET', calls[0])
  check('and no header that would force a preflight', Object.keys((calls[0].init.headers ?? {}) as Record<string, string>).every((h) => /^(accept|content-type)$/i.test(h)))
  check('the reading carries when it was taken', (r as Extract<BooruRead, { state: 'read' }>).readAt === T)
  const bad = await readBooruStatus(async () => ({ ok: false, status: 403, json: async () => ({}) }), 'https://b', () => T)
  check('a refusal is a failure with its status', bad.state === 'failed' && bad.why === 'HTTP 403', bad)
  const gone = await readBooruStatus(async () => { throw new TypeError('x') }, 'https://b', () => T)
  check('no answer is a failure, never a throw', gone.state === 'failed' && gone.why === 'no answer', gone)
  const junk = await readBooruStatus(async () => ({ ok: true, status: 200, json: async () => null }), 'https://b', () => T)
  check('an answer that is not a session is not read as one', junk.state === 'failed', junk)
}

console.log('== the record behind it: written at sign-in and at every refresh, and watched')
{
  const store = new Map<string, string>()
  ;(globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }
  const { saveSession, clearSession, subscribeSession, storedSessionRaw, parseSession } = await import('../src/client/session.ts')
  let seen = 0
  const off = subscribeSession(() => { seen++ })
  const rec = { homeserverUrl: 'h', accessToken: 'a', userId: 'u', deviceId: 'd', oidc: { issuer: 'i', clientId: 'c', redirectUri: 'r', idTokenClaims: {} }, accessTokenExpiresAt: T }
  saveSession(rec)
  const snap1 = storedSessionRaw()
  check('a save tells the watcher, so an open panel follows a refresh', seen === 1)
  check('the snapshot is stable until the record changes (a string, compared by value)', storedSessionRaw() === snap1)
  check('and parses back to what was saved', parseSession(snap1)?.accessTokenExpiresAt === T)
  clearSession()
  check('a clear tells it too', seen === 2 && storedSessionRaw() === null)
  off()
  saveSession(rec)
  check('and an unsubscribed watcher hears nothing more', seen === 2)
  check('a corrupt record parses as none, not a throw', parseSession('{nope') === null)

  const ctx = read('src/client/ClientContext.tsx')
  // The SDK passes only expires_at (epoch seconds) out of a sign-in; reading
  // expires_in alone recorded no expiry for any fresh sign-in (2026-11-29).
  // signInExpiry's arithmetic is held in earlyRefresh.check.ts.
  check('sign-in records the access token\'s expiry through signInExpiry, counted from when it was REQUESTED',
    /const requestedAt = Date\.now\(\)\s*\n\s*const result = await sdk\.completeAuthorizationCodeGrant/.test(ctx) &&
    /const accessTokenExpiresAt = signInExpiry\(result\.tokenResponse, issuedAt\)/.test(ctx) &&
    /const issuedAt = requestedAt/.test(ctx))
  check('and the refresh token\'s issue time', /refreshTokenIssuedAt: result\.tokenResponse\.refresh_token \? issuedAt : undefined/.test(ctx))
  const refresher = read('src/client/tokenRefresher.ts')
  check('every refresh records the new expiry the SDK computed, dropping none it was not given',
    /expiry\?: Date/.test(refresher) && /accessTokenExpiresAt: tokens\.expiry \? tokens\.expiry\.getTime\(\) : undefined/.test(refresher))
  check('and restarts the refresh token\'s clock only when MAS actually rotated it',
    /refreshTokenIssuedAt: tokens\.refreshToken && tokens\.refreshToken !== s\.refreshToken \? Date\.now\(\) : s\.refreshTokenIssuedAt/.test(refresher))
}

console.log('== where it is, and what moved into it')
{
  const app = read('src/App.tsx')
  const card = app.indexOf('<div className="tc-me">')
  const ms = app.indexOf('<ManageSession />')
  // Board #1374: Manage session and Options share one row under the card.
  const row = app.indexOf('<div className="tc-me-actions">', card)
  check('the button sits under the avatar card, first of the two in its row',
    card > 0 && ms > app.indexOf('<MeName', card) && row > 0 && ms > row && ms < app.indexOf('Options', ms))
  const ui = read('src/ui/ManageSession.tsx')
  check('it is a dropdown in the house sense: AnchoredPopup, over the page, nothing pushed aside',
    /<AnchoredPopup anchorRef=\{button\}/.test(ui) && /import \{ AnchoredPopup \} from '\.\/AnchoredPopup'/.test(ui))
  check('it counts in seconds, from the shared clock, not Date.now() in render (G-tc02)',
    /const now = useNowEverySecond\(\)/.test(ui) && !/Date\.now\(\)/.test(ui))
  check('it watches the record, so a refresh while open moves the countdown',
    /useSyncExternalStore\(subscribeSession, storedSessionRaw, storedSessionRaw\)/.test(ui))
  check('and the encryption options are inside it', /<EncryptionOptions\b[^>]*\/>/.test(ui))
  // The clock re-renders what reads it every second; the encryption section
  // must not be one of those (no compiler memoises it here).
  const lives = ui.slice(ui.indexOf('function TokenLives('))
  check('the per-second clock is read in the countdown alone, a sibling of the encryption section',
    /useNowEverySecond\(\)/.test(lives) && !/<EncryptionOptions/.test(lives) &&
    !/useNowEverySecond\(\)/.test(ui.slice(0, ui.indexOf('function TokenLives('))))
  const mounts = walk('src').filter((f) => /<EncryptionOptions\b[^>]*\/>/.test(read(f)))
  check('mounted there and nowhere else', mounts.length === 1 && mounts[0] === 'src/ui/ManageSession.tsx', mounts)
  const settings = read('src/ui/SettingsDialog.tsx')
  const gone = ['e2eeOptIn', 'restoreFromRecoveryKey', 'performReset', 'startDeviceVerification', 'listSessions', 'createRecovery', "tab === 'encryption'"]
    .filter((n) => settings.includes(n))
  check('Settings carries none of it any more (moved, not copied)', gone.length === 0, gone)
  check('and Options says where it went', /under <strong>Manage session<\/strong>, beside Options/.test(settings))
  const enc = read('src/ui/EncryptionOptions.tsx')
  check('the moved panel keeps its own rules: no off switch (retired 2026-12-01), the reset last',
    !enc.includes('tc-settings-optin') && enc.indexOf('Your devices') > 0 && enc.lastIndexOf('If you have lost everything') > enc.indexOf('Your devices'))
  const stale = walk('src').filter((f) => /Settings (>|&gt;) Encryption/.test(read(f)))
  check('nothing still sends people to Settings > Encryption', stale.length === 0, stale)
  const css = read('src/index.css')
  const pop = css.slice(css.indexOf('.tc-anchored-pop.tc-manage-session {'), css.indexOf('}', css.indexOf('.tc-anchored-pop.tc-manage-session {')))
  check('one fixed width that fits the window, so a phone gets all of it', /width: min\(\d+rem, calc\(100vw - 16px\)\);/.test(pop), pop)

  // Board posts 3691, 3703 and 3711: placed once, at its final size. The
  // popup is placed by its own height, so the body keeps one fixed height,
  // set per width and capped at the window, from the first frame. It never
  // grows: what lands later lands in a page, which takes the room left
  // between the head and the foot and gives it back to nobody.
  const rule = (sel: string) => {
    const at = css.indexOf(sel + ' {')
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }
  const body = rule('.tc-manage-session-body')
  const fit = /height: min\(var\(--tc-ms-h\), calc\(100dvh - (\d+)px\)\);/.exec(body)
  const base = rule('.tc-anchored-pop')
  const border = Number(/border: (\d+)px solid/.exec(base)?.[1] ?? NaN)
  const POPUP_MARGIN = Number(/export const POPUP_MARGIN = (\d+)/.exec(read('src/ui/popupPlacement.ts'))?.[1] ?? NaN)
  const phone = /@media \(max-width: 760px\) \{\s*\.tc-manage-session-body \{ --tc-ms-h: [\d.]+rem; \}/.test(css)
  check('the body is one fixed height per width, capped at the window less the popup margin and border each side (D-tc01)',
    !!fit && Number(fit[1]) === 2 * POPUP_MARGIN + 2 * border && /--tc-ms-h: [\d.]+rem;/.test(body) && phone,
    { body, border, POPUP_MARGIN, phone })
  const page = rule('.tc-manage-session-body > .tc-manage-session-page')
  check('and nothing inside resizes it: the body clips, each page takes the room left (flex 1 1 0)',
    /overflow: hidden;/.test(body) && /flex-direction: column;/.test(body) &&
    /flex: 1 1 0;/.test(page) && /min-height: 0;/.test(page) &&
    /\.tc-manage-session-body > \* \{ flex-shrink: 0; \}/.test(css), { body, page })
  const at = (needle: string) => ui.indexOf(needle)
  const order = [
    at('<div className="tc-manage-session-head">'),
    at('role="tablist"'),
    at('id="tc-manage-page-session"'),
    at('<EncryptionOptions page={page} />'),
    at('<div className="tc-manage-session-foot">'),
  ]
  const head = ui.slice(order[0], ui.indexOf('</div>', order[0]))
  check('Done heads the box and Log out foots it, outside every page, so neither moves when the page does',
    order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])) && /onClick=\{onClose\}>Done<\/button>/.test(head), order)
  const footJsx = ui.slice(ui.indexOf('<div className="tc-manage-session-foot">'))
  check('Log out is in the foot, shown from the first frame, never withheld',
    /^<div className="tc-manage-session-foot">\s*<button type="button" className="tc-pill" onClick=\{logout\}>Log out<\/button>/.test(footJsx) &&
    !/visibility|logOutShown|onBooruRead|onRead=/.test(ui))
  check('the booru rows keep two lines of room each while they read',
    /\.tc-token-life-row\[data-booru\] \{ min-height: 2lh; \}/.test(css) && /data-booru=\{l\.label\.startsWith\('Booru'\) \|\| undefined\}/.test(ui))
}

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nmanage session: all checks passed')
