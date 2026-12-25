// Technetium Zero (Tc0): a mode in which Technetium writes nothing to this
// device. Canon: fourier-basis docs/design/TC_ZERO.md; plan and rulings on the
// board, posts #829, #831, #832.
//
// THE SEAM. Technetium has no storage layer of its own: thirty-odd modules
// call localStorage directly, the SDK is handed window.indexedDB, and the
// crypto engine (wasm) reads the global's `indexedDB` property from inside
// Rust. So the seam is the browser globals themselves, taken over here and
// nowhere else:
//
//   enter  copy every IndexedDB database and every localStorage and
//          sessionStorage key into in-memory stand-ins (fake-indexeddb, a
//          Map), then point the globals at the stand-ins. Every existing call
//          site -- SDK and wasm included -- now runs on memory unedited.
//   on     the NATIVE disk APIs throw a ZeroRefusal (the tripwire). The
//          stand-ins are other classes, so only something that kept a
//          reference from before the swap, or reached past it, can hit one --
//          and that is exactly the bug the refusal exists to name, loudly.
//   leave  Keep writes the memory back; Discard writes back only what
//          leaving Zero needs to stay signed in and consistent with the
//          server (ruling #831; exitPlan below says what), then the page
//          reloads onto disk.
//
// Nothing here erases anything already on disk: entering copies, it does not
// move. Pure functions take their factory and window as arguments, so the
// check suite runs them under Node against fake-indexeddb on both sides.
import {
  IDBFactory as MemIDBFactory,
  IDBKeyRange as MemIDBKeyRange,
  IDBDatabase as MemIDBDatabase,
  IDBObjectStore as MemIDBObjectStore,
  IDBIndex as MemIDBIndex,
  IDBCursor as MemIDBCursor,
  IDBCursorWithValue as MemIDBCursorWithValue,
  IDBRequest as MemIDBRequest,
  IDBOpenDBRequest as MemIDBOpenDBRequest,
  IDBTransaction as MemIDBTransaction,
  IDBVersionChangeEvent as MemIDBVersionChangeEvent,
} from 'fake-indexeddb'
import { CRYPTO_STORE_PREFIX } from './storeNames'
import { SESSION_KEY } from './session'

// ---------------------------------------------------------------------------
// The refusal.

export class ZeroRefusal extends Error {
  constructor(what: string) {
    super(
      `Zero mode refused a write to this device (${what}). While Zero is on Technetium writes nothing here; ` +
      'this write reached past Zero\'s in-memory storage, which is a bug to report. Leave Zero to write again.',
    )
    this.name = 'ZeroRefusal'
  }
}

// ---------------------------------------------------------------------------
// localStorage / sessionStorage in memory. The interface every call site
// uses (no call site indexes storage with brackets; checks/zero.check.ts
// keeps it so).

export class MemoryStorage {
  #m = new Map<string, string>()
  static from(s: { length: number; key(i: number): string | null; getItem(k: string): string | null } | null | undefined): MemoryStorage {
    const out = new MemoryStorage()
    if (!s) return out
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)
      if (k === null) continue
      const v = s.getItem(k)
      if (v !== null) out.#m.set(k, v)
    }
    return out
  }
  get length(): number { return this.#m.size }
  key(i: number): string | null { return [...this.#m.keys()][i] ?? null }
  getItem(k: string): string | null { return this.#m.has(String(k)) ? this.#m.get(String(k))! : null }
  setItem(k: string, v: string): void { this.#m.set(String(k), String(v)) }
  removeItem(k: string): void { this.#m.delete(String(k)) }
  clear(): void { this.#m.clear() }
  entries(): [string, string][] { return [...this.#m.entries()] }
}

// ---------------------------------------------------------------------------
// IndexedDB: snapshot a database (schema and every record) and write one.

export type IndexSnap = { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }
export type StoreSnap = {
  name: string
  keyPath: string | string[] | null
  autoIncrement: boolean
  indexes: IndexSnap[]
  keys: IDBValidKey[]
  values: unknown[]
}
export type DbSnap = { name: string; version: number; stores: StoreSnap[] }

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('an IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('an IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('an IndexedDB transaction was aborted'))
  })
}

export async function listDatabases(f: IDBFactory): Promise<string[]> {
  if (typeof f.databases !== 'function') {
    throw new Error('This browser cannot list its IndexedDB databases, so Zero cannot copy them. Use a current Firefox or Chromium.')
  }
  return (await f.databases()).map((d) => d.name ?? '').filter(Boolean)
}

function openDb(f: IDBFactory, name: string, version?: number, upgrade?: (db: IDBDatabase, tx: IDBTransaction) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = version === undefined ? f.open(name) : f.open(name, version)
    r.onupgradeneeded = () => { if (upgrade) upgrade(r.result, r.transaction!) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error(`IndexedDB database ${name} would not open`))
    r.onblocked = () => reject(new Error(`IndexedDB database ${name} is held open by another tab; close it and try again`))
  })
}

export async function snapshotDb(f: IDBFactory, name: string): Promise<DbSnap> {
  const db = await openDb(f, name)
  try {
    const names = Array.from(db.objectStoreNames)
    const stores: StoreSnap[] = []
    if (names.length) {
      const tx = db.transaction(names, 'readonly')
      for (const n of names) {
        const os = tx.objectStore(n)
        const indexes = Array.from(os.indexNames).map((i) => {
          const ix = os.index(i)
          return { name: i, keyPath: ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry }
        })
        const [keys, values] = await Promise.all([done(os.getAllKeys()), done(os.getAll())])
        stores.push({ name: n, keyPath: os.keyPath, autoIncrement: os.autoIncrement, indexes, keys, values })
      }
      await txDone(tx)
    }
    return { name, version: db.version, stores }
  } finally {
    db.close()
  }
}

export async function snapshotAll(f: IDBFactory, only?: (name: string) => boolean): Promise<DbSnap[]> {
  const out: DbSnap[] = []
  for (const n of await listDatabases(f)) if (!only || only(n)) out.push(await snapshotDb(f, n))
  return out
}

// Write a snapshot into `f`: the schema first (creating what is missing),
// then each store replaced whole. `skip` names stores left exactly as they
// are in the target.
export async function writeDb(f: IDBFactory, snap: DbSnap, skip: (store: string) => boolean = () => false): Promise<void> {
  const want = new Map(snap.stores.map((s) => [s.name, s]))
  const db = await openDb(f, snap.name, snap.version, (d, tx) => {
    for (const s of snap.stores) {
      const os = d.objectStoreNames.contains(s.name)
        ? tx.objectStore(s.name)
        : d.createObjectStore(s.name, { keyPath: s.keyPath, autoIncrement: s.autoIncrement })
      for (const ix of s.indexes) {
        if (!os.indexNames.contains(ix.name)) os.createIndex(ix.name, ix.keyPath, { unique: ix.unique, multiEntry: ix.multiEntry })
      }
    }
    for (const n of Array.from(d.objectStoreNames)) if (!want.has(n)) d.deleteObjectStore(n)
  })
  try {
    const names = snap.stores.map((s) => s.name).filter((n) => !skip(n))
    if (!names.length) return
    const tx = db.transaction(names, 'readwrite')
    for (const n of names) {
      const s = want.get(n)!
      const os = tx.objectStore(n)
      os.clear()
      for (let i = 0; i < s.values.length; i++) {
        if (s.keyPath === null) os.put(s.values[i], s.keys[i])
        else os.put(s.values[i])
      }
    }
    await txDone(tx)
  } finally {
    db.close()
  }
}

export function deleteDb(f: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = f.deleteDatabase(name)
    r.onsuccess = () => resolve()
    r.onerror = () => reject(r.error ?? new Error(`IndexedDB database ${name} could not be deleted`))
    r.onblocked = () => reject(new Error(`IndexedDB database ${name} is held open by another tab; close it and try again`))
  })
}

// ---------------------------------------------------------------------------
// Leaving: what each exit writes (ruling #831, proposal #832).
//
// DISCARD drops Zero's state but leaving Zero is not within Zero: it writes
// the live session record (so the user stays signed in) and the crypto
// store's DEVICE state -- account, Olm sessions, tracked devices, secrets --
// without which the next one-time-key upload collides with keys the server
// already holds. The room keys received in Zero are NOT written: they are the
// record of what was read, and those messages are readable here afterwards
// only through key backup (TC_ZERO.md section 3).
// KEEP writes everything back, deletions included.
// END (Discard with the DEVELOPMENTAL "End my session when I leave Zero" on,
// ruling #831 item 2) writes nothing of Zero's; the caller then signs the
// session out through Log out's own path (endSession('logout')), which clears
// its record on disk and ends this browser's session at the sign-in server.

export const ROOM_KEY_STORE = /^(inbound_group_sessions\d*|outbound_group_sessions\d*|received_room_key_bundles\d*)$/
export const isCryptoDb = (name: string) => name.startsWith(CRYPTO_STORE_PREFIX)

export type ExitChoice = 'discard' | 'keep' | 'end'
export type ExitPlan = {
  write: { name: string; skipRoomKeys: boolean }[]
  remove: string[]
  storage: 'all' | string[]
}

export function exitPlan(choice: ExitChoice, memDbs: string[], realDbs: string[]): ExitPlan {
  if (choice === 'keep') {
    return {
      write: memDbs.map((name) => ({ name, skipRoomKeys: false })),
      remove: realDbs.filter((n) => !memDbs.includes(n)),
      storage: 'all',
    }
  }
  if (choice === 'end') return { write: [], remove: [], storage: [] }
  return {
    write: memDbs.filter(isCryptoDb).map((name) => ({ name, skipRoomKeys: true })),
    remove: [],
    storage: [SESSION_KEY],
  }
}

// ---------------------------------------------------------------------------
// The window: the swap and the tripwire. `Win` is the slice of a window this
// module touches, so the check suite can hand it a plain object.

type Proto = Record<string, unknown>
export type Win = Record<string, unknown> & {
  indexedDB: IDBFactory
  localStorage: unknown
  sessionStorage: unknown
  fetch: typeof fetch
  document?: { cookie: string }
}

const IDB_GLOBALS: [string, unknown][] = [
  ['IDBFactory', MemIDBFactory], ['IDBKeyRange', MemIDBKeyRange], ['IDBDatabase', MemIDBDatabase],
  ['IDBObjectStore', MemIDBObjectStore], ['IDBIndex', MemIDBIndex], ['IDBCursor', MemIDBCursor],
  ['IDBCursorWithValue', MemIDBCursorWithValue], ['IDBRequest', MemIDBRequest],
  ['IDBOpenDBRequest', MemIDBOpenDBRequest], ['IDBTransaction', MemIDBTransaction],
  ['IDBVersionChangeEvent', MemIDBVersionChangeEvent],
]

// Every native method that writes to disk, by the global whose prototype
// carries it. A create:true on a directory or file handle writes too.
const WRITERS: [string, string[]][] = [
  ['Storage', ['setItem', 'removeItem', 'clear']],
  ['IDBFactory', ['open', 'deleteDatabase']],
  ['IDBObjectStore', ['put', 'add', 'delete', 'clear', 'createIndex', 'deleteIndex']],
  ['IDBCursor', ['update', 'delete']],
  ['CacheStorage', ['open', 'delete']],
  ['Cache', ['put', 'add', 'addAll', 'delete']],
  ['FileSystemFileHandle', ['createWritable', 'createSyncAccessHandle', 'move', 'remove']],
  ['FileSystemDirectoryHandle', ['removeEntry']],
  ['StorageManager', ['getDirectory', 'persist']],
]
const CREATE_ON_ASK: [string, string[]][] = [['FileSystemDirectoryHandle', ['getFileHandle', 'getDirectoryHandle']]]

export type Refusal = { what: string; at: number }

// Install the tripwire on the NATIVE prototypes; returns the undo. Must run
// BEFORE swapGlobals, which replaces the IDB globals this reads.
export function installTripwire(win: Win, onRefuse: (r: Refusal, err: ZeroRefusal) => void): () => void {
  const undo: (() => void)[] = []
  const refuse = (what: string): never => {
    const err = new ZeroRefusal(what)
    onRefuse({ what, at: Date.now() }, err)
    throw err
  }
  const patch = (proto: Proto, name: string, wrap: (orig: (...a: unknown[]) => unknown) => (...a: unknown[]) => unknown) => {
    const d = Object.getOwnPropertyDescriptor(proto, name)
    if (!d || typeof d.value !== 'function') return
    const orig = d.value as (...a: unknown[]) => unknown
    Object.defineProperty(proto, name, { ...d, value: wrap(orig) })
    undo.push(() => Object.defineProperty(proto, name, d))
  }
  for (const [cls, methods] of WRITERS) {
    const proto = (win[cls] as { prototype?: Proto } | undefined)?.prototype
    if (!proto) continue
    for (const m of methods) patch(proto, m, () => () => refuse(`${cls}.${m}`))
  }
  for (const [cls, methods] of CREATE_ON_ASK) {
    const proto = (win[cls] as { prototype?: Proto } | undefined)?.prototype
    if (!proto) continue
    for (const m of methods) {
      patch(proto, m, (orig) => function (this: unknown, ...a: unknown[]) {
        if ((a[1] as { create?: boolean } | undefined)?.create) refuse(`${cls}.${m} with create`)
        return orig.apply(this, a)
      })
    }
  }
  const doc = win.document
  if (doc) {
    const proto = Object.getPrototypeOf(Object.getPrototypeOf(doc) ?? {}) as Proto | null
    const owner = [Object.getPrototypeOf(doc) as Proto, proto].find((p) => p && Object.getOwnPropertyDescriptor(p, 'cookie'))
    const d = owner ? Object.getOwnPropertyDescriptor(owner, 'cookie') : undefined
    if (d?.get) {
      Object.defineProperty(doc, 'cookie', {
        configurable: true,
        get: () => d.get!.call(doc),
        set: () => refuse('document.cookie'),
      })
      undo.push(() => { delete (doc as { cookie?: string }).cookie })
    }
  }
  return () => { for (const u of undo.reverse()) u() }
}

export type ZeroStores = { indexedDB: IDBFactory; local: MemoryStorage; session: MemoryStorage }

// Point the globals at the in-memory stand-ins, and make every fetch skip the
// HTTP disk cache (cache: 'no-store' neither reads nor writes it, through
// redirects -- the Fetch spec's own definition). Returns the undo.
export function swapGlobals(win: Win, stores: ZeroStores): () => void {
  const undo: (() => void)[] = []
  const set = (name: string, value: unknown) => {
    const had = Object.prototype.hasOwnProperty.call(win, name)
    const d = Object.getOwnPropertyDescriptor(win, name)
    Object.defineProperty(win, name, { configurable: true, enumerable: true, writable: true, value })
    undo.push(() => { if (had && d) Object.defineProperty(win, name, d); else delete win[name] })
  }
  set('indexedDB', stores.indexedDB)
  for (const [name, value] of IDB_GLOBALS) set(name, value)
  set('localStorage', stores.local)
  set('sessionStorage', stores.session)
  const realFetch = win.fetch
  set('fetch', ((input: RequestInfo | URL, init?: RequestInit) =>
    realFetch.call(win, input, { ...(init ?? {}), cache: 'no-store' })) as typeof fetch)
  return () => { for (const u of undo.reverse()) u() }
}

// ---------------------------------------------------------------------------
// One Zero session, from copy to exit.

export type ZeroProgress = (step: string, done: number, total: number) => void

export type ZeroSession = {
  stores: ZeroStores
  refusals: Refusal[]
  // Undo the swap and the tripwire, then write per `choice`. The caller
  // reloads the page after: every module re-reads disk.
  leave(choice: ExitChoice, progress?: ZeroProgress): Promise<void>
  // The page is going away (a reload, a closed tab) and nothing async will
  // finish: undo the swap and write the session record alone, synchronously,
  // so the user is still signed in when the page comes back. The crypto
  // store cannot be written in time; that is why the page asks first.
  leaveNow(): void
}

export async function enterZero(win: Win, onRefuse: (r: Refusal, err: ZeroRefusal) => void, progress: ZeroProgress = () => {}): Promise<ZeroSession> {
  const real = win.indexedDB
  const names = await listDatabases(real)
  const mem = new MemIDBFactory() as unknown as IDBFactory
  let n = 0
  for (const name of names) {
    progress('Copying into memory', n, names.length)
    await writeDb(mem, await snapshotDb(real, name))
    n++
  }
  progress('Copying into memory', n, names.length)
  const stores: ZeroStores = {
    indexedDB: mem,
    local: MemoryStorage.from(win.localStorage as Storage),
    session: MemoryStorage.from(win.sessionStorage as Storage),
  }
  const refusals: Refusal[] = []
  const untrip = installTripwire(win, (r, err) => { refusals.push(r); onRefuse(r, err) })
  const unswap = swapGlobals(win, stores)
  let left = false
  const restore = () => { unswap(); untrip() }
  return {
    stores,
    refusals,
    async leave(choice, prog = () => {}) {
      if (left) throw new Error('This Zero session has already been left.')
      left = true
      restore()
      const realDbs = await listDatabases(real)
      const memDbs = await listDatabases(mem)
      const plan = exitPlan(choice, memDbs, realDbs)
      const total = plan.write.length + plan.remove.length + 1
      let i = 0
      for (const w of plan.write) {
        prog('Writing to this device', i++, total)
        await writeDb(real, await snapshotDb(mem, w.name), w.skipRoomKeys ? (s) => ROOM_KEY_STORE.test(s) : undefined)
      }
      for (const name of plan.remove) {
        prog('Writing to this device', i++, total)
        await deleteDb(real, name)
      }
      prog('Writing to this device', i, total)
      const ls = win.localStorage as Storage
      if (plan.storage === 'all') {
        const keep = new Map(stores.local.entries())
        const gone: string[] = []
        for (let j = 0; j < ls.length; j++) { const k = ls.key(j); if (k !== null && !keep.has(k)) gone.push(k) }
        for (const k of gone) ls.removeItem(k)
        for (const [k, v] of keep) ls.setItem(k, v)
      } else {
        for (const k of plan.storage) {
          const v = stores.local.getItem(k)
          if (v === null) ls.removeItem(k)
          else ls.setItem(k, v)
        }
      }
      prog('Writing to this device', total, total)
    },
    leaveNow() {
      if (left) return
      left = true
      restore()
      const v = stores.local.getItem(SESSION_KEY)
      const ls = win.localStorage as Storage
      if (v === null) ls.removeItem(SESSION_KEY)
      else ls.setItem(SESSION_KEY, v)
    },
  }
}
