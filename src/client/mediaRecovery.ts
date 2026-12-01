// When a picture that failed may try once more by itself, and when the media
// gate is back (tc-media-retry, 2026-12-01).
//
// A picture that fails during a gate outage (the gate restarting answers 502
// for a minute) used to settle on its failure card after AuthedImage's ~12 s
// of retries and stay there until the reader clicked "Try again" or reloaded.
// This module decides two things so that does not happen, and so that what
// replaces it is bounded:
//
//   1. WHEN THE GATE IS BACK. One recovery stream for the whole page, never
//      one per picture. A transient failure (no answer, 5xx, 429) arms a
//      single probe of the last URL that failed, on a fixed schedule
//      (30 s, 1, 2, 4, 8 min) and then stops. Any answer that is not
//      transient -- the probe's, or a real picture loading -- is evidence the
//      gate is answering again, and bumps one generation counter.
//   2. WHO HEALS. A failure card whose status could change heals at most
//      ONCE, when the generation moves past the one it failed at. A heal that
//      fails again leaves the card up, visible, with its "Try again"
//      (fail-loudly-no-fallbacks). A status that will say the same thing next
//      time (404, 410, 413, 451, 400) never heals.
//
// And how often the token is renewed for a refusal: `renewAgain` below. A
// refusal (401, 403) renews the token at most once per burst -- shared by
// every picture in it -- but no longer once per token FOREVER: a renewal that
// ran during an auth outage and changed nothing used to be remembered for the
// rest of that token's life, so every later refusal with it skipped the
// renewal that would now have worked.
//
// Pure: no DOM, no React, no SDK. Timers and the probe are injected so
// checks/mediaRecovery.check.ts can drive the clock.

/** No answer, a server error, or "slow down": the gate may say otherwise soon. */
export function transientStatus(status: number | null): boolean {
  return status === null || status === 429 || (status >= 500 && status <= 599)
}

/** The gate refused the token. A fresh token may change the answer. */
export function refusalStatus(status: number | null): boolean {
  return status === 401 || status === 403
}

/** Whether a failure card with this status may heal once by itself. A 403 is
 *  included: a token that died is answered 403 by the gate, and the heal goes
 *  through the same once-per-burst renewal; a 403 that persists after it stays
 *  up, closed, for good. */
export function healableStatus(status: number | null): boolean {
  return transientStatus(status) || refusalStatus(status)
}

/** Waits before each probe, from the failure that armed it. Five probes over
 *  about a quarter of an hour, then the stream stops until a new failure. */
export const PROBE_DELAYS_MS: readonly number[] = [30_000, 60_000, 120_000, 240_000, 480_000]

/** A renewal for the same token is asked again only once the last one settled
 *  this long ago: the length of one refusal burst. */
export const RENEW_AGAIN_MS = 30_000

export interface Renewal {
  token: string
  /** When the renewal finished, or null while it is still running. */
  settledAt: number | null
}

/** Whether a refusal with `token` at `now` starts a NEW renewal, rather than
 *  sharing the one in `prev`. */
export function renewAgain(prev: Renewal | null, token: string, now: number): boolean {
  if (!prev || prev.token !== token) return true
  if (prev.settledAt === null) return false
  return now - prev.settledAt >= RENEW_AGAIN_MS
}

export interface RecoveryTimers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** One probe: the status the gate answered, or null when nothing answered. */
export type Probe = () => Promise<number | null>

export interface MediaRecovery {
  /** The status of a media request's final answer, with a probe that repeats
   *  it. Call for every answer: success, failure, or null for none. */
  noteAnswer(status: number | null, probe?: Probe): void
  /** The browser is back online: probe now instead of at the next step. */
  nudge(): void
  /** How many recoveries have happened. A card remembers the value it failed
   *  at and heals once this has moved past it. */
  generation(): number
  subscribe(listener: () => void): () => void
  /** For checks: is a probe armed, and at which step. */
  state(): { failed: boolean; armed: boolean; step: number }
}

export function createMediaRecovery(
  timers: RecoveryTimers,
  delays: readonly number[] = PROBE_DELAYS_MS,
): MediaRecovery {
  let gen = 0
  let failed = false
  let probe: Probe | null = null
  let step = 0
  let timer: unknown = undefined
  let probing = false
  const listeners = new Set<() => void>()

  const stop = () => {
    if (timer !== undefined) timers.clearTimeout(timer)
    timer = undefined
    probe = null
    step = 0
  }

  const recovered = () => {
    failed = false
    stop()
    gen += 1
    for (const l of [...listeners]) l()
  }

  const schedule = () => {
    if (timer !== undefined || probing || !probe) return
    if (step >= delays.length) {
      // Spent. The stream stops; a later failure re-arms it from the start,
      // and a picture loading anywhere still counts as recovery.
      probe = null
      step = 0
      return
    }
    timer = timers.setTimeout(fire, delays[step])
  }

  const fire = () => {
    timer = undefined
    const p = probe
    if (!p) return
    probing = true
    step += 1
    p().then(
      (status) => settle(status),
      () => settle(null),
    )
  }

  const settle = (status: number | null) => {
    probing = false
    // Any answer that is not transient means the gate is answering again --
    // even a refusal or a 404 for this one URL. The cards heal through their
    // own requests, which renew a refused token themselves.
    if (!transientStatus(status)) {
      recovered()
      return
    }
    schedule()
  }

  return {
    noteAnswer(status, p) {
      if (status !== null && status >= 200 && status <= 299) {
        if (failed) recovered()
        return
      }
      if (refusalStatus(status)) {
        failed = true
        return
      }
      if (transientStatus(status)) {
        failed = true
        if (p) probe = p // the latest URL that failed is the one asked
        schedule()
      }
      // Anything else (404, 410, ...) is neither an outage nor a recovery.
    },
    nudge() {
      if (!probe || probing) return
      if (timer !== undefined) timers.clearTimeout(timer)
      timer = undefined
      fire()
    },
    generation: () => gen,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    state: () => ({ failed, armed: probe !== null, step }),
  }
}
