// Which of an account's sessions a batch sign-out would end.
//
// MAS is the authority on sessions (MSC3861: Synapse's own device endpoints
// answer M_UNRECOGNIZED here), and the crypto layer is the authority on which
// of those sessions is a verified device. The join is made here, pure, so the
// two counts the buttons show are the two lists the buttons act on and a
// check can hold them to it.
//
// The one invariant that matters: THIS session is never in either list. A
// purge that signs itself out mid-purge leaves the rest un-ended and the user
// on the login screen wondering what happened.

export interface PurgeableSession {
  // MAS's id for the session: the handle the end-session mutation takes.
  id: string
  kind: 'compat' | 'oauth'
  // The Matrix device id, when the session carries one. An OAuth session
  // without a device scope cannot hold keys and cannot be a verified device.
  deviceId: string | null
  // What MAS knows to call it, for the confirmation list.
  label: string
  lastActiveAt: string | null
  // The MAS browser session an OAuth session was signed in through, while
  // that browser session is still active. Ending the OAuth session alone
  // leaves it: the browser keeps its sign-in cookie and the next person to
  // press Sign in there is let straight back in.
  browserSessionId?: string | null
}

export interface PurgePlan {
  // Not this session, and not a cross-signing-verified device.
  unverified: PurgeableSession[]
  // Everything but this session.
  others: PurgeableSession[]
}

export function purgePlan(
  sessions: readonly PurgeableSession[],
  thisDeviceId: string | null,
  verifiedDeviceIds: ReadonlySet<string>,
): PurgePlan {
  const others = sessions.filter((s) => !(thisDeviceId && s.deviceId === thisDeviceId))
  const unverified = others.filter((s) => !(s.deviceId && verifiedDeviceIds.has(s.deviceId)))
  return { unverified, others }
}

// Which browser sessions a batch ends along with its sessions. A browser
// session is ended only when every listed session that came through it is
// being ended: one that a kept session (this one above all, which is never
// in the list being ended) also came through stays, and is counted, so the
// confirmation can say a browser stays signed in rather than pretend.
export interface BrowserPlan { end: string[]; kept: number }

export function browserPlan(ending: readonly PurgeableSession[], all: readonly PurgeableSession[]): BrowserPlan {
  const endingIds = new Set(ending.map((s) => s.id))
  const held = new Set<string>()
  for (const s of all) if (s.browserSessionId && !endingIds.has(s.id)) held.add(s.browserSessionId)
  const touched = new Set<string>()
  for (const s of ending) if (s.browserSessionId) touched.add(s.browserSessionId)
  const end = [...touched].filter((b) => !held.has(b))
  return { end, kept: touched.size - end.length }
}

// A short, honest list for the confirmation box. Whole when it fits; a
// prefix and a count when it does not, so the button's number and the list
// never disagree.
export function describeSessions(list: readonly PurgeableSession[], max = 12): string[] {
  const lines = list.slice(0, max).map((s) => `${s.label}${s.deviceId ? ' ' + s.deviceId : ''}`)
  if (list.length > max) lines.push(`and ${list.length - max} more`)
  return lines
}

// What the Sessions block says and which buttons it draws (board post 3833).
// It names only what exists: no "0 are not verified", no "sign out all 0
// others". Alone, it says so in one line and offers nothing to press; the
// page keeps the buttons' room either way, so the device list under it does
// not move when the count changes. When every other session is unverified the
// two buttons would end the same sessions, so only "others" is drawn.
export type PurgeWhich = 'unverified' | 'others'
export interface PurgeOffer {
  line: string
  buttons: { which: PurgeWhich; label: string }[]
}

export function purgeOffer(total: number, plan: PurgePlan): PurgeOffer {
  const o = plan.others.length
  const u = plan.unverified.length
  if (o === 0) return { line: 'This is the only session signed in to this account.', buttons: [] }
  let line = `${total} sessions are signed in to this account, this one included.`
  if (u === o) line += o === 1 ? ' The other one is not a verified device.' : ' None of the others is a verified device.'
  else if (u > 0) line += u === 1 ? ' 1 of the others is not a verified device.' : ` ${u} of the others are not verified devices.`
  const buttons: PurgeOffer['buttons'] = []
  if (u > 0 && u < o) buttons.push({ which: 'unverified', label: u === 1 ? 'Sign out the unverified one' : `Sign out the ${u} unverified` })
  buttons.push({ which: 'others', label: o === 1 ? 'Sign out the other one' : `Sign out all ${o} others` })
  return { line, buttons }
}

// The confirmation's first sentence, in the number it is about.
// It says what the press ends: the sessions, and the browsers they signed in
// through, so signing in on that browser starts over.
export function purgeConfirmLine(n: number, browsers: BrowserPlan = { end: [], kept: 0 }): string {
  let line = n === 1
    ? 'This session will be signed out. If it held keys that are not backed up, they are lost.'
    : `These ${n} sessions will be signed out. Any of them that held keys not backed up loses them.`
  const b = browsers.end.length
  if (b > 0) {
    line += b === 1
      ? ' The browser signed in through it is signed out too, so signing in there starts over.'
      : ` The ${b} browsers they signed in through are signed out too, so signing in there starts over.`
  }
  if (browsers.kept > 0) {
    line += browsers.kept === 1
      ? ' One browser stays signed in, because a session you keep came through it.'
      : ` ${browsers.kept} browsers stay signed in, because sessions you keep came through them.`
  }
  return line
}
