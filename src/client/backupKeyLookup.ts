// ---------------------------------------------------------------------------
// Ask the key backup for one message's key, once, and remember the answer.
//
// Why this exists (#4874): the SDK's backup downloader looks a missing key up
// and, on "no such key", drops the request without telling anyone. The
// failure code it reports for the message stays HISTORICAL_MESSAGE_WORKING_
// BACKUP, so the row said "Restoring this message from your key backup" for
// days after the backup had already answered. This asks the same standard
// Matrix route the SDK uses and keeps the answer, so the row can say what the
// backup actually said (client/decryptionState.ts explainUnreadable).
//
// Pure: the request itself is injected, so the check suite can drive the
// store without a network or the SDK runtime (O-tp9). The SDK call is in
// useBackupKeyLookup.ts.
// ---------------------------------------------------------------------------

import type { BackupLookupState } from './decryptionState.ts'

// What one request came back with. `ok` means the backup returned the key.
export type LookupAnswer =
  | { ok: true }
  | { ok: false; httpStatus?: number; errcode?: string }

// Only the homeserver's own "not found" is "absent". A 404 from anything in
// between carries no Matrix errcode, and a server that fell over has not said
// the key is missing: both are "could not check", never "not in your backup".
export function lookupVerdict(a: LookupAnswer): 'found' | 'absent' | 'failed' {
  if (a.ok) return 'found'
  if (a.httpStatus === 404 && a.errcode === 'M_NOT_FOUND') return 'absent'
  return 'failed'
}

export interface LookupStore {
  // What is known about this key. Undefined until someone asked.
  state(roomId: string, sessionId: string): BackupLookupState | undefined
  // Ask, unless the question is already answered or in flight. A failed
  // lookup is asked again once `retryAfterMs` has passed.
  ensure(roomId: string, sessionId: string): void
  subscribe(listener: () => void): () => void
}

interface Entry { state: BackupLookupState; at: number }

export function createLookupStore(
  fetcher: (roomId: string, sessionId: string) => Promise<LookupAnswer>,
  now: () => number,
  retryAfterMs: number,
): LookupStore {
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  // A session id is unique only within its room's sender key space; the room
  // is part of the key, as it is of the route.
  const keyOf = (roomId: string, sessionId: string) => roomId + '\n' + sessionId
  const set = (k: string, state: BackupLookupState) => {
    entries.set(k, { state, at: now() })
    for (const l of [...listeners]) l()
  }
  return {
    state: (roomId, sessionId) => entries.get(keyOf(roomId, sessionId))?.state,
    ensure(roomId, sessionId) {
      const k = keyOf(roomId, sessionId)
      const e = entries.get(k)
      if (e && (e.state !== 'failed' || now() - e.at < retryAfterMs)) return
      set(k, 'running')
      // Both arms handled, so a failed request is an answer, not an unhandled
      // rejection (G-tc04).
      fetcher(roomId, sessionId).then(
        (a) => set(k, lookupVerdict(a)),
        () => set(k, 'failed'),
      )
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
