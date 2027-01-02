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
// so a store some live tab still holds is left alone and counted as such.
import { useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { acquireDeviceLock, deviceLockName, type LockManagerLike } from './deviceLock'
import {
  countOpened,
  doneDevicesKey,
  earlierDevicesInBrowser,
  freshKeys,
  parseDone,
  parseExportedKeys,
  serialiseDone,
  sessionRef,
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

type StoreRead = { kind: 'read'; keys: ExportedKey[] } | { kind: 'busy' } | { kind: 'failed' }

async function readEarlierStore(userId: string, deviceId: string, have: ReadonlySet<string>): Promise<StoreRead> {
  let lost = false
  const lock = await acquireDeviceLock({
    locks: navigator.locks as unknown as LockManagerLike,
    name: deviceLockName(userId, deviceId),
    steal: false,
    onLost: () => { lost = true },
  })
  if (lock.kind !== 'held') return { kind: 'busy' }
  try {
    // The SDK's own copy of the crypto engine: the same dynamic import it
    // uses, so this shares its chunk and its loaded module.
    const wasm = await import('@matrix-org/matrix-sdk-crypto-wasm')
    await wasm.initAsync()
    const handle = await wasm.StoreHandle.open(cryptoStorePrefixFor(userId, deviceId), undefined)
    let machine: InstanceType<typeof wasm.OlmMachine> | null = null
    try {
      // Refuses a store whose account is not this user and device: a second
      // guard behind the name match.
      machine = await wasm.OlmMachine.initFromStore(new wasm.UserId(userId), new wasm.DeviceId(deviceId), handle)
      const json = await machine.exportRoomKeys((s) => !have.has(sessionRef(s.roomId.toString(), s.sessionId)))
      if (lost) return { kind: 'busy' }
      return { kind: 'read', keys: parseExportedKeys(json) }
    } finally {
      machine?.close()
      handle.free()
    }
  } catch (err) {
    console.error('[key-rescue] could not read an earlier sign-in in this browser', err)
    return { kind: 'failed' }
  } finally {
    lock.release()
  }
}

function readDone(key: string): Set<string> {
  try {
    return parseDone(localStorage.getItem(key))
  } catch (err) {
    reportIgnored('key rescue: read done list', err)
    return new Set()
  }
}

function writeDone(key: string, done: ReadonlySet<string>) {
  try {
    localStorage.setItem(key, serialiseDone(done))
  } catch (err) {
    // Only costs a second look next start; freshKeys imports nothing twice.
    reportIgnored('key rescue: write done list', err)
  }
}

async function rescue(client: MatrixClient, lookAgain: boolean): Promise<RescueOutcome> {
  const crypto = client.getCrypto()
  const userId = client.getUserId()
  const deviceId = client.getDeviceId()
  if (!crypto || !userId || !deviceId) return { kind: 'unsupported', why: 'Encryption is not running in this browser.' }
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return { kind: 'unsupported', why: 'This browser cannot list what is stored in it.' }
  }
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return { kind: 'unsupported', why: 'This browser cannot tell whether another tab holds a sign-in.' }
  }
  // Keys are only worth taking if they will be saved: without a connected
  // backup they would live in this sign-in alone, and be lost with it.
  if (!(await crypto.getActiveSessionBackupVersion())) return { kind: 'no-backup' }

  const names = (await indexedDB.databases()).map((d) => d.name).filter((n): n is string => typeof n === 'string')
  const doneKey = doneDevicesKey(userId, deviceId)
  const done = readDone(doneKey)
  const candidates = earlierDevicesInBrowser(names, userId, deviceId).filter((d) => lookAgain || !done.has(d))
  if (candidates.length === 0) return { kind: 'done', looked: 0, busy: 0, failed: 0, keys: 0, messages: 0 }

  const have = new Set(parseExportedKeys(await crypto.exportRoomKeysAsJson()).map((k) => sessionRef(k.room_id, k.session_id)))
  let busy = 0
  let failed = 0
  const found: ExportedKey[] = []
  const read: string[] = []
  for (const dev of candidates) {
    const r = await readEarlierStore(userId, dev, have)
    if (r.kind === 'busy') busy++
    else if (r.kind === 'failed') failed++
    else { found.push(...r.keys); read.push(dev) }
  }

  const fresh = freshKeys(found, have)
  let messages = 0
  if (fresh.length > 0) {
    messages = countOpened(waitingMessages(client), new Set(fresh.map((k) => sessionRef(k.room_id, k.session_id))))
    // Importing retries the messages waiting for these keys, and marks the
    // keys as not yet backed up, so the backup uploader saves them.
    await crypto.importRoomKeysAsJson(JSON.stringify(fresh))
  }
  // Only once the import has landed: a store whose keys were read but never
  // imported is looked in again next time.
  for (const d of read) done.add(d)
  writeDone(doneKey, done)
  return { kind: 'done', looked: candidates.length, busy, failed, keys: fresh.length, messages }
}

/** Run the rescue, once at a time per client. `lookAgain` also reads the
 *  earlier sign-ins already read in this browser. */
export function runKeyRescue(client: MatrixClient, lookAgain = false): Promise<RescueOutcome> {
  const slot = slotFor(client)
  if (slot.run) return slot.run
  publish(slot, { running: true, outcome: slot.state.outcome })
  const run = rescue(client, lookAgain).then(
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
