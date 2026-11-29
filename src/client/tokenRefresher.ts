import { OidcTokenRefresher } from 'matrix-js-sdk'
import type { TokenRefreshFunction } from 'matrix-js-sdk'
import type { IdTokenClaims } from 'oidc-client-ts'
import { ensureBooruSession } from './booruSession'
import { loadSession, saveSession } from './session'
import { persistVerdict } from './sessionIdentity'
import { reportIgnored } from './report'

// Wraps the SDK's OidcTokenRefresher so that whenever the access token is
// refreshed against MAS, the new tokens are written back into our stored
// session. This keeps the persisted session current, so the NEXT reload also
// resumes with a valid token rather than a stale one.
//
// It writes ONLY into a record that names its own device. The record is shared
// by every tab of this origin, and a tab left open on an older login refreshes
// on its own clock: without this guard it stamped its tokens over a newer
// login's record, and the newer tab resumed as one device carrying another's
// token. See sessionIdentity.ts for what that broke.
class PersistingOidcTokenRefresher extends OidcTokenRefresher {
  private readonly ownDeviceId: string

  constructor(
    issuer: string,
    clientId: string,
    redirectUri: string,
    ownDeviceId: string,
    idTokenClaims: IdTokenClaims,
  ) {
    super(issuer, clientId, redirectUri, ownDeviceId, idTokenClaims)
    this.ownDeviceId = ownDeviceId
  }

  // `expiry` is the SDK's own reading of the server's expires_in, counted
  // from when the refresh request was sent (OidcTokenRefresher.getNewTokens);
  // the base class declares only the two tokens, but hands this the whole
  // object it built.
  protected async persistTokens(tokens: {
    accessToken: string
    refreshToken?: string
    expiry?: Date
  }): Promise<void> {
    const s = loadSession()
    const verdict = persistVerdict(s, this.ownDeviceId)
    if (verdict !== 'persist' || !s) {
      if (verdict === 'foreign-device') {
        reportIgnored(
          'token refresh: stored session belongs to another device',
          new Error(`stored ${s?.deviceId} refresher ${this.ownDeviceId}`),
        )
      }
      return
    }
    saveSession({
      ...s,
      accessToken: tokens.accessToken,
      // MAS may or may not rotate the refresh token; keep the old one if absent.
      refreshToken: tokens.refreshToken ?? s.refreshToken,
      // Manage session's clock (session.ts). An expiry the server did not
      // state is dropped rather than carried over from the previous token.
      accessTokenExpiresAt: tokens.expiry ? tokens.expiry.getTime() : undefined,
      refreshTokenIssuedAt: tokens.refreshToken && tokens.refreshToken !== s.refreshToken ? Date.now() : s.refreshTokenIssuedAt,
    })
    console.log('Token refreshed and session updated')
    // The booru's cookie was minted from the PREVIOUS access token (zero-click
    // exchange) and the gate has no refresh token for it, so from here on it
    // would refuse Matrix pictures in the booru frame until the frame
    // happened to remount. Trade the new token for a new cookie at once.
    // Memoised per token, so this costs one exchange per refresh.
    void ensureBooruSession(tokens.accessToken)
  }
}

export interface RefresherParams {
  issuer: string
  clientId: string
  redirectUri: string
  deviceId: string
  idTokenClaims: unknown
}

// The refresh function, plus a way to hear of each refresh it makes: the
// early-refresh timer (earlyRefreshWatch.ts) re-arms from every new expiry,
// whoever asked for the refresh.
export type TrackedTokenRefresh = TokenRefreshFunction & {
  onRefreshed(listener: (expiry: Date | undefined) => void): () => void
}

// Builds the tokenRefreshFunction passed to createClient. The SDK calls this
// with the current refresh token whenever it gets a 401 from an expired access
// token, or when the early-refresh timer asks it to; we hand back fresh tokens
// (and persistTokens above saves them and re-exchanges the booru session).
export function createTokenRefreshFunction(
  params: RefresherParams,
): TrackedTokenRefresh {
  const refresher = new PersistingOidcTokenRefresher(
    params.issuer,
    params.clientId,
    params.redirectUri,
    params.deviceId,
    // idTokenClaims is stored as `unknown` (the session store does not model
    // the OIDC claim set); the refresher wants IdTokenClaims, which is exactly
    // what we persisted from the grant. Narrowed through the SDK's own type
    // rather than `any`, so a future signature change is a compile error.
    params.idTokenClaims as IdTokenClaims,
  )

  const listeners = new Set<(expiry: Date | undefined) => void>()
  const refresh = async (refreshToken: string) => {
    const tokens = await refresher.doRefreshAccessToken(refreshToken)
    for (const l of listeners) l(tokens.expiry)
    return tokens
  }
  return Object.assign(refresh, {
    onRefreshed(listener: (expiry: Date | undefined) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })
}
