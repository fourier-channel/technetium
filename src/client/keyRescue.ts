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
// - only a sign-in's crypto database, by its exact name: the engine writes
//   ONE database per sign-in (Tc passes no store passphrase, so there is no
//   "-meta" database beside it; read off a real browser profile by
//   tools/probe/key-rescue-live.mjs). That the database really holds an
//   account is the browser half's to ask before opening it, so opening it
//   never creates a fresh account in it;
// - never the current device's own store;
// - a device id that could name some other database (`:` or odd characters)
//   is refused rather than interpreted.
import { CRYPTO_STORE_PREFIX } from './storeNames.ts'

/** The end of a sign-in's crypto database name, after its store prefix. */
export const CRYPTO_DATA_SUFFIX = '::matrix-sdk-crypto'
const DEVICE_ID = /^[A-Za-z0-9._~+/=-]+$/

/** The devices of `userId` whose crypto database is in this browser, other
 *  than `currentDeviceId`; sorted, each once. A "-meta" name is not one: it
 *  does not end with the data suffix. */
export function earlierDevicesInBrowser(dbNames: readonly string[], userId: string, currentDeviceId: string): string[] {
  const head = `${CRYPTO_STORE_PREFIX}::${userId}::`
  const data = new Set<string>()
  for (const name of dbNames) {
    if (name.startsWith(head) && name.endsWith(CRYPTO_DATA_SUFFIX)) data.add(name.slice(head.length, -CRYPTO_DATA_SUFFIX.length))
  }
  return [...data].filter((d) => d !== currentDeviceId && DEVICE_ID.test(d)).sort()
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

/** The first message index a session key opens: an exported session key is
 *  version byte 1, then that index as a big-endian u32 (vodozemac's export
 *  format). Anything else is null, never a guessed 0. */
export function firstKnownIndex(sessionKey: unknown): number | null {
  if (typeof sessionKey !== 'string' || sessionKey.length < 8) return null
  let head: string
  try {
    // Eight characters are six bytes: enough, and never a padding question.
    head = atob(sessionKey.slice(0, 8))
  } catch {
    return null
  }
  if (head.charCodeAt(0) !== 1) return null
  return ((head.charCodeAt(1) << 24) >>> 0) + (head.charCodeAt(2) << 16) + (head.charCodeAt(3) << 8) + head.charCodeAt(4)
}

/** The keys a device holds, each with the best first index held (null when
 *  none of its copies says). */
export function heldIndex(keys: readonly ExportedKey[]): Map<string, number | null> {
  const out = new Map<string, number | null>()
  for (const k of keys) {
    const ref = sessionRef(k.room_id, k.session_id)
    const i = firstKnownIndex(k.session_key)
    const was = out.get(ref)
    if (was === undefined || (i !== null && (was === null || i < was))) out.set(ref, i)
  }
  return out
}

/** The keys worth importing, each once: those the current device does not
 *  hold, and better copies of those it does. A copy is better when it starts
 *  at an EARLIER message index, because it opens messages the held copy
 *  cannot; the engine keeps whichever copy is better on import, so handing it
 *  a worse one would change nothing and count a key that did not come back.
 *  A held copy whose index cannot be read is kept: there is nothing to
 *  compare. Among copies from several stores, the earliest index is taken. */
export function freshKeys(keys: readonly ExportedKey[], have: ReadonlyMap<string, number | null>): ExportedKey[] {
  const best = new Map<string, { key: ExportedKey; index: number | null }>()
  for (const k of keys) {
    const ref = sessionRef(k.room_id, k.session_id)
    const index = firstKnownIndex(k.session_key)
    if (have.has(ref)) {
      const held = have.get(ref) ?? null
      if (held === null || index === null || index >= held) continue
    }
    const was = best.get(ref)
    if (was && (was.index === null || index === null || was.index <= index)) continue
    best.set(ref, { key: k, index })
  }
  return [...best.values()].map((b) => b.key)
}

/** How many of the messages waiting for a key are opened by `fresh`. */
export function countOpened(waiting: readonly { roomId: string; sessionId: string }[], fresh: ReadonlySet<string>): number {
  let n = 0
  for (const w of waiting) if (fresh.has(sessionRef(w.roomId, w.sessionId))) n++
  return n
}

// Which earlier devices have been read already, so the automatic run does not
// reopen them on every start, and how many message keys those reads brought
// back, so a later start can say so instead of "none here". Kept in
// localStorage, deliberately not in account data: it is a fact about THIS
// browser's stores at THIS address (storage belongs to one origin), which no
// other browser, device or address has. "Look again" ignores the devices.
export const KEY_RESCUE_DONE_PREFIX = 'tc-key-rescue-done::'

export function doneDevicesKey(userId: string, currentDeviceId: string): string {
  return `${KEY_RESCUE_DONE_PREFIX}${userId}::${currentDeviceId}`
}

export interface DoneRecord {
  devices: Set<string>
  /** Message keys brought back by every look so far; null when not recorded. */
  keys: number | null
}

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)
const strings = (v: unknown): Set<string> => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export function parseDone(raw: string | null): DoneRecord {
  if (!raw) return { devices: new Set(), keys: 0 }
  try {
    const v: unknown = JSON.parse(raw)
    // A bare list is the first shape this record had: devices, no count.
    if (Array.isArray(v)) return { devices: strings(v), keys: null }
    if (!v || typeof v !== 'object') return { devices: new Set(), keys: 0 }
    const o = v as { devices?: unknown; keys?: unknown }
    return { devices: strings(o.devices), keys: count(o.keys) }
  } catch {
    // Unreadable record: treat as nothing read, so the rescue looks again.
    // Reading a store twice imports nothing twice (freshKeys), so this is safe.
    return { devices: new Set(), keys: 0 }
  }
}

export function serialiseDone(done: DoneRecord): string {
  return JSON.stringify({ devices: [...done.devices].sort(), keys: done.keys })
}

export type RescueOutcome =
  | { kind: 'unsupported'; why: string }
  | { kind: 'no-backup' }
  | { kind: 'failed' }
  | {
      kind: 'done'
      /** Earlier sign-ins of this account with a store here. */
      earlier: number
      /** Of those, already looked in at an earlier start and not read now. */
      already: number
      /** Message keys those earlier looks brought back; null if not recorded. */
      before: number | null
      looked: number
      busy: number
      failed: number
      keys: number
      messages: number
    }

export type RescueTone = 'good' | 'neutral' | 'warn'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Storage belongs to one address: the same browser at another address of this
// site holds other stores, so every sentence says where it looked.
const HERE = 'in this browser at this address'

/** What the person is told. Always a count, or plainly none. */
export function rescueSentence(o: RescueOutcome): { tone: RescueTone; text: string } {
  if (o.kind === 'unsupported') return { tone: 'warn', text: `Earlier sign-ins ${HERE} were not looked at. ${o.why}` }
  if (o.kind === 'no-backup') {
    return {
      tone: 'neutral',
      text: `Earlier sign-ins ${HERE} are looked at once this sign-in is connected to your key backup, so any keys found are saved there.`,
    }
  }
  if (o.kind === 'failed') return { tone: 'warn', text: `Could not look in earlier sign-ins ${HERE} just now. Try Look again.` }
  const parts: string[] = []
  let tone: RescueTone = 'neutral'
  if (o.earlier === 0) {
    parts.push(`No earlier sign-ins of yours have left keys ${HERE}.`)
  } else if (o.keys > 0) {
    tone = 'good'
    const opened = o.messages > 0
      ? `, opening ${plural(o.messages, 'message', 'messages')} shown here`
      : '; none of the messages shown here needed them'
    parts.push(`${plural(o.keys, 'message key came back', 'message keys came back')} from earlier sign-ins ${HERE}${opened}. They are being saved to your key backup.`)
  } else {
    const read = o.looked - o.busy - o.failed
    if (read > 0) parts.push(`Looked in ${plural(read, 'earlier sign-in', 'earlier sign-ins')} ${HERE}: no message keys came back that this sign-in did not already have.`)
  }
  if (o.already > 0) {
    const brought = o.before === null
      ? 'what that brought back was not recorded'
      : o.before > 0
        ? `that brought back ${plural(o.before, 'message key', 'message keys')}`
        : 'that brought back no message keys'
    const who = o.earlier === o.already && o.keys === 0 && o.looked === 0
      ? `${plural(o.already, 'earlier sign-in', 'earlier sign-ins')} ${HERE} ${o.already === 1 ? 'was' : 'were'}`
      : `${plural(o.already, 'other earlier sign-in', 'other earlier sign-ins')} ${o.already === 1 ? 'was' : 'were'}`
    parts.push(`${who} already looked in at an earlier start, and ${brought}. Look again reads ${o.already === 1 ? 'it' : 'them'} once more.`)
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
