import type { AccountDataSpec } from '../client/accountDataEcho'

// Whether the user keeps the ticker open (Developer, 2026-12-03: keeping it
// open is the only way it stays visible; tickerShow.ts). Held in ACCOUNT DATA
// so it follows the user across devices and sessions (the operator's
// persistence law: state lives where the server can hand it back, never in one
// browser's storage), and written through echoSync (tc.110): clicked fast, the
// server ends where the last click said, and a failed save is undone on screen
// and reported rather than swallowed. Pure, so the check suite drives this spec
// against a fake server (checks/accountDataEcho.check.ts).
//
// Until 2026-12-03 the same event held `collapsed`, for a ticker that was
// always open unless folded. That content reads as not kept: the ticker the
// user folded away now only pops up for an update, which is nearer what they
// asked for than keeping it, and one who never folded it gets the new default.

export const TICKER_EVENT = 'net.41chan.tc.ticker'

export const TICKER_ECHO: AccountDataSpec<boolean> = {
  type: TICKER_EVENT,
  // Only `kept: true` keeps it; anything else stored is not kept. Content that
  // is not an object at all is refused, so echoSync reports it.
  parse: (content) => (content && typeof content === 'object'
    ? (content as { kept?: unknown }).kept === true
    : null),
  empty: false,
  same: (a, b) => a === b,
  content: (kept) => ({ kept }),
  subject: 'ticker',
  unreadable: 'the saved ticker choice is not readable, so the ticker only opens for an update; keeping it open rewrites it',
  failed: 'the ticker went back to how it was; try again once the connection is back',
}
