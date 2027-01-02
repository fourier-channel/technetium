// Checks for waiting on a server that could not be reached (Finding D).
//
// Until this, a stored session whose resume could not run -- the server or
// its edge unreachable, a refresh that could not complete -- ended as
// 'resume_failed': the record was cleared, the next screen was the sign-in
// page, and signing in again made a NEW device. Every page load, reload, new
// tab or "Use it here" that started during an outage cost the user a device
// and, with it, the keys only that device held.
//
// The ruling (coordinator, post 5054, agreeing with the 2026-09-07 one in
// sessionEnd.ts: a refusal ends the session, an outage does not): keep the
// stored sign-in, the device and the sync cache; say the server could not be
// reached, with Try again and Log out; retry by itself with a growing wait
// capped at a minute, plus once when the browser comes back online; no sync
// loop runs while waiting; a refusal found on any retry still ends as revoked.
//
// What is proven here: the wait's schedule, that retries never overlap, that
// every way out stops every timer and listener, and the classifier that tells
// a refusal from an outage. The wiring into ClientContext is read from source,
// which proves the shape and not the behaviour in a browser.
import {
  RESUME_WAIT_CAP_MS,
  RESUME_WAIT_FIRST_MS,
  resumeFailureOutcome,
  resumeWaitMs,
  serverUnreachable,
  startResumeWaiter,
  type ResumeAttemptResult,
} from '../src/client/resumeWait.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// ---------------------------------------------------------------- schedule
check('the first wait is short', RESUME_WAIT_FIRST_MS > 0 && RESUME_WAIT_FIRST_MS <= 5_000, RESUME_WAIT_FIRST_MS)
check('the cap is a minute (post 5054)', RESUME_WAIT_CAP_MS === 60_000, RESUME_WAIT_CAP_MS)
check('attempt 0 waits the first wait', resumeWaitMs(0) === RESUME_WAIT_FIRST_MS)
{
  const seq = Array.from({ length: 40 }, (_, i) => resumeWaitMs(i))
  check('the wait grows', seq[1] > seq[0] && seq[2] > seq[1], seq.slice(0, 4))
  check('and never shrinks', seq.every((v, i) => i === 0 || v >= seq[i - 1]), seq)
  check('and never passes the cap', seq.every((v) => v <= RESUME_WAIT_CAP_MS), seq)
  check('and reaches it', seq[seq.length - 1] === RESUME_WAIT_CAP_MS, seq[seq.length - 1])
}
check('a nonsense attempt number waits the first wait',
  resumeWaitMs(-3) === RESUME_WAIT_FIRST_MS && resumeWaitMs(Number.NaN) === RESUME_WAIT_FIRST_MS)
check('a huge attempt number is the cap, not Infinity or NaN', resumeWaitMs(1e9) === RESUME_WAIT_CAP_MS)

// ---------------------------------------------------------------- waiter
// Fake timers and a fake online source: nothing here waits on a real clock.
function harness() {
  let nextId = 1
  const timers = new Map<number, { fn: () => void; ms: number }>()
  const online = new Set<() => void>()
  const scheduled: number[] = []
  const errors: unknown[] = []
  let attempts = 0
  let running = 0
  let maxRunning = 0
  // Each attempt is resolved by the test, so overlap can be provoked.
  const pending: Array<(r: ResumeAttemptResult) => void> = []
  const rejecters: Array<(e: unknown) => void> = []
  const waiter = startResumeWaiter({
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id },
    clearTimer: (id) => { timers.delete(id as number) },
    onOnline: (fn) => { online.add(fn); return () => { online.delete(fn) } },
    attempt: () => {
      attempts++
      running++
      maxRunning = Math.max(maxRunning, running)
      return new Promise<ResumeAttemptResult>((resolve, reject) => {
        pending.push((r) => { running--; resolve(r) })
        rejecters.push((e) => { running--; reject(e) })
      })
    },
    onSchedule: (ms) => { scheduled.push(ms) },
    onError: (err) => { errors.push(err) },
  })
  const fireTimer = () => {
    const [id, t] = [...timers.entries()][0] ?? []
    if (id === undefined || !t) return false
    timers.delete(id)
    t.fn()
    return true
  }
  const goOnline = () => { for (const f of [...online]) f() }
  const settle = async (r: ResumeAttemptResult) => { pending.shift()?.(r); rejecters.shift(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
  const fail = async (e: unknown) => { rejecters.shift()?.(e); pending.shift(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
  return { waiter, timers, online, scheduled, errors, fireTimer, goOnline, settle, fail, get attempts() { return attempts }, get maxRunning() { return maxRunning } }
}

{
  const h = harness()
  check('starting schedules one retry and tries nothing yet', h.timers.size === 1 && h.attempts === 0)
  check('the first retry waits the first wait', [...h.timers.values()][0]?.ms === RESUME_WAIT_FIRST_MS)
  check('and the browser coming online is listened for', h.online.size === 1)
  check('and the schedule is said (for the screen)', h.scheduled[0] === RESUME_WAIT_FIRST_MS, h.scheduled)
  h.fireTimer()
  check('the timer tries once', h.attempts === 1 && h.timers.size === 0)
  await h.settle('wait')
  check('a failed try schedules the next, longer wait', h.timers.size === 1 && [...h.timers.values()][0]!.ms === resumeWaitMs(1), [...h.timers.values()])
  h.goOnline()
  check('coming online tries at once, and the pending timer is dropped', h.attempts === 2 && h.timers.size === 0)
  h.goOnline()
  h.waiter.tryNow()
  check('a second online, or Try again, while a try runs starts nothing', h.attempts === 2 && h.maxRunning === 1, { attempts: h.attempts, maxRunning: h.maxRunning })
  await h.settle('wait')
  check('the wait keeps growing after an online try', [...h.timers.values()][0]?.ms === resumeWaitMs(2))
  h.waiter.tryNow()
  check('Try again tries at once', h.attempts === 3 && h.timers.size === 0)
  await h.settle('done')
  check('a try that settles it stops everything: no timer', h.timers.size === 0)
  check('and no online listener', h.online.size === 0)
  h.goOnline(); h.waiter.tryNow()
  check('and nothing tries after', h.attempts === 3)
}

{
  const h = harness()
  for (let i = 0; i < 12; i++) { h.fireTimer(); await h.settle('wait') }
  check('many failures wait the cap, no longer', [...h.timers.values()][0]?.ms === RESUME_WAIT_CAP_MS, [...h.timers.values()])
  h.waiter.stop()
  check('stop drops the timer and the listener', h.timers.size === 0 && h.online.size === 0)
  const before = h.attempts
  h.goOnline(); h.waiter.tryNow()
  check('and nothing tries after a stop', h.attempts === before)
}

{
  const h = harness()
  h.fireTimer()
  h.waiter.stop()
  await h.settle('wait')
  check('a stop during a try: its answer schedules nothing', h.timers.size === 0 && h.online.size === 0)
}

{
  const h = harness()
  h.fireTimer()
  await h.fail(new Error('boom'))
  check('a try that throws is reported', h.errors.length === 1, h.errors)
  check('and waits like any other failure', h.timers.size === 1 && h.attempts === 1)
}

// ---------------------------------------------------------------- classifier
// Shapes as matrix-js-sdk 41.6.0 throws them; the check may not load the SDK.
const matrixError = (errcode: string, httpStatus: number) =>
  Object.assign(new Error(errcode), { name: 'M_ERROR', errcode, httpStatus, data: { errcode } })
const named = (name: string, message = name) => { const e = new Error(message); Object.defineProperty(e, 'name', { value: name }); return e }

check('a refusal (M_UNKNOWN_TOKEN, rethrown by the SDK after the refresh) is revoked',
  resumeFailureOutcome(matrixError('M_UNKNOWN_TOKEN', 401)) === 'revoked')
for (const [label, err] of [
  ['a connection error', named('ConnectionError', 'fetch failed')],
  ['a refresh that could not run', named('TokenRefreshError', 'fetch failed')],
  ['a network TypeError', new TypeError('NetworkError when attempting to fetch resource.')],
  ['a timeout', named('AbortError', 'timed out')],
  ['a 502 from the edge', Object.assign(new Error('502'), { httpStatus: 502 })],
  ['a 500 from the server', matrixError('M_UNKNOWN', 500)],
  ['a rate limit', matrixError('M_LIMIT_EXCEEDED', 429)],
  ['a first sync that failed', named('FirstSyncFailed', 'Sync failed')],
  ['a 401 without the errcode', Object.assign(new Error('401'), { httpStatus: 401 })],
  ['a local failure', new Error('IndexedDB open failed')],
  ['null', null],
  ['a string that looks like the errcode', 'M_UNKNOWN_TOKEN'],
] as const) {
  check(`${label} waits, never ends the session`, resumeFailureOutcome(err) === 'wait', err)
}
for (const [label, err] of [
  ['a connection error', named('ConnectionError', 'fetch failed')],
  ['a refresh that could not run', named('TokenRefreshError', 'fetch failed')],
  ['a network TypeError', new TypeError('NetworkError when attempting to fetch resource.')],
  ['a timeout (AbortError)', named('AbortError')],
  ['a timeout (TimeoutError)', named('TimeoutError')],
  ['a 502 from the edge', Object.assign(new Error('502'), { httpStatus: 502 })],
  ['a rate limit', matrixError('M_LIMIT_EXCEEDED', 429)],
  ['a first sync that failed', named('FirstSyncFailed', 'Sync failed')],
] as const) {
  check(`${label} is said as "could not be reached"`, serverUnreachable(err) === true, err)
}
for (const [label, err] of [
  ['a local failure', new Error('IndexedDB open failed')],
  ['a 403 from the server', matrixError('M_FORBIDDEN', 403)],
  ['null', null],
] as const) {
  check(`${label} is not said as "could not be reached"`, serverUnreachable(err) === false, err)
}

// ---------------------------------------------------------------- wiring
{
  const { readFileSync } = await import('node:fs')
  const ctx = readFileSync(new URL('../src/client/ClientContext.tsx', import.meta.url), 'utf8')
  const slice = (start: string, len = 5000) => { const i = ctx.indexOf(start); return i < 0 ? '' : ctx.slice(i, i + len) }
  const once = slice('async function resumeOnce(')
  const onceBody = once.slice(0, once.indexOf('\n  }\n'))
  check('the resume path exists as one try (resumeOnce)', onceBody.length > 0)
  check('a refusal found on a try ends as revoked',
    /resumeFailureOutcome\(err\) === 'revoked'/.test(onceBody) && /endSession\('revoked'\)/.test(onceBody))
  check('and nothing on the resume path ends as the retired resume_failed', !/resume_failed/.test(ctx))
  check('a try that must wait pauses, it does not end the session', /pauseForServer\(/.test(onceBody))
  const pause = slice('const pauseForServer = ')
  const pauseBody = pause.slice(0, pause.indexOf('\n  }\n'))
  check('the pause stops the sync loop', /clientRef\.current\?\.stopClient\(\)/.test(pauseBody))
  check('and frees the device for the next try', /lockRef\.current\?\.release\(\)/.test(pauseBody))
  check('and keeps the stored sign-in and the sync cache',
    pauseBody.length > 0 && !/clearSession\(|deleteSyncStore\(|endSession\(/.test(pauseBody), pauseBody)
  check('and says so', /setStatus\('unreachable'\)/.test(pauseBody))
  check('a session ended while the try ran is not waited on', /if \(!loadSession\(\)\) return 'done'/.test(onceBody))
  const end = slice('function endSession(')
  check('every end stops the waiting', /stopWaiting\(\)/.test(end.slice(0, 1500)))
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  check('the waiting status gets its screen', /status === 'unreachable'/.test(app) && /<ServerWait/.test(app))
  const screen = readFileSync(new URL('../src/ui/ServerWait.tsx', import.meta.url), 'utf8')
  check('the screen offers Try again', /retryResume/.test(screen))
  check('and Log out', /logout\(\)/.test(screen))
}

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nall ok')
