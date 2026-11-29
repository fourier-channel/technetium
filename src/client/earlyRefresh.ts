// When to refresh the Matrix access token EARLY (Developer ruling 2026-11-29,
// media-gate amber, part a): the booru's media gate holds a session minted from
// Technetium's access token (the /exchange in booruSession.ts), with no refresh
// token of its own and a life of five minutes from the exchange. Left to the
// SDK, the token is renewed only once a request is REFUSED with it, or at the
// first request inside its last half second -- so every open Technetium let its
// booru session run past its token for a while, and each picture asked for in
// that gap was an expired-token call. Refreshing ahead of the lapse, and
// exchanging the new token at once (persistTokens), closes that gap while the
// client is open. A closed or sleeping Technetium cannot; the gate's own
// counting (fourier-auth, part b) covers that.
//
// THE RACE THIS MUST NOT LOSE. MAS rotates refresh tokens: each is good for one
// use. The refresh is therefore always the SDK's own (earlyRefreshWatch.ts asks
// the SDK's TokenRefresher, which shares one in-flight refresh between every
// caller), never a second one beside it. And the SDK logs the user out when a
// request is refused while the token it was sent with still had 60 s or more
// to live (matrix-js-sdk REFRESH_ON_ERROR_IF_TOKEN_EXPIRES_WITHIN_MS): it reads
// that as "something else is wrong". A request sent with the old token and
// refused after our early refresh lands in exactly that test, so every refresh
// scheduled here happens with LESS than that left: the lead is 45 s, and a
// short-lived token is refreshed at half its life, never earlier.
// checks/earlyRefresh.check.ts reads the SDK's constant and holds the margin.
//
// Pure: numbers in, numbers out. Loaded by checks/earlyRefresh.check.ts.

// How long before the token's death to refresh it. Below the SDK's 60 s
// logout test by a margin a late timer or a skewed clock cannot eat.
export const EARLY_REFRESH_LEAD_MS = 45_000

// matrix-js-sdk 41.6.0, http-api/refresh.ts. Mirrored here so the margin is
// arithmetic; the check reads the SDK source and fails when they part.
export const SDK_REFUSED_LOGOUT_WINDOW_MS = 60_000

// A refresh that failed for a passing reason (network, MAS briefly down) is
// tried again this soon, while the token still lives.
export const EARLY_REFRESH_RETRY_MS = 10_000

// setTimeout's ceiling; a longer delay fires at once in every browser.
export const MAX_TIMER_MS = 2 ** 31 - 1

// Milliseconds from `now` until the early refresh of a token that dies at
// `expiresAt`, or null when its death is unknown (the server stated no
// expiry: then the SDK's refresh-when-refused is all there is).
//
// A token with more than twice the lead to live is refreshed `lead` before its
// end; a shorter one at half of what is left, so the timer never fires sooner
// than half a life (no refresh loop on a short-lived token) and never with more
// than `lead` still to go. A dead token: at once.
export function refreshDelay(
  expiresAt: number | undefined | null,
  now: number,
  lead: number = EARLY_REFRESH_LEAD_MS,
): number | null {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || !Number.isFinite(now)) return null
  const life = expiresAt - now
  if (life <= 0) return 0
  return Math.min(MAX_TIMER_MS, Math.max(life - lead, life / 2))
}

// After a refresh that failed for a passing reason: when to try again, or null
// to stop (the token dies before a retry would land, and the SDK's own
// refresh-when-refused takes over from there).
export function retryDelay(expiresAt: number | undefined | null, now: number): number | null {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || !Number.isFinite(now)) return null
  return now + EARLY_REFRESH_RETRY_MS < expiresAt ? EARLY_REFRESH_RETRY_MS : null
}

// When the access token handed over at SIGN-IN dies, in epoch ms, or undefined
// when the server stated no life. The SDK's completeAuthorizationCodeGrant
// does not pass MAS's `expires_in` through: it rebuilds the token response
// from oidc-client-ts's, which keeps only `expires_at`, in epoch SECONDS
// (matrix-js-sdk oidc/authorize.ts normalizeBearerTokenResponseTokenType).
// Reading `expires_in` alone left every fresh sign-in with no known expiry, so
// nothing was scheduled until the first refusal (Firefox proof, 2026-11-29).
// `expires_in` still wins where a response carries it: it is the server's own
// word, counted from when we asked.
export function signInExpiry(
  tokenResponse: { expires_in?: unknown; expires_at?: unknown },
  issuedAt: number,
): number | undefined {
  const inSecs = tokenResponse.expires_in
  if (typeof inSecs === 'number' && Number.isFinite(inSecs) && inSecs > 0) return issuedAt + inSecs * 1000
  const atSecs = tokenResponse.expires_at
  if (typeof atSecs === 'number' && Number.isFinite(atSecs) && atSecs > 0) return atSecs * 1000
  return undefined
}
