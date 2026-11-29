import type { MatrixClient } from 'matrix-js-sdk'
import { refreshDelay, retryDelay } from './earlyRefresh'
import type { TrackedTokenRefresh } from './tokenRefresher'
import { reportAlways, reportIgnored } from './report'

// Refreshes the access token ahead of its death, so the booru session minted
// from it is renewed before it lapses (earlyRefresh.ts says why, and why the
// timing is what it is). The decision is earlyRefresh.ts; this only arms a timer
// and asks the SDK.
//
// ONE REFRESH, THE SDK'S. The timer asks the SDK's own TokenRefresher, the
// object every request already passes through: it holds one refresh in flight
// and every caller (a refused request, its own last-half-second check, this)
// shares it, so a rotating MAS refresh token is never spent twice. Another tab
// cannot refresh beside this one: the device lock (deviceLock.ts) lets one tab
// run a client per device. The new token reaches the booru the way every
// refresh does, through persistTokens -> ensureBooruSession.
//
// SDK INTERNALS: `client.http.tokenRefresher` is private in matrix-js-sdk
// 41.6.0. Its absence is reported loudly and the client carries on exactly as
// before this existed (refresh when refused). checks/earlyRefresh.check.ts reads
// the SDK source for the shape; re-verify before any SDK bump.

interface RefreshSnapshot {
  accessToken: string
  refreshToken?: string
  expiry?: Date
}
interface SdkTokenRefresher {
  handleUnknownToken(snapshot: RefreshSnapshot, attempt: number): Promise<string>
}

function sdkRefresher(client: MatrixClient): SdkTokenRefresher | null {
  const r = (client.http as unknown as { tokenRefresher?: unknown }).tokenRefresher
  return r && typeof (r as SdkTokenRefresher).handleUnknownToken === 'function' ? (r as SdkTokenRefresher) : null
}

// `isCurrent` answers whether `client` is still this tab's client. Once it is
// not (signed out, the device taken by another tab, a start abandoned), the
// watch ends at its next tick and never refreshes again: a refresh from a
// client nobody runs would spend the refresh token the live one holds.
export function watchTokenLife(
  client: MatrixClient,
  refresh: TrackedTokenRefresh,
  initialExpiresAt: number | undefined,
  isCurrent: () => boolean,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let expiresAt: number | undefined
  let stopped = false

  const stop = () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    unsubscribe()
  }

  const arm = (delay: number | null) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (stopped || delay === null) return
    timer = setTimeout(() => { timer = undefined; void fire() }, delay)
  }

  const fire = async () => {
    if (stopped) return
    if (!isCurrent()) { stop(); return }
    const sdk = sdkRefresher(client)
    const accessToken = client.getAccessToken()
    if (!sdk || !accessToken) {
      reportIgnored('early token refresh',
        new Error('matrix-js-sdk no longer exposes http.tokenRefresher.handleUnknownToken, so the token is renewed only when refused and the booru session lapses before it. ' +
          'Re-read node_modules/matrix-js-sdk/src/http-api/refresh.ts and fetch.ts and update client/earlyRefreshWatch.ts'))
      stop()
      return
    }
    let outcome: string
    try {
      // No expiry in the snapshot: the SDK's "refused with time left, so log
      // out" test does not apply to a refresh nobody was refused for. The same
      // access token as the SDK holds: it joins a refresh already in flight
      // rather than starting a second. Attempt 0: no backoff sleep.
      outcome = await sdk.handleUnknownToken(
        { accessToken, refreshToken: client.getRefreshToken() ?? undefined, expiry: undefined }, 0)
    } catch (err) {
      outcome = 'failure'
      reportAlways('early token refresh', err)
    }
    if (stopped) return
    if (outcome === 'success') return // the refresh hook below re-arms
    if (outcome === 'logout') {
      // MAS refused the refresh token. The SDK signs out at the next refused
      // request; this stops asking.
      reportAlways('early token refresh', new Error('MAS refused the refresh token; the next refused request signs this session out. Sign in again'))
      stop()
      return
    }
    reportAlways('early token refresh', new Error('could not reach MAS to renew the token; retrying while it lives, then the next refused request renews it'))
    arm(retryDelay(expiresAt, Date.now()))
  }

  // Every refresh -- this watch's, a refused request's, the SDK's own -- comes
  // through the one refresh function, so its new expiry re-arms the timer.
  const unsubscribe = refresh.onRefreshed((expiry) => {
    expiresAt = expiry?.getTime()
    arm(refreshDelay(expiresAt, Date.now()))
  })

  expiresAt = initialExpiresAt
  arm(refreshDelay(expiresAt, Date.now()))
  return stop
}
