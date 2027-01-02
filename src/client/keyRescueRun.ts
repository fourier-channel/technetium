// The browser half of client/keyRescue.ts (#4874 part 1): open this
// account's earlier sign-ins' crypto stores in this browser, take the room
// keys the current sign-in lacks, and import them, so the key backup this
// sign-in is connected to saves them.
//
// Each store is opened READ-ONLY in intent: an OlmMachine is built over it
// only to export keys. Its outgoing requests are never processed, so it never
// talks to the homeserver as that old device; it is closed as soon as the
// export is taken; and nothing here deletes a store, or anything in one.
// A store is opened only while holding its device lock (client/deviceLock.ts),
// so a store some live tab still holds is left alone and counted as such;
// the lock is asked for, never stolen. And a store is opened only once the
// browser has said, without creating or upgrading anything, that it holds an
// account: building an OlmMachine over a store with none would write a fresh
// account into it.
//
// Browser storage belongs to one address: the stores found, and the record
// of which were looked in, are those of this address only.
//
// rescueWith takes the lock manager, the engine that opens a store, the
// crypto API and storage as arguments, so checks/keyRescueRun.check.ts can
// prove each rule above; rescue builds the real ones.
import { useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { acquireDeviceLock, deviceLockName, type LockManagerLike } from './deviceLock'
import {
  CRYPTO_DATA_SUFFIX,
  countOpened,
  doneDevicesKey,
  earlierDevicesInBrowser,
  freshKeys,
  heldIndex,
  parseDone,
  parseExportedKeys,
  serialiseDone,
  sessionRef,
  type DoneRecord,
  type ExportedKey,
  type RescueOutcome,
} from './keyRescue'
import { reportIgnored } from './report'
import { cryptoStorePrefixFor } from './storeNames'

export interface RescueState {
  running: boolean
  outcome: RescueOutcome | null
}

interface Slot {
  state: RescueState
  run: Promise<RescueOutcome> | null
  listeners: Set<() => void>
}

const IDLE: RescueState = { running: false, outcome: null }

// One slot per client: a new sign-in is a new client, so nothing carries over.
const slots = new WeakMap<MatrixClient, Slot>()

function slotFor(client: MatrixClient): Slot {
  let s = slots.get(client)
  if (!s) {
    s = { state: IDLE, run: null, listeners: new Set() }
    slots.set(client, s)
  }
  return s
}

function publish(slot: Slot, state: RescueState) {
  slot.state = state
  for (const l of slot.listeners) l()
}

export function rescueState(client: MatrixClient): RescueState {
  return slotFor(client).state
}

export function subscribeRescue(client: MatrixClient, listener: () => void): () => void {
  const slot = slotFor(client)
  slot.listeners.add(listener)
  return () => { slot.listeners.delete(listener) }
}

// Messages on screen still waiting for a key: the live timelines of the
// rooms this client has loaded. Read before the import, because a message
// that decrypts afterwards no longer says which key it waited for.
function waitingMessages(client: MatrixClient): { roomId: string; sessionId: string }[] {
  const out: { roomId: string; sessionId: string }[] = []
  for (const room of client.getRooms()) {
    for (const ev of room.getLiveTimeline().getEvents()) {
      if (!ev.isDecryptionFailure()) continue
      const sid = ev.getWireContent().session_id
      if (typeof sid === 'string') out.push({ roomId: room.roomId, sessionId: sid })
    }
  }
  return out
}

// What the rescue needs from the browser, handed in so the checks can drive
// every rule with a model of each (checks/keyRescueRun.check.ts).
export interface RescueEngine {
  /** Open the earlier sign-in's store, export every room key it holds, close
   *  it. Called only while that device's lock is held. Null when the store
   *  holds no account: it was then not opened, and nothing was written. */
  exportStore(userId: string, deviceId: string): Promise<string | null>
}

export interface RescueCrypto {
  getActiveSessionBackupVersion(): Promise<string | null>
  exportRoomKeysAsJson(): Promise<string>
  importRoomKeysAsJson(keys: string): Promise<void>
}

export interface RescueDeps {
  crypto: RescueCrypto | undefined
  userId: string | null
  deviceId: string | null
  /** Names of the databases in this browser at this address; null if it
   *  cannot list them. */
  listDatabases: (() => Promise<string[]>) | null
  locks: LockManagerLike | null
  engine: RescueEngine
  storage: { get(key: string): string | null; set(key: string, value: string): void }
  /** Messages on screen still waiting for a key. */
  waiting: () => { roomId: string; sessionId: string }[]
}

// The real engine: the SDK's own copy of the crypto engine, by the same
// dynamic import it uses, so this shares its chunk and its loaded module.
// Whether database `name` exists and holds a crypto account, asked without
// creating or changing anything. It is opened with no version: an existing
// database opens as it is, and an absent one would be created, so that
// upgrade is aborted, which leaves no database behind. "core"/"account" is
// where the engine keeps its account (read off a real store by
// tools/probe/key-rescue-live.mjs, KR_DIAG).
function storeHoldsAccount(idb: IDBFactory, name: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let absent = false
    const req = idb.open(name)
    req.onupgradeneeded = () => {
      absent = true
      req.transaction?.abort()
    }
    req.onerror = (ev) => {
      if (!absent) { reject(req.error ?? new Error('could not open the store')); return }
      // The aborted creation, not a failure.
      ev.preventDefault()
      resolve(false)
    }
    req.onsuccess = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('core')) { db.close(); resolve(false); return }
      try {
        const get = db.transaction('core', 'readonly').objectStore('core').getKey('account')
        get.onsuccess = () => { db.close(); resolve(get.result !== undefined) }
        get.onerror = () => { db.close(); reject(get.error ?? new Error('could not read the store')) }
      } catch (err) {
        db.close()
        reject(err)
      }
    }
  })
}

const wasmEngine: RescueEngine = {
  async exportStore(userId, deviceId) {
    if (typeof indexedDB === 'undefined') throw new Error('no IndexedDB')
    if (!(await storeHoldsAccount(indexedDB, cryptoStorePrefixFor(userId, deviceId) + CRYPTO_DATA_SUFFIX))) return null
    const wasm = await import('@matrix-org/matrix-sdk-crypto-wasm')
    await wasm.initAsync()
    const handle = await wasm.StoreHandle.open(cryptoStorePrefixFor(userId, deviceId), undefined)
    let machine: InstanceType<typeof wasm.OlmMachine> | null = null
    try {
      // Refuses a store whose account is not this user and device: a second
      // guard behind the name match.
      machine = await wasm.OlmMachine.initFromStore(new wasm.UserId(userId), new wasm.DeviceId(deviceId), handle)
      // Every key, not only those missing here: a copy of a held key can be
      // better (an earlier first index), and freshKeys decides.
      return await machine.exportRoomKeys(() => true)
    } finally {
      machine?.close()
      handle.free()
    }
  },
}

type StoreRead = { kind: 'read'; keys: ExportedKey[] } | { kind: 'busy' } | { kind: 'failed' }

async function readEarlierStore(deps: RescueDeps, userId: string, deviceId: string): Promise<StoreRead> {
  let lost = false
  const lock = await acquireDeviceLock({
    locks: deps.locks ?? undefined,
    name: deviceLockName(userId, deviceId),
    // Never taken from a tab that holds it: that tab is a live sign-in.
    steal: false,
    onLost: () => { lost = true },
  })
  if (lock.kind !== 'held') return { kind: 'busy' }
  try {
    const json = await deps.engine.exportStore(userId, deviceId)
    // A store with no account holds no keys: read, and empty.
    const keys = json === null ? [] : parseExportedKeys(json)
    // Another tab took the device while it was read: what was read may be
    // from a store that tab is now writing. Leave it, as busy.
    if (lost) return { kind: 'busy' }
    return { kind: 'read', keys }
  } catch (err) {
    console.error('[key-rescue] could not read an earlier sign-in in this browser', err)
    return { kind: 'failed' }
  } finally {
    lock.release()
  }
}

function readDone(deps: RescueDeps, key: string): DoneRecord {
  try {
    return parseDone(deps.storage.get(key))
  } catch (err) {
    reportIgnored('key rescue: read done list', err)
    return parseDone(null)
  }
}

function writeDone(deps: RescueDeps, key: string, done: DoneRecord) {
  try {
    deps.storage.set(key, serialiseDone(done))
  } catch (err) {
    // Only costs a second look next start; freshKeys imports nothing twice.
    reportIgnored('key rescue: write done list', err)
  }
}

/** The rescue over the dependencies handed in. Rejects only if the import
 *  itself fails, and then records nothing as done. */
export async function rescueWith(deps: RescueDeps, lookAgain: boolean): Promise<RescueOutcome> {
  const { crypto, userId, deviceId } = deps
  if (!crypto || !userId || !deviceId) return { kind: 'unsupported', why: 'Encryption is not running in this browser.' }
  if (!deps.listDatabases) return { kind: 'unsupported', why: 'This browser cannot list what is stored in it.' }
  if (!deps.locks) return { kind: 'unsupported', why: 'This browser cannot tell whether another tab holds a sign-in.' }
  // Keys are only worth taking if they will be saved: without a connected
  // backup they would live in this sign-in alone, and be lost with it.
  if (!(await crypto.getActiveSessionBackupVersion())) return { kind: 'no-backup' }

  const names = await deps.listDatabases()
  const doneKey = doneDevicesKey(userId, deviceId)
  const done = readDone(deps, doneKey)
  const earlier = earlierDevicesInBrowser(names, userId, deviceId)
  const candidates = earlier.filter((d) => lookAgain || !done.devices.has(d))
  const already = earlier.length - candidates.length
  const base = { earlier: earlier.length, already, before: done.keys }
  if (candidates.length === 0) return { kind: 'done', ...base, looked: 0, busy: 0, failed: 0, keys: 0, messages: 0 }

  const have = heldIndex(parseExportedKeys(await crypto.exportRoomKeysAsJson()))
  let busy = 0
  let failed = 0
  const found: ExportedKey[] = []
  const read: string[] = []
  for (const dev of candidates) {
    const r = await readEarlierStore(deps, userId, dev)
    if (r.kind === 'busy') busy++
    else if (r.kind === 'failed') failed++
    else { found.push(...r.keys); read.push(dev) }
  }

  const fresh = freshKeys(found, have)
  let messages = 0
  if (fresh.length > 0) {
    messages = countOpened(deps.waiting(), new Set(fresh.map((k) => sessionRef(k.room_id, k.session_id))))
    // Importing retries the messages waiting for these keys, and marks the
    // keys as not yet backed up, so the backup uploader saves them. The
    // engine keeps the better of two copies of one key.
    await crypto.importRoomKeysAsJson(JSON.stringify(fresh))
  }
  // Only once the import has landed: a store whose keys were read but never
  // imported is looked in again next time.
  for (const d of read) done.devices.add(d)
  const total = done.keys === null ? (fresh.length > 0 ? fresh.length : null) : done.keys + fresh.length
  writeDone(deps, doneKey, { devices: done.devices, keys: total })
  return { kind: 'done', ...base, looked: candidates.length, busy, failed, keys: fresh.length, messages }
}

function browserDeps(client: MatrixClient): RescueDeps {
  const idb = typeof indexedDB === 'undefined' ? null : indexedDB
  return {
    crypto: client.getCrypto(),
    userId: client.getUserId(),
    deviceId: client.getDeviceId(),
    listDatabases: idb && typeof idb.databases === 'function'
      ? async () => (await idb.databases()).map((d) => d.name).filter((n): n is string => typeof n === 'string')
      : null,
    locks: typeof navigator !== 'undefined' && navigator.locks ? (navigator.locks as unknown as LockManagerLike) : null,
    engine: wasmEngine,
    // key is only ever doneDevicesKey (KEY_RESCUE_DONE_PREFIX), as declared in
    // checks/localKeys.check.ts.
    storage: { get: (key) => localStorage.getItem(key), set: (key, v) => localStorage.setItem(key, v) },
    waiting: () => waitingMessages(client),
  }
}

/** Run the rescue, once at a time per client. `lookAgain` also reads the
 *  earlier sign-ins already read in this browser. */
export function runKeyRescue(client: MatrixClient, lookAgain = false): Promise<RescueOutcome> {
  const slot = slotFor(client)
  if (slot.run) return slot.run
  publish(slot, { running: true, outcome: slot.state.outcome })
  const run = rescueWith(browserDeps(client), lookAgain).then(
    (outcome) => outcome,
    (err: unknown): RescueOutcome => {
      console.error('[key-rescue] failed', err)
      return { kind: 'failed' }
    },
  )
  slot.run = run
  run.then((outcome) => {
    slot.run = null
    publish(slot, { running: false, outcome })
  })
  return run
}

const NO_SUBSCRIBE = () => () => {}

/** The rescue's state for a row or a settings page. */
export function useKeyRescue(client: MatrixClient | null): RescueState {
  return useSyncExternalStore(
    client ? (l) => subscribeRescue(client, l) : NO_SUBSCRIBE,
    () => (client ? rescueState(client) : IDLE),
  )
}
