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
// A stored session that could not be resumed is NOT ended (ruling, post 5054;
// resumeWait.ts). It used to end as a "failed resume" that kept the sync cache
// but cleared the record, so the next sign-in made a new device and any room
// keys only the old one held were gone -- over an outage. Now a resume the
// server REFUSED ends as a revoke (it is one, found on the next load instead of
// while the tab was open), and anything else keeps the session and waits for
// the server. An access token that has merely run out is refreshed on the way
// and never fails the resume at all.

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
  // stored session is refused (resumeWait.ts resumeFailureOutcome).
  | 'revoked'
  // The stored session named one device but its tokens were another's: a tab
  // on an older login had written over the record (sessionIdentity.ts). The
  // user is the same, so the cache is kept for their next sign-in; the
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
  // session. NEVER for foreign tokens:
  // those are another tab's live login, and revoking them would sign that
  // tab out from under its user.
  signOutServerSide: boolean
  // Remove the local-storage keys derived from the account (client/localKeys.ts
  // 'account': room ids, names, the server's shape as this person saw it). For
  // the same three reasons: the next person at this browser is not entitled to
  // them. Not on foreign tokens: another tab is still signed in as them and is
  // using those keys.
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
  'foreign_tokens',
]
