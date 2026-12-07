import type { AccountDataSpec } from '../client/accountDataEcho'

// Whether tag pills wear a border (Developer, 2026-12-06: the tag pill
// redesign). Off is "soft tiles", the default; on is "compact outline". A view
// setting, so it lives in ACCOUNT DATA and follows the person to every device
// (the persistence law), written through echoSync like the ticker and the
// Waveboard clip settings: a fast toggle ends where the last click said, and a
// failed save is undone on screen and reported. Kept until the person turns it
// back. What it changes is only the edge's colour and the corners
// (mediatags.css), so turning it on or off moves no pill. Pure, so
// checks/tagPills.check.ts loads it.

export const TAG_PILL_EVENT = 'net.41chan.tc.tag_pills'

export const TAG_PILL_ECHO: AccountDataSpec<boolean> = {
  type: TAG_PILL_EVENT,
  // Only `border: true` turns borders on; anything else in an object is the
  // default. Content that is not an object is refused, so echoSync reports it.
  parse: (content) => (content && typeof content === 'object'
    ? (content as { border?: unknown }).border === true
    : null),
  empty: false,
  same: (a, b) => a === b,
  content: (border) => ({ border }),
  subject: 'tag borders',
  unreadable: 'the saved tag border choice is not readable, so tags show without borders; turning borders on rewrites it',
  failed: 'tag borders went back to how they were; try again once the connection is back',
}

/** The attribute on the document root the stylesheet reads. */
export const TAG_BORDER_ATTR = 'tcTagBorder'
