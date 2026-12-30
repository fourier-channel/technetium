import type { BrowserCopy } from './listingStore'
import type { StoredThumb, ThumbStore } from './thumbs'
import { markOf, matchPicked, pickedStat, pickedTree, type PickedMark } from './pickedFolder'
import { dropFolder, emptyBrowse, readBrowse, type BrowseState } from './browseQueue'

// ---------------------------------------------------------------------------
// The folders QuickQueue has been given, remembered on this device.
//
// A File System Access directory handle can be stored in IndexedDB and read
// back after a reload; what does NOT survive is the permission, which the
// browser keeps on its own terms (master reference sec 22.12-22.13: Chrome on
// a PC with "Allow on every visit" brings it back with no click; Android
// Chrome needs one tap per folder after every restart). So the handle is kept
// here and its permission is asked afresh every time (queryPermission), never
// assumed.
//
// The handle names the folder, never the path: the browser does not reveal
// where on disk it is, and nothing here stores more than the folder's own
// name. Purge (client/browserPurge.ts) deletes this database today, as it
// does every database but the keys; tc.152 step 6 makes it a checklist entry.
// ---------------------------------------------------------------------------

// The parts of File System Access this uses that TypeScript's DOM library does
// not declare yet (the permission pair, the picker, async iteration), and the
// write half the folder index uses (scan.ts writes `.quickqueue/` with it).
export interface QqDirHandle {
  readonly kind: 'directory'
  readonly name: string
  isSameEntry(other: QqDirHandle): Promise<boolean>
  queryPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  values(): AsyncIterable<QqDirHandle | QqFileHandle>
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<QqDirHandle>
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<QqFileHandle>
}

export interface QqFileHandle {
  readonly kind: 'file'
  readonly name: string
  getFile(): Promise<File>
  createWritable(opts?: { keepExistingData?: boolean }): Promise<QqWritable>
}

export interface QqWritable {
  seek(position: number): Promise<void>
  write(data: Uint8Array): Promise<void>
  truncate(size: number): Promise<void>
  close(): Promise<void>
  abort(): Promise<void>
}

type Picker = (opts: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<QqDirHandle>

export function folderAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window && typeof indexedDB !== 'undefined'
}

/** Opens the system folder picker. Must run inside a click (user activation).
 *  Read only: step 1 shows folders and writes nothing into them. */
export async function pickFolder(): Promise<QqDirHandle> {
  const picker = (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker
  return picker({ id: 'quickqueue', mode: 'read' })
}

export interface StoredRoot {
  id: number
  name: string
  /** For a folder chosen with the browser's picker (pickedFolder.ts), this
   *  visit's snapshot of it, or, before it is chosen again, a handle whose
   *  read permission is 'prompt': the panel then asks for it again. */
  handle: QqDirHandle
  /** Set for a folder chosen with the browser's picker: no handle is stored,
   *  only the folder's name and this fingerprint of its listing. */
  picked?: PickedMark
}

/** A row as stored: a File System Access folder keeps its handle; a picked
 *  one keeps none (a snapshot cannot be stored, and would be stale). */
interface RootRow { id: number; name: string; handle?: QqDirHandle; picked?: PickedMark }

/** This visit's snapshot of each picked folder chosen again, by root id, and
 *  the size and time of each of its files. Gone with the page, on purpose:
 *  the browser hands a folder over for one visit (pickedFolder.ts). */
const chosen = new Map<number, { handle: QqDirHandle; stat: (path: string) => { size: number; mtime: number } | undefined }>()

function notChosenYet(name: string): QqDirHandle {
  const refuse = () => Promise.reject(new DOMException(`"${name}" has not been chosen again on this visit`, 'NotAllowedError'))
  return {
    kind: 'directory',
    name,
    isSameEntry: async () => false,
    queryPermission: async () => 'prompt',
    requestPermission: async () => 'prompt',
    values: () => ({ [Symbol.asyncIterator]: () => ({ next: refuse }) }),
    getDirectoryHandle: refuse,
    getFileHandle: refuse,
  }
}

function asRoot(r: RootRow): StoredRoot {
  if (r.handle) return { id: r.id, name: r.name, handle: r.handle }
  return { id: r.id, name: r.name, handle: chosen.get(r.id)?.handle ?? notChosenYet(r.name), picked: r.picked }
}

/** A picked folder's size and time per file, on the visit it was chosen. */
export function pickedStatFor(id: number): ((path: string) => { size: number; mtime: number } | undefined) | undefined {
  return chosen.get(id)?.stat
}

const DB_NAME = 'technetium-quickqueue'
const STORE = 'roots'
/** A folder's index kept in this browser, for a folder QuickQueue may not
 *  write (QQ_FOLDER_INDEX.md sec 4). Keyed by the root's id. */
const KEPT = 'kept'
/** Each folder's saved listing in this browser (listingStore.ts), keyed by
 *  the root's id. */
const LISTINGS = 'listings'
/** Thumbnails made from the folders' pictures (thumbs.ts), keyed by
 *  `<root id>/<folder path>/<file name>`, indexed by when each was last used. */
const THUMBS = 'thumbs'
const THUMBS_USED = 'at'
/** The browse queues, the bin and the undo list (browseQueue.ts): one
 *  record, BROWSE_ID, holding the whole state. */
const BROWSE = 'browse'
const BROWSE_ID = 'state'
/** Rows holding a saved browse state that could not be read, kept as they were. */
const UNREADABLE = 'unreadable-'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // v2 adds the kept store, v3 the listings, v4 the thumbnails, v5 the browse
    // state. Each step only creates what is missing, so every older store and
    // its records carry over (checks/qqBrowseStore.check.ts). Every connection
    // here closes after its one transaction, so an upgrade is never blocked by
    // another tab for long.
    const req = indexedDB.open(DB_NAME, 5)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
      if (!db.objectStoreNames.contains(KEPT)) db.createObjectStore(KEPT, { keyPath: 'rootId' })
      if (!db.objectStoreNames.contains(LISTINGS)) db.createObjectStore(LISTINGS, { keyPath: 'rootId' })
      if (!db.objectStoreNames.contains(THUMBS)) {
        db.createObjectStore(THUMBS, { keyPath: 'key' }).createIndex(THUMBS_USED, 'at')
      }
      if (!db.objectStoreNames.contains(BROWSE)) db.createObjectStore(BROWSE, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB refused to open'))
  })
}

/** One transaction over `stores`; resolves when it commits. `fn` may chain
 *  requests inside it. */
async function withTx<T>(stores: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => () => T): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode)
      const result = fn(tx)
      tx.oncomplete = () => resolve(result())
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    })
  } finally {
    db.close()
  }
}

function withStore<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return withTx([store], mode, (tx) => {
    const req = fn(tx.objectStore(store))
    return () => req.result
  })
}

export async function listRoots(): Promise<StoredRoot[]> {
  const rows = await withStore<RootRow[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<RootRow[]>)
  return rows.sort((a, b) => a.id - b.id).map(asRoot)
}

/** Remembers a picked folder. Picking one already remembered returns that one
 *  rather than a second copy of it. */
export async function addRoot(handle: QqDirHandle): Promise<StoredRoot> {
  for (const r of await listRoots()) {
    if (r.picked) continue
    try {
      if (await r.handle.isSameEntry(handle)) return r
    } catch {
      // A handle that can no longer be compared is not this one.
    }
  }
  const id = await withStore<IDBValidKey>(STORE, 'readwrite', (s) => s.add({ name: handle.name, handle }))
  return { id: Number(id), name: handle.name, handle }
}

/**
 * Remembers a folder chosen with the browser's picker, for this visit and by
 * fingerprint after it. A remembered folder of the same name whose
 * fingerprint mostly matches is this one again (pickedFolder.ts matchPicked):
 * its kept index and thumbnails are used again. `prefer` is the folder the
 * user asked to choose again. The fingerprint is refreshed on every choice,
 * so a folder that changes a little at a time stays known.
 */
export async function addPickedRoot(name: string, files: Map<string, File>, prefer?: number): Promise<{ root: StoredRoot; known: boolean }> {
  const rows = await withStore<RootRow[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<RootRow[]>)
  const paths = [...files.keys()]
  const picked = markOf(paths)
  const match = matchPicked(name, paths, rows, prefer)
  let id: number
  if (match !== null) {
    id = match
    await withStore<IDBValidKey>(STORE, 'readwrite', (s) => s.put({ id, name, picked } satisfies RootRow))
  } else {
    id = Number(await withStore<IDBValidKey>(STORE, 'readwrite', (s) => s.add({ name, picked })))
  }
  chosen.set(id, { handle: pickedTree(name, files), stat: pickedStat(files) })
  return { root: asRoot({ id, name, picked }), known: match !== null }
}

/** Every thumbnail key of one root: `<id>/` and anything after it. */
function rootThumbs(id: number): IDBKeyRange {
  return IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)
}

/** Forgets a folder, and the index, listing and thumbnails this browser kept
 *  for it. Its pictures leave the queues, the bin and the undo list. A saved
 *  browse state that cannot be read may still name this folder's files and
 *  cannot be cut down to the rest, so it is dropped too, with every copy kept
 *  of one; `unreadableDropped` counts them so the notice can say so. */
export async function forgetRoot(id: number): Promise<{ unreadableDropped: number }> {
  chosen.delete(id)
  let unreadableDropped = 0
  await withTx([STORE, KEPT, LISTINGS, THUMBS, BROWSE], 'readwrite', (tx) => {
    tx.objectStore(STORE).delete(id)
    tx.objectStore(KEPT).delete(id)
    tx.objectStore(LISTINGS).delete(id)
    tx.objectStore(THUMBS).delete(rootThumbs(id))
    const browse = tx.objectStore(BROWSE)
    const got = browse.getAll() as IDBRequest<BrowseRow[]>
    got.onsuccess = () => {
      for (const row of got.result) {
        const state = row.id === BROWSE_ID ? readBrowse(row.state) : null
        if (state) {
          browse.put({ id: BROWSE_ID, state: dropFolder(state, String(id)) } satisfies BrowseRow)
        } else if (row.id === BROWSE_ID || row.id.startsWith(UNREADABLE)) {
          browse.delete(row.id)
          unreadableDropped += 1
        }
      }
    }
    return () => undefined
  })
  return { unreadableDropped }
}

/** What the panel says when this browser's storage for QuickQueue will not
 *  open. A VersionError means a newer release of this site already upgraded
 *  it and this page is older. For a tab left open across a release, a reload
 *  is the fix. For a release taken back it is not: the reload serves the same
 *  older page, and QuickQueue opens again with the next release. The line
 *  covers both. The data is not lost either way. */
export const STORAGE_NEWER = 'A newer version of this site has opened QuickQueue in this browser. Reload this page to keep going. If you still see this after a reload, QuickQueue comes back with the next update; nothing you saved is lost.'
export const STORAGE_REFUSED = 'This browser would not open its storage for QuickQueue, so no folder is remembered. Private windows do this; a normal window keeps folders.'
export function storageProblem(e: unknown): string {
  const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined
  return name === 'VersionError' ? STORAGE_NEWER : STORAGE_REFUSED
}

// --- The index kept in this browser -------------------------------------------

/**
 * Where a folder's index is kept when QuickQueue may not write `.quickqueue/`
 * into it: the same segment bytes, in this browser (scan.ts). Other devices
 * cannot see it, so they scan the folder again; the panel says so.
 */
export interface Keeper {
  /** The kept segment, or null when nothing is kept. */
  read(): Promise<Uint8Array | null>
  /** Replaces everything from `offset` on with `bytes`, all or nothing. */
  writeAt(offset: number, bytes: Uint8Array): Promise<void>
  /** Removes it, once its records are in the folder. */
  drop(): Promise<void>
}

interface KeptRow { rootId: number; bytes: Uint8Array }

export function browserKeeper(rootId: number): Keeper {
  return {
    read: () => withStore<KeptRow | undefined>(KEPT, 'readonly', (s) => s.get(rootId) as IDBRequest<KeptRow | undefined>)
      .then((row) => (row ? row.bytes : null)),
    // Read and write in ONE transaction, so a failure leaves the row as it was
    // and two writers can never interleave.
    writeAt: (offset, bytes) => withTx([KEPT], 'readwrite', (tx) => {
      const s = tx.objectStore(KEPT)
      const get = s.get(rootId) as IDBRequest<KeptRow | undefined>
      get.onsuccess = () => {
        const old = get.result?.bytes ?? new Uint8Array(0)
        if (offset > old.length) { tx.abort(); return }
        const next = new Uint8Array(offset + bytes.length)
        next.set(old.subarray(0, offset))
        next.set(bytes, offset)
        s.put({ rootId, bytes: next } satisfies KeptRow)
      }
      return () => undefined
    }),
    drop: () => withStore<undefined>(KEPT, 'readwrite', (s) => s.delete(rootId) as IDBRequest<undefined>),
  }
}

// --- The listing kept in this browser ------------------------------------------

interface ListingRow { rootId: number; bytes: Uint8Array }

/** This browser's copy of a folder's saved listing (listingStore.ts). */
export function browserListing(rootId: number): BrowserCopy {
  return {
    read: () => withStore<ListingRow | undefined>(LISTINGS, 'readonly', (s) => s.get(rootId) as IDBRequest<ListingRow | undefined>)
      .then((row) => (row ? row.bytes : null)),
    write: (bytes) => withStore<IDBValidKey>(LISTINGS, 'readwrite', (s) => s.put({ rootId, bytes } satisfies ListingRow)).then(() => undefined),
  }
}

// --- The browse queues and bin, per browser ----------------------------------

interface BrowseRow { id: string; state: unknown }

/** The browse state kept in this browser. A saved state that cannot be read
 *  is never read as nothing saved and never written over: load() gives the
 *  empty state with `unreadableKept` counting it, and the next change first
 *  moves it to a row of its own (`unreadable-<time>`), in the same
 *  transaction, and keeps it there. The screen says how many are kept.
 *  Forgetting a folder drops them (forgetRoot).
 *
 *  A change is applied to what is STORED, not to a state loaded earlier: the
 *  read, `fn` and the write are one transaction, so two tabs each changing
 *  the queues both keep their change. `fn` must be synchronous (the
 *  transaction ends at the first await); what it returns is resolved, and if
 *  it throws nothing is written and the change rejects with its error.
 *  What `fn` returns is read back (readBrowse) before anything is written: a
 *  state that would not load, from an async `fn`, a bug or a cast, is
 *  refused, the change rejects saying so, and the stored state is left as it
 *  was. */
export function browserBrowse(): {
  load: () => Promise<{ state: BrowseState; unreadableKept: number }>
  change: <T extends { state: BrowseState }>(fn: (current: BrowseState) => T) => Promise<T>
} {
  return {
    load: () => withStore<BrowseRow[]>(BROWSE, 'readonly', (s) => s.getAll() as IDBRequest<BrowseRow[]>)
      .then((rows) => {
        const row = rows.find((r) => r.id === BROWSE_ID)
        const copies = rows.filter((r) => r.id.startsWith(UNREADABLE)).length
        const state = row ? readBrowse(row.state) : null
        if (state) return { state, unreadableKept: copies }
        return { state: emptyBrowse(), unreadableKept: copies + (row ? 1 : 0) }
      }),
    change: async <T extends { state: BrowseState }>(fn: (current: BrowseState) => T): Promise<T> => {
      let failed: { error: unknown } | null = null
      let next: T | null = null
      try {
        await withTx([BROWSE], 'readwrite', (tx) => {
          const s = tx.objectStore(BROWSE)
          const got = s.get(BROWSE_ID) as IDBRequest<BrowseRow | undefined>
          got.onsuccess = () => {
            const stored = got.result ? readBrowse(got.result.state) : null
            try {
              next = fn(stored ?? emptyBrowse())
            } catch (error) {
              failed = { error }
              tx.abort()
              return
            }
            if (readBrowse((next as { state?: unknown } | null)?.state) === null) {
              failed = { error: new Error('QuickQueue did not save this change: the queues and bin it would have saved could not be read back, so what was saved before is kept as it was. This is a fault in QuickQueue, not in your folders.') }
              next = null
              tx.abort()
              return
            }
            // add(), not put(): a copy is never written over either; a clash
            // aborts the change, which rejects.
            if (got.result && stored === null) s.add({ id: `${UNREADABLE}${Date.now()}`, state: got.result.state } satisfies BrowseRow)
            s.put({ id: BROWSE_ID, state: next.state } satisfies BrowseRow)
          }
          return () => undefined
        })
      } catch (error) {
        throw failed ? (failed as { error: unknown }).error : error
      }
      if (next === null) throw new Error('QuickQueue saved nothing: the change never ran')
      return next
    },
  }
}

// --- The last folder open, per browser ---------------------------------------

const LAST_ROOT_KEY = 'net.41chan.qq_last_root'

export function storedLastRoot(): number | null {
  try {
    const v = localStorage.getItem(LAST_ROOT_KEY)
    const n = v === null ? NaN : Number(v)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

export function storeLastRoot(id: number): void {
  try { localStorage.setItem(LAST_ROOT_KEY, String(id)) } catch { /* a convenience, not a record */ }
}

// --- Thumbnails kept in this browser -------------------------------------------

/** Where thumbs.ts keeps thumbnails: this browser only (operator 2026-11-23). */
export function browserThumbs(): ThumbStore {
  return {
    getMany: (keys) => withTx([THUMBS], 'readonly', (tx) => {
      const s = tx.objectStore(THUMBS)
      const out = new Map<string, StoredThumb>()
      for (const k of keys) {
        const req = s.get(k) as IDBRequest<StoredThumb | undefined>
        req.onsuccess = () => { if (req.result) out.set(k, req.result) }
      }
      return () => out
    }),
    putMany: (rows) => withTx([THUMBS], 'readwrite', (tx) => {
      const s = tx.objectStore(THUMBS)
      for (const r of rows) s.put(r)
      return () => undefined
    }),
    remove: (key) => withStore<undefined>(THUMBS, 'readwrite', (s) => s.delete(key) as IDBRequest<undefined>),
    // Summed and trimmed in one transaction, least recently used first. The
    // index hands the rows back oldest first; a Blob read from IndexedDB is a
    // handle, so its size costs no read of its bytes.
    trim: (maxBytes) => withTx([THUMBS], 'readwrite', (tx) => {
      const s = tx.objectStore(THUMBS)
      const all = s.index(THUMBS_USED).getAll() as IDBRequest<StoredThumb[]>
      all.onsuccess = () => {
        let over = all.result.reduce((sum, r) => sum + r.blob.size, 0) - maxBytes
        for (const r of all.result) {
          if (over <= 0) break
          s.delete(r.key)
          over -= r.blob.size
        }
      }
      return () => undefined
    }),
  }
}
