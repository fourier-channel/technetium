// 2026-12-02: existing users opened Technetium and met the booru's
// members-only not-found page. The booru's own sessions had all been signed
// out by a key rotation the day before, and the picture gate's cookie had
// died under Technetium's per-token memo, which still said "exchanged". With
// both gone the reader was a signed-out visitor, and nothing in Technetium
// noticed. It now asks the booru (modulation/session_status) and, when the
// gate's cookie no longer resolves while this tab holds a Matrix token,
// exchanges again ONCE per refusal episode.
//
// The booru here is a model: a cookie jar of one cookie, an exchange that
// sets it for a live token, and the session report that says whether it
// resolves. WHAT THIS CANNOT SEE: a browser keeping or dropping the cookie,
// or the frame actually loading signed in. That half is the production proof
// in Firefox and Chromium (the commit names it).
import { readFileSync } from 'node:fs'
import { ensureBooruSession, probeBooruLink, recheckBooruSession, recoverBooruSession, resetBooruRecovery, resetBooruSession, RECHECK_AFTER_MS } from '../src/client/booruSession'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -- ' + JSON.stringify(extra))) }
}

const EXCHANGE = 'https://booru.example/fourier/exchange'
const ORIGIN = 'https://booru.example'

// The model booru. `keepsCookie` false is a browser that will not store it.
function booru({ liveTokens = ['live'], keepsCookie = true } = {}) {
  const b = {
    cookie: null as string | null,
    exchanges: 0,
    statusReads: 0,
    // Called bare, as the browser's fetch must be (draft-52): a `this` other
    // than undefined is refused the way Firefox and Chromium refuse it.
    fetch: function (this: unknown, url: string, init: RequestInit) {
      if (this !== undefined) return Promise.reject(new TypeError('Illegal invocation'))
      if (url === EXCHANGE) {
        b.exchanges++
        const auth = (init.headers as Record<string, string>).Authorization ?? ''
        const token = auth.replace(/^Bearer /, '')
        if (!liveTokens.includes(token)) return Promise.resolve({ ok: false, status: 401, json: async () => ({}) })
        if (keepsCookie && init.credentials === 'include') b.cookie = 'sid-' + b.exchanges
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ kept: false }) })
      }
      if (url === ORIGIN + '/modulation/session_status') {
        b.statusReads++
        const linked = init.credentials === 'include' && b.cookie !== null
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ booru: { signed_in: linked }, matrix: { linked } }) })
      }
      return Promise.reject(new Error('unexpected url ' + url))
    },
  }
  return b
}

const fresh = () => { resetBooruSession(); resetBooruRecovery() }

async function main() {
  // --- The probe ---------------------------------------------------------
  {
    const b = booru()
    const seen: { url: string; init: RequestInit }[] = []
    const spy = (url: string, init: RequestInit) => { seen.push({ url, init }); return b.fetch.call(undefined, url, init) }
    check('the probe says not linked when the cookie is gone', (await probeBooruLink(spy, ORIGIN))?.linked === false)
    b.cookie = 'x'
    check('and linked when it resolves', (await probeBooruLink(spy, ORIGIN))?.linked === true)
    check('it is one credentialed GET of the existing session report',
      seen.length === 2 && seen[0].url === ORIGIN + '/modulation/session_status' && seen[0].init.credentials === 'include' && !seen[0].init.method,
      seen[0])
    const bad = (status: number, body: unknown) => async () => ({ ok: status < 400, status, json: async () => body })
    check('a refused report is unknown (null), never "not linked"', (await probeBooruLink(bad(503, {}), ORIGIN)) === null)
    check('a report with no matrix part is unknown', (await probeBooruLink(bad(200, { booru: {} }), ORIGIN)) === null)
    check('a body that is not JSON is unknown', (await probeBooruLink(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x') } }), ORIGIN)) === null)
    check('a network failure is unknown, never a throw', (await probeBooruLink(async () => { throw new TypeError('NetworkError') }, ORIGIN)) === null)
    check('only linked === true counts as linked', (await probeBooruLink(bad(200, { matrix: { linked: 'yes' } }), ORIGIN))?.linked === false)
  }

  // --- THE CASE: a dead booru session under a live token ------------------
  {
    fresh()
    const b = booru()
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    // Signed in yesterday: exchanged, memo says ok, cookie set.
    check('setup: the first exchange signs the reader in', (await exchange('live')) === true && b.cookie !== null && b.exchanges === 1)
    // Overnight the gate's sessions vanish (a restart keeps none).
    b.cookie = null
    check('setup: the memo still says ok and sends nothing (the bug)', (await exchange('live')) === true && b.exchanges === 1)
    const reach = await recoverBooruSession('live', probe, exchange)
    check('a dead booru session + a live token -> exactly ONE fresh exchange', b.exchanges === 2, b.exchanges)
    check('and the booru then says this reader is signed in', reach === 'recovered' && b.cookie !== null, { reach, cookie: b.cookie })
    const again = await recoverBooruSession('live', probe, exchange)
    check('asking again while it resolves exchanges nothing', again === 'linked' && b.exchanges === 2, { again, n: b.exchanges })
  }

  // --- Never a loop ------------------------------------------------------
  {
    fresh()
    const b = booru({ keepsCookie: false })
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    const r1 = await recoverBooruSession('live', probe, exchange)
    check('a cookie the browser will not keep: one exchange, then refused', r1 === 'refused' && b.exchanges === 1, { r1, n: b.exchanges })
    const rs = [] as string[]
    for (let i = 0; i < 5; i++) rs.push(await recoverBooruSession('live', probe, exchange))
    check('every later ask in the same episode is refused with NO exchange', rs.every((r) => r === 'refused') && b.exchanges === 1, { rs, n: b.exchanges })
    // The reader signs in top-level; the cookie now resolves; the episode ends.
    b.cookie = 'from-sign-in'
    check('a linked answer closes the episode', (await recoverBooruSession('live', probe, exchange)) === 'linked')
    b.cookie = null
    await recoverBooruSession('live', probe, exchange)
    check('so the NEXT death gets its one exchange again', b.exchanges === 2, b.exchanges)
  }

  // --- A new token in the same episode tries once more ------------------
  // On return from sleep the tab can hold the expired token its refresh is
  // about to replace: the exchange with it is refused, and the refreshed one
  // must not be locked out by that.
  {
    fresh()
    const b = booru({ liveTokens: ['fresh'] })
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    const r1 = await recoverBooruSession('expired', probe, exchange)
    const r2 = await recoverBooruSession('fresh', probe, exchange)
    check('an expired token spends its one exchange, the refreshed one gets its own',
      r1 === 'refused' && r2 === 'recovered' && b.exchanges === 2, { r1, r2, n: b.exchanges })
    await recoverBooruSession('expired', probe, exchange)
    check('and the expired one is not tried again', b.exchanges === 2, b.exchanges)
  }

  // --- A dead Matrix token is not recovered by retrying -------------------
  {
    fresh()
    const b = booru({ liveTokens: [] })
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    const r = await recoverBooruSession('expired', probe, exchange)
    await recoverBooruSession('expired', probe, exchange)
    check('an exchange the gate refuses: refused, once', r === 'refused' && b.exchanges === 1, { r, n: b.exchanges })
    check('no token at all: refused without a request', (await recoverBooruSession(null, probe, exchange)) === 'refused' && b.exchanges === 1)
  }

  // --- Callers at the same moment share one answer -----------------------
  {
    fresh()
    const b = booru()
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    const all = await Promise.all([1, 2, 3, 4].map(() => recoverBooruSession('live', probe, exchange)))
    check('four concurrent asks (mount, frame load, return, refresh): one exchange', b.exchanges === 1, b.exchanges)
    check('and all four hear recovered', all.every((r) => r === 'recovered'), all)
    check('the shared ask is released afterwards', (await recoverBooruSession('live', probe, exchange)) === 'linked' && b.statusReads === 3, b.statusReads)
  }

  // --- The shared throttle: a screen of pictures costs one ask -----------
  {
    fresh()
    const b = booru()
    b.cookie = 'alive'
    let t = 1_000_000
    const now = () => t
    const exchange = (tok: string) => ensureBooruSession(tok, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    const many = await Promise.all(Array.from({ length: 12 }, () => recheckBooruSession('live', probe, { now, exchange })))
    check('twelve not-founds at once: one session read, all linked', b.statusReads === 1 && many.every((r) => r === 'linked'), b.statusReads)
    t += RECHECK_AFTER_MS - 1
    await recheckBooruSession('live', probe, { now, exchange })
    check('answered from the last "linked" until it is RECHECK_AFTER_MS old', b.statusReads === 1, b.statusReads)
    t += 1
    b.cookie = null
    const r = await recheckBooruSession('live', probe, { now, exchange })
    check('then asked again, and a cookie that died meanwhile is replaced once', r === 'recovered' && b.exchanges === 1, { r, n: b.exchanges })
    check('ten seconds is the whole budget', RECHECK_AFTER_MS === 10_000)
    fresh()
    b.cookie = null
    const r2 = await recheckBooruSession('live', probe, { now, exchange })
    const r3 = await recheckBooruSession('live', probe, { now, exchange })
    check('a logout forgets the throttle: the next death is asked about at once',
      r2 === 'recovered' && r3 === 'linked' && b.exchanges === 2, { r2, r3, n: b.exchanges })
  }

  // --- The booru cannot be asked: nothing is done ------------------------
  {
    fresh()
    let n = 0
    const exchange = async () => { n++; return true }
    const r = await recoverBooruSession('live', async () => null, exchange)
    check('an unanswered probe is unknown and exchanges nothing', r === 'unknown' && n === 0, { r, n })
  }

  // --- Logout ends the episode ---------------------------------------------
  {
    fresh()
    const b = booru({ keepsCookie: false })
    const exchange = (t: string) => ensureBooruSession(t, b.fetch, EXCHANGE)
    const probe = () => probeBooruLink(b.fetch, ORIGIN)
    await recoverBooruSession('live', probe, exchange)
    resetBooruSession(); resetBooruRecovery()
    await recoverBooruSession('live', probe, exchange)
    check('after a logout the next sign-in may exchange again', b.exchanges === 2, b.exchanges)
    const ctx = readFileSync(new URL('../src/client/ClientContext.tsx', import.meta.url), 'utf8')
    check('the logout resets the recovery beside the memo', /resetBooruSession\(\)\s*\n\s*resetBooruRecovery\(\)/.test(ctx))
  }

  // --- The frame and the tag store (source: they render React / import the SDK)
  {
    const f = readFileSync(new URL('../src/ui/BooruFrame.tsx', import.meta.url), 'utf8')
    check('the frame asks before its first load, after the exchange',
      /ensureBooruSession\(token\)[\s\S]{0,200}?await recheckBooruSession\(token\)/.test(f))
    check('a refusal before the first load shows the sign-in offer',
      /return reach === 'refused' \? 'failed' : 'ok'/.test(f))
    check('every load of the frame asks again', /onLoad=\{\(\) => \{ void recheck\(\) \}\}/.test(f))
    check('returning to the tab asks again', /useEffect\(\(\) => renewOnReturn\(recheck\), \[recheck\]\)/.test(f))
    check('a recovery, or linked under a stale sign-in offer, reloads the frame signed in',
      /if \(reach === 'recovered' \|\| \(reach === 'linked' && offered\.current\)\) \{\s*\n\s*show\('ok'\)\s*\n\s*setGeneration\(\(g\) => g \+ 1\)/.test(f))
    check('the reloaded frame is the keyed iframe', /<iframe\s*\n\s*key=\{generation\}/.test(f))
    const sess = readFileSync(new URL('../src/client/booruSession.ts', import.meta.url), 'utf8')
    check('the live probe calls fetch bare', /probeBooruLink\(\(url, init\) => fetch\(url, init\), BOORU_ORIGIN\)/.test(sess))

    const store = readFileSync(new URL('../src/client/useMediaTags.ts', import.meta.url), 'utf8')
    const reads = [...store.matchAll(/fetchBooruPool\(postId\)/g)].length
    check('the tag store reads a post only inside readBooruPool (two reads: the first, and the one retry)', reads === 2, reads)
    check('a plain not-found asks whether this browser is still signed in, and retries only on recovered',
      /const live = await withBooruSession\(\(\) => fetchBooruPool\(postId\)\)\s*\n\s*if \(live !== null\) return live\s*\n\s*const reach = await recheckBooruSession\(fetchClient\?\.getAccessToken\(\) \?\? null\)\s*\n\s*return reach === 'recovered' \? withBooruSession\(\(\) => fetchBooruPool\(postId\)\) : null/.test(store))
    check('both pool reads go through it', [...store.matchAll(/readBooruPool\(postId\)/g)].length === 2)
  }

  console.log(failures ? `booruRecovery: ${failures} FAILED` : 'booruRecovery: all ok')
  if (failures) process.exit(1)
}
main()
