// Zero-click booru session (operator ruling 2026-09-06).
//
// The booru mounted in the dead space gates its pictures on a cookie that
// fourier-auth sets, and Technetium's Matrix login never reached it: the user
// had to open a popup and click through MAS consent. tc.41chan.net and
// booru.41chan.net are the same SITE, so a credentialed POST of the Matrix
// access token to the gate's /exchange sets that cookie here, before the
// frame loads. fourier-auth proves the token with Synapse's whoami; nothing
// is trusted as a string.
//
// Memoised per token at module level: the frame mounts and unmounts as rooms
// are selected, and each mount must not cost a round trip. A failed exchange
// is remembered too (the button is the fallback), until the token changes.

import { BOORU_ORIGIN } from './booruUrl'

const BOORU_EXCHANGE_URL =
  (import.meta.env.VITE_BOORU_EXCHANGE_URL as string | undefined) ?? 'https://booru.41chan.net/fourier/exchange'

type FetchLike = (input: string, init: RequestInit) => Promise<{ ok: boolean }>

let memo: { token: string; promise: Promise<boolean> } | null = null

export function ensureBooruSession(token: string | null, fetchImpl: FetchLike = fetch, url = BOORU_EXCHANGE_URL): Promise<boolean> {
  if (!token) return Promise.resolve(false)
  if (memo && memo.token === token) return memo.promise
  const promise = fetchImpl(url, {
    method: 'POST',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  })
    .then((r) => r.ok)
    .catch(() => false)
  memo = { token, promise }
  return promise
}

// For checks and for logout: forget the memo so the next call asks again.
export function resetBooruSession(): void {
  memo = null
}

// The booru's cookie session dies with the token it was exchanged from (five
// minutes, MAS default), and the SDK renews its token only when a request of
// its own is refused. After a sleep, a VPN switch or a dropped network that
// can be minutes after the reader is back: the booru frame is cross-origin, so
// its pictures cannot be retried from here, and every one it asked for in that
// gap was refused. So on return -- the tab shown again, the window focused,
// the network back -- ask whoami at once. A dead token is refused, the SDK
// refreshes it, and persistTokens (tokenRefresher.ts) exchanges the new one
// before the reader clicks anything. A live token costs one whoami, at most
// once a minute.
type Listenable = {
  addEventListener(type: string, fn: () => void): void
  removeEventListener(type: string, fn: () => void): void
}

export const RENEW_ON_RETURN_GAP_MS = 60_000

export function renewOnReturn(
  ask: () => Promise<unknown>,
  {
    win = window as Listenable,
    doc = document as Listenable & { visibilityState: string },
    now = Date.now,
  }: { win?: Listenable; doc?: Listenable & { visibilityState: string }; now?: () => number } = {},
): () => void {
  let last = -Infinity
  const onReturn = () => {
    if (doc.visibilityState !== 'visible') return
    if (now() - last < RENEW_ON_RETURN_GAP_MS) return
    last = now()
    ask().catch(() => {})
  }
  win.addEventListener('focus', onReturn)
  win.addEventListener('online', onReturn)
  doc.addEventListener('visibilitychange', onReturn)
  return () => {
    win.removeEventListener('focus', onReturn)
    win.removeEventListener('online', onReturn)
    doc.removeEventListener('visibilitychange', onReturn)
  }
}

// ---------------------------------------------------------------------------
// A DEAD COOKIE UNDER A LIVE MEMO (2026-12-02). The memo above remembers that
// a token WAS exchanged. It cannot see the cookie die afterwards, and two
// things kill it with no token change: the picture gate's session store keeps
// nothing across a restart, and a sign-out or purge in another tab ends it.
// The booru's own account session usually hid that, because the booru signs
// the reader's account in from the gate's cookie and keeps it signed in on
// its own -- until 2026-12-01, when the booru's sessions were all signed out
// at once by a key rotation. With both gone the reader is a signed-out
// visitor, and the booru answers a members' page with its members-only 404
// (chanbooru MembersOnly), which is its deliberate answer, not a fault.
//
// So Technetium ASKS. modulation/session_status is the booru's existing
// report of what THIS browser's cookies prove (the Manage session card reads
// it too, tokenLife.ts); `matrix.linked` says whether the gate's cookie
// resolves to a Matrix identity. Not linked, while this tab holds a Matrix
// token: forget the memo and exchange again, ONCE per refusal episode and
// token. The episode opens at the first "not linked" and closes only when an
// answer says linked again, so a cookie the browser will not keep (a local
// copy, a blocked cookie) costs one exchange and then the sign-in offer,
// never a loop. A NEW token in the same episode may try once more: the token
// this tab held on return from sleep can be the expired one its refresh is
// about to replace, and tokens change at most every few minutes, so that is
// still bounded. Callers that ask at the same moment share one answer.

export type BooruLink = { linked: boolean }
export type BooruReach =
  | 'linked' // the cookie already resolves: nothing was done
  | 'recovered' // it did not; one fresh exchange, and it resolves now
  | 'refused' // it did not, and the one exchange this episode is spent
  | 'unknown' // the booru could not be asked; nothing was done

let spentOn: string | null = null // the token this episode's exchange was spent on
let inflight: Promise<BooruReach> | null = null

export function recoverBooruSession(
  token: string | null,
  probe: () => Promise<BooruLink | null>,
  exchange: (token: string) => Promise<boolean> = ensureBooruSession,
): Promise<BooruReach> {
  if (!token) return Promise.resolve('refused')
  if (inflight) return inflight
  const run = (async (): Promise<BooruReach> => {
    const seen = await probe()
    if (!seen) return 'unknown'
    if (seen.linked) {
      spentOn = null
      return 'linked'
    }
    if (spentOn === token) return 'refused'
    spentOn = token
    resetBooruSession()
    if (!(await exchange(token))) return 'refused'
    const after = await probe()
    if (after?.linked) {
      spentOn = null
      return 'recovered'
    }
    return 'refused'
  })()
  inflight = run
  // Cleared on either outcome; .then with both arms, never a bare .finally
  // (G-tc04). run itself never rejects unless a probe throws, which the
  // caller hears.
  run.then(() => { inflight = null }, () => { inflight = null })
  return run
}

// For checks and for logout: a new sign-in starts with no episode open.
export function resetBooruRecovery(): void {
  spentOn = null
  inflight = null
  lastLinkedAt = -Infinity
}

// The question is asked from more than one place -- every load of the booru
// frame, every plain not-found from the tag sidecar, every return to the tab
// -- and most of the time the answer is "linked". After such an answer the
// next RECHECK_AFTER_MS of asks are answered from it, so a screen of pictures
// costs the booru one session read, not one per picture.
export const RECHECK_AFTER_MS = 10_000
let lastLinkedAt = -Infinity

export function recheckBooruSession(
  token: string | null,
  probe: () => Promise<BooruLink | null> = liveBooruProbe,
  { now = Date.now, exchange = ensureBooruSession }: { now?: () => number; exchange?: (token: string) => Promise<boolean> } = {},
): Promise<BooruReach> {
  if (now() - lastLinkedAt < RECHECK_AFTER_MS) return Promise.resolve('linked')
  return recoverBooruSession(token, probe, exchange).then((reach) => {
    if (reach === 'linked' || reach === 'recovered') lastLinkedAt = now()
    return reach
  })
}

type StatusFetch = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

// The probe: one credentialed GET of the booru's session report. null when
// the booru could not be asked or did not answer with a report, so a broken
// edge is 'unknown' and never mistaken for a signed-out reader.
export async function probeBooruLink(fetchImpl: StatusFetch, booruOrigin: string): Promise<BooruLink | null> {
  try {
    const r = await fetchImpl(`${booruOrigin}/modulation/session_status`, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    if (!r.ok) return null
    const body = (await r.json()) as { matrix?: { linked?: unknown } } | null
    if (!body || typeof body !== 'object' || !body.matrix || typeof body.matrix !== 'object') return null
    return { linked: body.matrix.linked === true }
  } catch {
    return null
  }
}

// The live probe: the browser's fetch, called bare (draft-52: it refuses any
// other `this`), against the booru this build talks to.
export function liveBooruProbe(): Promise<BooruLink | null> {
  return probeBooruLink((url, init) => fetch(url, init), BOORU_ORIGIN)
}
