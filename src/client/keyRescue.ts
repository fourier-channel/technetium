// Room keys left in this browser by the same account's earlier sign-ins
// (#4874 part 1). Pure: which stores may be read, which keys are new, how many
// messages they open, and the sentence that says so. The browser half, which
// opens the stores, is `keyRescueRun.ts`.
//
// A sign-in that never connected to the key backup kept its room keys only in
// its own crypto store. Logging out ends the sign-in but leaves the store in
// the browser (stores are never deleted), so the keys are still here: the
// rescue reads them and hands them to the current sign-in, whose backup then
// saves them.
//
// What this module guarantees, because each store holds a device's keys:
// - only stores named for THIS account (the exact user id, then `::`), never
//   another account's and never one whose user id merely starts the same;
// - only complete stores, holding both databases the SDK writes, so opening
//   one never creates a fresh account in a half-written store;
// - never the current device's own store;
// - a device id that could name some other database (`:` or odd characters)
//   is refused rather than interpreted.
import { CRYPTO_STORE_PREFIX } from './storeNames.ts'

const DATA_SUFFIX = '::matrix-sdk-crypto'
const META_SUFFIX = '::matrix-sdk-crypto-meta'
const DEVICE_ID = /^[A-Za-z0-9._~+/=-]+$/

/** The devices of `userId` whose complete crypto store is in this browser,
 *  other than `currentDeviceId`; sorted, each once. */
export function earlierDevicesInBrowser(dbNames: readonly string[], userId: string, currentDeviceId: string): string[] {
  const head = `${CRYPTO_STORE_PREFIX}::${userId}::`
  const data = new Set<string>()
  const meta = new Set<string>()
  for (const name of dbNames) {
    if (!name.startsWith(head)) continue
    const rest = name.slice(head.length)
    // Meta first: its suffix ends with the data suffix's text plus "-meta".
    if (rest.endsWith(META_SUFFIX)) meta.add(rest.slice(0, -META_SUFFIX.length))
    else if (rest.endsWith(DATA_SUFFIX)) data.add(rest.slice(0, -DATA_SUFFIX.length))
  }
  return [...data]
    .filter((d) => meta.has(d) && d !== currentDeviceId && DEVICE_ID.test(d))
    .sort()
}

/** One room key's identity: a session id is only unique within its room. */
export function sessionRef(roomId: string, sessionId: string): string {
  return roomId + '\n' + sessionId
}

export interface ExportedKey {
  room_id: string
  session_id: string
  [field: string]: unknown
}

/** The SDK's key export, read strictly: anything that is not a list of keys
 *  with string ids is an error, never "zero keys". */
export function parseExportedKeys(json: string): ExportedKey[] {
  const v: unknown = JSON.parse(json)
  if (!Array.isArray(v)) throw new Error('key export is not a list')
  for (const k of v) {
    if (!k || typeof k !== 'object') throw new Error('key export entry is not an object')
    const e = k as Record<string, unknown>
    if (typeof e.room_id !== 'string' || typeof e.session_id !== 'string') throw new Error('key export entry has no room or session id')
  }
  return v as ExportedKey[]
}

/** The keys the current device does not hold yet, each once. */
export function freshKeys(keys: readonly ExportedKey[], have: ReadonlySet<string>): ExportedKey[] {
  const seen = new Set<string>()
  const out: ExportedKey[] = []
  for (const k of keys) {
    const ref = sessionRef(k.room_id, k.session_id)
    if (have.has(ref) || seen.has(ref)) continue
    seen.add(ref)
    out.push(k)
  }
  return out
}

/** How many of the messages waiting for a key are opened by `fresh`. */
export function countOpened(waiting: readonly { roomId: string; sessionId: string }[], fresh: ReadonlySet<string>): number {
  let n = 0
  for (const w of waiting) if (fresh.has(sessionRef(w.roomId, w.sessionId))) n++
  return n
}

// Which earlier devices have been read already, so the automatic run does not
// reopen them on every start. Kept in localStorage, deliberately not in
// account data: it is a fact about THIS browser's stores, which no other
// browser or device has. "Look again" ignores it.
export const KEY_RESCUE_DONE_PREFIX = 'tc-key-rescue-done::'

export function doneDevicesKey(userId: string, currentDeviceId: string): string {
  return `${KEY_RESCUE_DONE_PREFIX}${userId}::${currentDeviceId}`
}

export function parseDone(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const v: unknown = JSON.parse(raw)
    if (!Array.isArray(v)) return new Set()
    return new Set(v.filter((x): x is string => typeof x === 'string'))
  } catch {
    // Unreadable record: treat as nothing read, so the rescue looks again.
    // Reading a store twice imports nothing twice (freshKeys), so this is safe.
    return new Set()
  }
}

export function serialiseDone(done: ReadonlySet<string>): string {
  return JSON.stringify([...done].sort())
}

export type RescueOutcome =
  | { kind: 'unsupported'; why: string }
  | { kind: 'no-backup' }
  | { kind: 'failed' }
  | { kind: 'done'; looked: number; busy: number; failed: number; keys: number; messages: number }

export type RescueTone = 'good' | 'neutral' | 'warn'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the person is told. Always a count, or plainly none. */
export function rescueSentence(o: RescueOutcome): { tone: RescueTone; text: string } {
  if (o.kind === 'unsupported') return { tone: 'warn', text: `Earlier sign-ins in this browser were not looked at. ${o.why}` }
  if (o.kind === 'no-backup') {
    return {
      tone: 'neutral',
      text: 'Earlier sign-ins in this browser are looked at once this sign-in is connected to your key backup, so any keys found are saved there.',
    }
  }
  if (o.kind === 'failed') return { tone: 'warn', text: 'Could not look in earlier sign-ins in this browser just now. Try Look again.' }
  const parts: string[] = []
  let tone: RescueTone = 'neutral'
  if (o.looked === 0) {
    parts.push('No earlier sign-ins of yours have left keys in this browser.')
  } else if (o.keys > 0) {
    tone = 'good'
    const opened = o.messages > 0
      ? `, opening ${plural(o.messages, 'message', 'messages')} shown here`
      : '; none of the messages shown here needed them'
    parts.push(`${plural(o.keys, 'message key came back', 'message keys came back')} from earlier sign-ins in this browser${opened}. They are being saved to your key backup.`)
  } else {
    const read = o.looked - o.busy - o.failed
    if (read > 0) parts.push(`Looked in ${plural(read, 'earlier sign-in', 'earlier sign-ins')} in this browser: no message keys came back that this sign-in did not already have.`)
  }
  if (o.busy > 0) {
    if (tone === 'good') tone = 'neutral'
    parts.push(`${plural(o.busy, 'earlier sign-in is', 'earlier sign-ins are')} open in another tab, so ${o.busy === 1 ? 'it was' : 'they were'} left alone; close that tab and look again.`)
  }
  if (o.failed > 0) {
    tone = 'warn'
    parts.push(`${plural(o.failed, 'earlier sign-in', 'earlier sign-ins')} could not be read.`)
  }
  return { tone, text: parts.join(' ') }
}
