// When the Manage session dropdown may show its Log out button (#3691).
//
// Log out sits at the foot of the dropdown, under two sections that read
// over the network when the dropdown opens: the booru's session (one line
// while reading, two or three after) and Encryption (one line while reading,
// a dozen after). Measured in Firefox at 1366x682, the button moved twice in
// the first 0.43 s it was on screen: 66 px down when the booru answered, then
// 339 px down and out of the window when Encryption did. A click aimed at Log
// out in that window landed on whatever slid under it. No element may push
// another out of place unless the person asked for it (no-forced-reflow law),
// so the button is withheld until what is above it has its final size, and
// appears once, where it stays.
//
// A read that never answers must not withhold Log out with it: after
// LOG_OUT_WAIT_CAP_MS the button shows whatever is still reading. Log out
// must never wait without end, and the sign-out itself has its own limits
// (client/signOut.ts).

export const LOG_OUT_WAIT_CAP_MS = 4_000

export interface LogOutSettle {
  /** The booru's session has answered (or failed) at least once. */
  booruRead: boolean
  /** The Encryption section has read this account's state. */
  encryptionRead: boolean
  /** LOG_OUT_WAIT_CAP_MS has passed since the dropdown opened. */
  capped: boolean
}

export function logOutShown(s: LogOutSettle): boolean {
  return s.capped || (s.booruRead && s.encryptionRead)
}
