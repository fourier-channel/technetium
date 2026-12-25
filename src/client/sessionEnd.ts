// What ending a session actually does, as data rather than as three hand-rolled
// teardowns that drifted apart.
//
// There were two before this, and they disagreed in a way that cost real
// traffic. `logout` stopped the client and dropped the sync cache. The resume
// failure path cleared the stored session but LEFT THE CLIENT RUNNING, so a tab
// resuming a revoked session kept syncing forever against a dead token --
// measured 2026-09-07 at roughly 2800 requests an hour from a single tab, every
// one a 401. Stopping the client is not a policy choice; a session that has
// ended has no business holding a sync loop open.
//
// What IS a policy choice is the sync cache, and the operator settled it
// 2026-09-07: "If explicit logout drops the sync cache then revoking should do
// the same. A 'destructive' action that is part of the normal logout flow is
// appropriate for a ban." So `revoked` is defined here as identical to
// `logout`, and the check asserts that equality rather than trusting two
// literals to stay in step.
//
// A failed resume stays the exception, for the reason the original comment
// gave: the user whose resume could not run (the server unreachable, the
// refresh unable to complete) is likely to come straight back, and their
// cache is worth keeping. A resume the server REFUSED is not that: it is a
// revoke found on the next load instead of while the tab was open, and it
// ends as one (resumeFailureReason, below). An access token that has merely
// run out is refreshed on the way and never fails the resume at all.

export type SessionEndReason =
  // The user chose to sign out.
  | 'logout'
  // The user chose Purge (client/browserPurge.ts): a logout, and then everything else
  // this client stored in the browser is deleted -- except the keys, which no
  // reason here ever deletes.
  | 'purge'
  // The server rejected our token and no refresh can save it: signed out from
  // another device, session killed server-side, or banned. Found either while
  // the tab is open (the SDK's SessionLoggedOut) or on the next load, when the
  // stored session is refused (resumeFailureReason).
  | 'revoked'
  // A stored session could not be brought up for a reason that is not a
  // refusal: the server could not be reached, or the refresh could not run.
  | 'resume_failed'
  // The stored session named one device but its tokens were another's: a tab
  // on an older login had written over the record (sessionIdentity.ts). The
  // user is the same, so the cache is as good as on any failed resume; the
  // record is cleared so the other tab stops writing into it.
  | 'foreign_tokens'

export interface SessionEndPlan {
  // Halt the sync loop. Always true: see the header.
  stopClient: boolean
  // Drop this user's room/timeline cache from IndexedDB.
  deleteSyncStore: boolean
  // Forget the stored access + refresh tokens.
  clearStoredSession: boolean
  // Remove the sign-in's leftover mx_oidc_* entries from session storage
  // (client/signOut.ts). Always: they are this tab's own, spent once a login
  // completes, and no reason to end a session needs them afterwards.
  clearOidcState: boolean
  // Sign out of the booru and its picture gate, and revoke the tokens at the
  // sign-in server (client/signOut.ts). For the three reasons that END the
  // session. Never for a failed resume, whose tokens are presumed dead and
  // whose user is likely coming straight back, and NEVER for foreign tokens:
  // those are another tab's live login, and revoking them would sign that
  // tab out from under its user.
  signOutServerSide: boolean
  // Remove the local-storage keys derived from the account (client/localKeys.ts
  // 'account': room ids, names, the server's shape as this person saw it). For
  // the same three reasons: the next person at this browser is not entitled to
  // them. Not on a failed resume (the same person is coming back and the stale
  // room list is what paints first) nor on foreign tokens (another tab is
  // still signed in as them and is using those keys).
  clearAccountLocalKeys: boolean
  // NEVER true, for any reason. Losing device keys is the harm E8 exists to
  // prevent, and no sign-out is worth it. Present as a field so the check can
  // assert it across every reason rather than trusting prose.
  deleteCryptoStore: boolean
}

export function planSessionEnd(reason: SessionEndReason): SessionEndPlan {
  return {
    stopClient: true,
    // The operator's ruling: a revoked session is a logout, not a hiccup.
    deleteSyncStore: reason === 'logout' || reason === 'revoked' || reason === 'purge',
    clearStoredSession: true,
    clearOidcState: true,
    signOutServerSide: reason === 'logout' || reason === 'revoked' || reason === 'purge',
    clearAccountLocalKeys: reason === 'logout' || reason === 'revoked' || reason === 'purge',
    deleteCryptoStore: false,
  }
}

// Every reason, so a check can walk them without importing a duplicate list
// that would rot the moment a fourth is added.
export const SESSION_END_REASONS: readonly SessionEndReason[] = [
  'logout',
  'purge',
  'revoked',
  'resume_failed',
  'foreign_tokens',
]

// Why a stored session could not be brought back up, read from what the resume
// threw. The SDK refreshes an expired access token on the way, so by the time
// an error gets here the refresh has already been tried, and the SDK has
// already decided what its outcome meant (matrix-js-sdk http-api/fetch.js and
// refresh.js, 41.6.0):
//  - M_UNKNOWN_TOKEN reaches the caller only when the SDK concluded the
//    session is over: the sign-in server refused the refresh (an OIDC error
//    response), there was no refresh token, or the homeserver disowned a token
//    that had not yet expired. That is a revoke, and it ends like one.
//  - A refresh that could not run (network down, the sign-in server answering
//    with something that is not a refusal) arrives as TokenRefreshError, with
//    no errcode. A failed whoami for any other reason has some other errcode or
//    none. All of that is a failed resume: the session may be fine.
// Matched on the errcode alone, not on the SDK's classes, so this module stays
// loadable by the check suite without the SDK.
export function resumeFailureReason(err: unknown): 'revoked' | 'resume_failed' {
  const code = typeof err === 'object' && err !== null ? (err as { errcode?: unknown }).errcode : undefined
  return code === 'M_UNKNOWN_TOKEN' ? 'revoked' : 'resume_failed'
}
