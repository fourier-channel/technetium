// Waiting for a server that could not be reached, instead of ending the
// session (Finding D; coordinator ruling, post 5054).
//
// A stored session whose resume could not run used to end as a failed resume:
// the record was cleared, the sign-in page came up, and signing in again made
// a NEW device. So every page load, reload, new tab or "Use it here" that
// STARTED while the server or its edge was down cost the user a device, and
// with it any room keys only that device held. Tabs already running across an
// outage were never affected: the SDK retries their sync on its own.
//
// The ruling agrees with the 2026-09-07 one in sessionEnd.ts -- a refusal ends
// the session, an outage does not:
//  - keep the stored sign-in, the device and the sync cache;
//  - say the server could not be reached, with Try again, and Log out;
//  - retry by itself with a growing wait capped at a minute, and once when the
//    browser comes back online; no sync loop runs while waiting;
//  - a refusal found on any retry still ends as revoked.
//
// The device lock is given back while waiting (ClientContext pauseForServer):
// each try takes it afresh, so two tabs waiting on one device cannot both
// resume -- the second to try finds it busy and shows the busy screen.
//
// Pure: no SDK, no DOM, timers and the online event injected, so the check
// suite drives it with fakes (checks/resumeWait.check.ts).

export const RESUME_WAIT_FIRST_MS = 2_000
export const RESUME_WAIT_CAP_MS = 60_000

// The wait before try number `attempt` (0 first): doubling from the first
// wait, never past the cap. Nonsense in, the first wait out.
export function resumeWaitMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt <= 0) {
    return attempt === Number.POSITIVE_INFINITY ? RESUME_WAIT_CAP_MS : RESUME_WAIT_FIRST_MS
  }
  // 2^6 * 2 s already passes a minute; past that the exponent only overflows.
  const n = Math.min(Math.floor(attempt), 16)
  return Math.min(RESUME_WAIT_CAP_MS, RESUME_WAIT_FIRST_MS * 2 ** n)
}

// What a failed resume means. The SDK refreshes an expired access token on
// the way, so by the time an error gets here the refresh has been tried and
// the SDK has decided (matrix-js-sdk 41.6.0 http-api/fetch.js, refresh.js):
// M_UNKNOWN_TOKEN reaches the caller only when the session is over -- the
// sign-in server refused the refresh, there was no refresh token, or the
// homeserver disowned a live token. That is a revoke. Anything else -- no
// network, the edge answering 5xx, a refresh that could not run, a first sync
// that never came, even a failure in this browser -- leaves a session that may
// be fine, and it is waited on, never ended. Matched on the errcode alone, not
// the SDK's classes, so this module loads without the SDK.
export function resumeFailureOutcome(err: unknown): 'revoked' | 'wait' {
  const code = typeof err === 'object' && err !== null ? (err as { errcode?: unknown }).errcode : undefined
  return code === 'M_UNKNOWN_TOKEN' ? 'revoked' : 'wait'
}

// Whether the failure was the server, or the way to it, not answering --
// which is what the waiting screen says. Anything else is still waited on,
// but said as itself: "could not be reached" over a fault in this browser
// would send the user looking at their network for nothing.
const UNREACHABLE_NAMES = new Set([
  'ConnectionError', // matrix-js-sdk: the fetch itself failed
  'TokenRefreshError', // matrix-js-sdk: the refresh could not run
  'AbortError', // a request timed out
  'TimeoutError',
  'FirstSyncFailed', // firstSync.ts: the SDK gave up on the first sync
])
export function serverUnreachable(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  if (err instanceof TypeError) return true // fetch() rejects with a TypeError on a network failure
  const e = err as { name?: unknown; httpStatus?: unknown }
  if (typeof e.name === 'string' && UNREACHABLE_NAMES.has(e.name)) return true
  return typeof e.httpStatus === 'number' && (e.httpStatus >= 500 || e.httpStatus === 429)
}

// The waiting screen's words (ui/ServerWait.tsx). One place, so the check and
// the screen cannot say different things.
export function serverWaitCopy(unreachable: boolean, detail: string): { title: string; body: string } {
  return unreachable
    ? {
        title: 'The server could not be reached',
        body: 'You are still signed in on this device, and nothing here was lost. Technetium tries again by itself, and at once when this browser is back online.',
      }
    : {
        title: 'Technetium could not start here',
        body: `Something in this browser stopped it (${detail}). You are still signed in on this device, and nothing here was lost. Technetium tries again by itself.`,
      }
}

// What the waiting screen shows. `nextAt` is when the next try runs (epoch
// ms), null while one runs; `attempts` counts the tries that failed.
export interface ServerWaitState {
  unreachable: boolean
  detail: string
  attempts: number
  trying: boolean
  nextAt: number | null
}

export type ResumeAttemptResult = 'done' | 'wait'

export interface ResumeWaiterDeps {
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  // Subscribe to the browser coming back online; returns the unsubscribe.
  onOnline: (fn: () => void) => () => void
  // One try. 'done' ends the waiting whatever happened (resumed, revoked,
  // another tab has the device); 'wait' schedules the next try.
  attempt: () => Promise<ResumeAttemptResult>
  // The next try is `ms` away (for the screen to say when).
  onSchedule?: (ms: number) => void
  // A try is running now (for the screen to say so).
  onTrying?: () => void
  // A try threw, which `attempt` should never do: reported, then waited on
  // like any failure (G-tc05).
  onError?: (err: unknown) => void
}

export interface ResumeWaiter {
  // Try now (the Try again button). Nothing if a try is already running.
  tryNow: () => void
  // Stop for good: every timer and listener goes.
  stop: () => void
}

// The first try is a wait away: the one that failed has just run.
export function startResumeWaiter(deps: ResumeWaiterDeps): ResumeWaiter {
  let stopped = false
  let running = false
  let failures = 0
  let timer: unknown = null
  let unlisten: (() => void) | null = null

  const clear = () => {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
  }
  const stop = () => {
    stopped = true
    clear()
    unlisten?.()
    unlisten = null
  }
  const schedule = () => {
    const ms = resumeWaitMs(failures)
    timer = deps.setTimer(() => { timer = null; fire() }, ms)
    deps.onSchedule?.(ms)
  }
  const fire = () => {
    // One try at a time, ever: an online event or a click during a try is
    // already being answered by it.
    if (stopped || running) return
    clear()
    running = true
    deps.onTrying?.()
    deps.attempt().then(
      (r) => r,
      (err: unknown) => { deps.onError?.(err); return 'wait' as const },
    ).then((r) => {
      running = false
      if (stopped) return
      if (r === 'done') { stop(); return }
      failures++
      schedule()
    })
  }

  unlisten = deps.onOnline(fire)
  schedule()
  return { tryNow: fire, stop }
}
