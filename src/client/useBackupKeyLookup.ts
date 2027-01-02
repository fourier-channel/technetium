// The SDK half of client/backupKeyLookup.ts: one lookup store per client,
// asking the standard key backup route for a message's key, and the hook a
// row uses to read the answer (#4874).
//
// Only the working-backup case asks. Every other reason for an unreadable
// message already says what it is; this one said "Restoring" after the
// backup had answered that it has no such key.
import { useEffect, useSyncExternalStore } from 'react'
import { ClientPrefix, Method, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'
import { createLookupStore, type LookupAnswer, type LookupStore } from './backupKeyLookup'
import type { BackupLookupState } from './decryptionState'
import { reportIgnored } from './report'

// A lookup that could not be made is asked again after this long, while the
// row is still on screen.
const RETRY_AFTER_MS = 60_000

const stores = new WeakMap<MatrixClient, LookupStore>()

// The backup version the keys would be in: the server's current one, which
// is the one the SDK's own downloader reads. Asked once per client; a failure
// is not kept, so the next lookup asks again.
const versions = new WeakMap<MatrixClient, Promise<string | null>>()
function backupVersion(client: MatrixClient): Promise<string | null> {
  let p = versions.get(client)
  if (!p) {
    const crypto = client.getCrypto()
    p = crypto ? crypto.getKeyBackupInfo().then((i) => i?.version ?? null) : Promise.resolve(null)
    versions.set(client, p)
    p.then(undefined, () => { versions.delete(client) })
  }
  return p
}

async function askBackup(client: MatrixClient, roomId: string, sessionId: string): Promise<LookupAnswer> {
  const version = await backupVersion(client)
  // No backup on the server: nothing answered, so not "absent". The SDK
  // reports HISTORICAL_MESSAGE_NO_KEY_BACKUP itself once it sees that.
  if (!version) return { ok: false }
  try {
    await client.http.authedRequest<unknown>(
      Method.Get,
      `/room_keys/keys/${encodeURIComponent(roomId)}/${encodeURIComponent(sessionId)}`,
      { version },
      undefined,
      { prefix: ClientPrefix.V3 },
    )
    return { ok: true }
  } catch (err) {
    const e = err as { httpStatus?: unknown; errcode?: unknown }
    const answer: LookupAnswer = {
      ok: false,
      httpStatus: typeof e?.httpStatus === 'number' ? e.httpStatus : undefined,
      errcode: typeof e?.errcode === 'string' ? e.errcode : undefined,
    }
    // "Not found" is the answer this exists to hear; anything else is a
    // lookup that did not work, and is reported (G-tc05).
    if (!(answer.httpStatus === 404 && answer.errcode === 'M_NOT_FOUND')) reportIgnored('backupKeyLookup', err)
    return answer
  }
}

function storeFor(client: MatrixClient): LookupStore {
  let s = stores.get(client)
  if (!s) {
    s = createLookupStore((r, sid) => askBackup(client, r, sid), () => Date.now(), RETRY_AFTER_MS)
    stores.set(client, s)
  }
  return s
}

const NO_SUBSCRIBE = () => () => {}

// What the backup said about this event's key, or undefined when no lookup
// applies (another failure reason, no client, no session id).
export function useBackupKeyLookup(
  client: MatrixClient | null,
  event: MatrixEvent,
): BackupLookupState | undefined {
  const applies = event.decryptionFailureReason === 'HISTORICAL_MESSAGE_WORKING_BACKUP'
  const roomId = event.getRoomId() ?? ''
  const sid = event.getWireContent().session_id
  const sessionId = typeof sid === 'string' ? sid : ''
  const store = client && applies && roomId && sessionId ? storeFor(client) : null

  const state = useSyncExternalStore(
    store ? store.subscribe : NO_SUBSCRIBE,
    () => (store ? store.state(roomId, sessionId) : undefined),
  )

  useEffect(() => {
    if (store) store.ensure(roomId, sessionId)
  }, [store, roomId, sessionId])

  // A failed lookup is asked again while the row is still showing it.
  useEffect(() => {
    if (!store || state !== 'failed') return
    const t = setTimeout(() => store.ensure(roomId, sessionId), RETRY_AFTER_MS + 50)
    return () => clearTimeout(t)
  }, [store, state, roomId, sessionId])

  return store ? state : undefined
}
