// QuickQueue browse mode, as pure decisions (canon
// docs/design/QUICKQUEUE_BROWSE_QUEUES.md; checks/qqBrowse.check.ts).
//
// A swipe up queues the picture in front of you; a swipe down bins it. Both
// can be undone. Binning MOVES NO FILE: it is a mark in this browser that
// hides the picture from browse and takes it out of every queue, and the
// screen says the file is still in its folder.
//
// Keys, so a renamed or rewritten file is never hidden or posted by mistake:
// a picture is (folder, path, size, modified). A different file put at the
// same path differs in size or time, so a bin mark at that path reads
// 'stale' and the picture is shown, and a queue item for it is not current.
// Once the md5 is read (after the swipe; the next picture is read ahead),
// it is kept on the mark and the item too, and a file with the same size
// and time but other bytes is caught by it. A send re-reads the md5 and
// refuses an item with none (tc.152 step 5).
//
// Queues have their own id and name and an optional target (a room, or a
// thread in one). A picture may sit in any number of queues. There is
// always one default queue with no target, used when no room is open or
// QuickQueue runs alone; the notice names the queue every time.
//
// This module never reads a file, a clock or a random number: the caller
// passes ids, keys and md5s, and the store saves what comes back.

export interface PictureKey {
  /** The picked folder this picture belongs to (its root id, as a string). */
  folder: string
  /** Path inside that folder, '/'-separated, never climbing out of it. */
  path: string
  size: number
  /** File.lastModified, in milliseconds. */
  modified: number
}
export interface QueueTarget { room: string; thread?: string }
export interface QueueItem { key: PictureKey; md5: string | null }
export interface Queue { id: string; name: string; target: QueueTarget | null; items: QueueItem[] }
export interface BinMark { key: PictureKey; md5: string | null }

export type BrowseStep =
  | { kind: 'queue'; queueId: string; key: PictureKey }
  | { kind: 'bin'; mark: BinMark; replaced: BinMark[]; removed: { queueId: string; index: number; item: QueueItem }[] }
  | { kind: 'restore'; mark: BinMark }

export interface BrowseState { queues: Queue[]; bin: BinMark[]; undo: BrowseStep[] }

export const DEFAULT_QUEUE_ID = 'default'
export const DEFAULT_QUEUE_NAME = 'Unsorted'
/** Undo reaches back this many steps; older ones fall off. It is saved with
 *  the rest, so an undo still works after a reload. */
export const UNDO_LIMIT = 50

const MD5 = /^[0-9a-f]{32}$/

export function emptyBrowse(): BrowseState {
  return { queues: [defaultQueue()], bin: [], undo: [] }
}
function defaultQueue(): Queue {
  return { id: DEFAULT_QUEUE_ID, name: DEFAULT_QUEUE_NAME, target: null, items: [] }
}

/** A path inside the picked folder: relative, '/'-separated, no empty,
 *  '.' or '..' segment, no backslash. */
export function safePath(path: string): boolean {
  if (typeof path !== 'string' || path === '' || path.includes('\\')) return false
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}
function validKey(k: PictureKey): boolean {
  return typeof k.folder === 'string' && k.folder !== '' && safePath(k.path)
    && Number.isSafeInteger(k.size) && k.size >= 0 && Number.isSafeInteger(k.modified) && k.modified >= 0
}
const samePath = (a: PictureKey, b: PictureKey) => a.folder === b.folder && a.path === b.path
const sameKey = (a: PictureKey, b: PictureKey) => samePath(a, b) && a.size === b.size && a.modified === b.modified
/** The mark or item names this file: same key, and the md5 agrees or one
 *  side is not read yet. A kept md5 is never replaced by another (setMd5),
 *  so a file with the same key and other bytes never matches it. */
const matches = (m: { key: PictureKey; md5: string | null }, key: PictureKey, md5?: string) =>
  sameKey(m.key, key) && (m.md5 === null || md5 === undefined || m.md5 === md5)
const sameTarget = (a: QueueTarget | null, b: QueueTarget | null) =>
  a === null || b === null ? a === b : a.room === b.room && (a.thread ?? null) === (b.thread ?? null)

function push(state: BrowseState, step: BrowseStep): BrowseStep[] {
  const undo = [...state.undo, step]
  return undo.length > UNDO_LIMIT ? undo.slice(undo.length - UNDO_LIMIT) : undo
}

/** The queue for `want.target`, made on first use with `want.id` and
 *  `want.name`. No target is the default queue. `queueId` is null when the
 *  id is already taken by a queue for another target. Not an undo step. */
export function ensureQueue(state: BrowseState, want: { id: string; name: string; target: QueueTarget | null }): { state: BrowseState; queueId: string | null } {
  const found = state.queues.find((q) => sameTarget(q.target, want.target))
  if (found) return { state, queueId: found.id }
  if (state.queues.some((q) => q.id === want.id)) return { state, queueId: null }
  return { state: { ...state, queues: [...state.queues, { id: want.id, name: want.name, target: want.target, items: [] }] }, queueId: want.id }
}

/** 'other-file-queued': this queue holds an item with this key whose md5
 *  is another file's; nothing changes, and a send refuses that item.
 *  Pass the md5 when it is known: without it a mark or item is judged by
 *  key alone, so a mark stale by md5 only would answer 'binned'. Browse
 *  passes it, or runs dropStaleAt with it first. */
export type QueueOutcome = 'queued' | 'already-queued' | 'other-file-queued' | 'binned' | 'refused'
export function queuePicture(state: BrowseState, queueId: string, key: PictureKey, md5?: string): { state: BrowseState; outcome: QueueOutcome; queueName: string | null } {
  const queue = state.queues.find((q) => q.id === queueId)
  if (!queue || !validKey(key) || (md5 !== undefined && !MD5.test(md5))) return { state, outcome: 'refused', queueName: queue?.name ?? null }
  if (state.bin.some((m) => matches(m, key, md5))) return { state, outcome: 'binned', queueName: queue.name }
  const held = queue.items.find((i) => sameKey(i.key, key))
  if (held) return { state, outcome: matches(held, key, md5) ? 'already-queued' : 'other-file-queued', queueName: queue.name }
  const queues = state.queues.map((q) => q.id === queueId ? { ...q, items: [...q.items, { key, md5: md5 ?? null }] } : q)
  return { state: { ...state, queues, undo: push(state, { kind: 'queue', queueId, key }) }, outcome: 'queued', queueName: queue.name }
}

/** Bin the picture: mark it, and take it out of every queue. A stale mark
 *  at the same path (another file, by key or by md5) is replaced; undo
 *  brings it back. Pass the md5 when it is known: without it a mark stale
 *  by md5 only answers 'already-binned'. Browse passes it, or runs
 *  dropStaleAt with it first. An item kept with another file's md5 stays
 *  in its queue (a send refuses it). */
export function binPicture(state: BrowseState, key: PictureKey, md5?: string): { state: BrowseState; outcome: 'binned' | 'already-binned' | 'refused' } {
  if (!validKey(key) || (md5 !== undefined && !MD5.test(md5))) return { state, outcome: 'refused' }
  if (state.bin.some((m) => matches(m, key, md5))) return { state, outcome: 'already-binned' }
  const replaced = state.bin.filter((m) => samePath(m.key, key))
  const removed: { queueId: string; index: number; item: QueueItem }[] = []
  const queues = state.queues.map((q) => {
    if (!q.items.some((i) => matches(i, key, md5))) return q
    q.items.forEach((item, index) => { if (matches(item, key, md5)) removed.push({ queueId: q.id, index, item }) })
    return { ...q, items: q.items.filter((i) => !matches(i, key, md5)) }
  })
  const mark: BinMark = { key, md5: md5 ?? removed.find((r) => r.item.md5)?.item.md5 ?? null }
  const bin = [...state.bin.filter((m) => !samePath(m.key, key)), mark]
  return { state: { queues, bin, undo: push(state, { kind: 'bin', mark, replaced, removed }) }, outcome: 'binned' }
}

/** Take the picture out of the bin (the bin list's Restore). It goes back
 *  to browse, not into the queues it left: that is a choice made later. */
export function restorePicture(state: BrowseState, key: PictureKey): { state: BrowseState; outcome: 'restored' | 'not-binned' } {
  const mark = state.bin.find((m) => sameKey(m.key, key))
  if (!mark) return { state, outcome: 'not-binned' }
  return { state: { ...state, bin: state.bin.filter((m) => m !== mark), undo: push(state, { kind: 'restore', mark }) }, outcome: 'restored' }
}

export function undoLast(state: BrowseState): { state: BrowseState; undone: BrowseStep | null } {
  const step = state.undo.at(-1)
  if (!step) return { state, undone: null }
  const undo = state.undo.slice(0, -1)
  switch (step.kind) {
    case 'queue': {
      const queues = state.queues.map((q) => q.id === step.queueId ? { ...q, items: q.items.filter((i) => !sameKey(i.key, step.key)) } : q)
      return { state: { ...state, queues, undo }, undone: step }
    }
    case 'bin': {
      const queues = state.queues.map((q) => {
        const back = step.removed.filter((r) => r.queueId === q.id).sort((a, b) => a.index - b.index)
        if (back.length === 0) return q
        const items = [...q.items]
        for (const r of back) items.splice(Math.min(r.index, items.length), 0, r.item)
        return { ...q, items }
      })
      const bin = [...state.bin.filter((m) => !sameKey(m.key, step.mark.key)), ...step.replaced]
      return { state: { queues, bin, undo }, undone: step }
    }
    case 'restore':
      return { state: { ...state, bin: [...state.bin, step.mark], undo }, undone: step }
  }
}

/** Is the file in front of us binned? 'stale' means a mark exists at its
 *  path but for another file (size, time, or md5 once known, differ):
 *  browse shows it, and dropStaleAt clears the mark. */
export function binStateAt(state: BrowseState, key: PictureKey, md5?: string): 'binned' | 'not-binned' | 'stale' {
  const marks = state.bin.filter((m) => samePath(m.key, key))
  if (marks.length === 0) return 'not-binned'
  const exact = marks.find((m) => matches(m, key, md5))
  return exact ? 'binned' : 'stale'
}

/** Paths in `folder` with a bin mark: what browse may skip before reading
 *  anything. A hit is confirmed by binStateAt once the file is read. */
export function markedPaths(state: BrowseState, folder: string): Set<string> {
  return new Set(state.bin.filter((m) => m.key.folder === folder).map((m) => m.key.path))
}

/** Drop marks at this path that belong to another file. Not an undo step:
 *  the mark no longer names anything. `dropped` lets the caller say so. */
export function dropStaleAt(state: BrowseState, key: PictureKey, md5?: string): { state: BrowseState; dropped: number } {
  const stale = state.bin.filter((m) => samePath(m.key, key) && !matches(m, key, md5))
  if (stale.length === 0) return { state, dropped: 0 }
  return { state: { ...state, bin: state.bin.filter((m) => !stale.includes(m)) }, dropped: stale.length }
}

/** Record the md5 read after the swipe, on every item and mark for this
 *  key that has none yet, the ones held in undo steps included (so an undo
 *  brings it back). A kept md5 is NEVER replaced: a different one means
 *  another file with the same key, and replacing it would hide that file
 *  (a mark) or let a send post it (an item). Not an undo step. */
export function setMd5(state: BrowseState, key: PictureKey, md5: string): BrowseState {
  if (!MD5.test(md5)) return state
  let changed = false
  const fill = <T extends { key: PictureKey; md5: string | null }>(x: T): T => {
    if (x.md5 !== null || !sameKey(x.key, key)) return x
    changed = true
    return { ...x, md5 }
  }
  const queues = state.queues.map((q) => {
    const items = q.items.map(fill)
    return items.every((x, n) => x === q.items[n]) ? q : { ...q, items }
  })
  const bin = state.bin.map(fill)
  const undo = state.undo.map((s): BrowseStep => {
    if (s.kind === 'queue') return s
    if (s.kind === 'restore') { const mark = fill(s.mark); return mark === s.mark ? s : { ...s, mark } }
    const mark = fill(s.mark)
    const replaced = s.replaced.map(fill)
    const removed = s.removed.map((r) => { const item = fill(r.item); return item === r.item ? r : { ...r, item } })
    return mark === s.mark && replaced.every((x, n) => x === s.replaced[n]) && removed.every((x, n) => x === s.removed[n]) ? s : { ...s, mark, replaced, removed }
  })
  return changed ? { queues, bin, undo } : state
}

/** Is this item the file now at its path? Without an md5 it checks the
 *  key alone (browse). With the md5 a send has just read, it must equal
 *  the one kept, and an item with none kept is never current. */
export function itemCurrent(item: QueueItem, key: PictureKey, md5?: string): boolean {
  if (!sameKey(item.key, key)) return false
  if (md5 === undefined) return true
  return item.md5 !== null && item.md5 === md5
}

// ---- reading a saved state ------------------------------------------------
// Strict: one malformed part and the whole state is refused (null), never a
// silent half, and never confused with nothing saved. The store keeps the
// refused copy, says so on screen, and does not write over it.

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
function readKey(v: unknown): PictureKey | null {
  if (!isObj(v)) return null
  const { folder, path, size, modified } = v
  if (typeof folder !== 'string' || typeof path !== 'string' || typeof size !== 'number' || typeof modified !== 'number') return null
  const k = { folder, path, size, modified }
  return validKey(k) ? k : null
}
function readMd5(v: unknown): string | null | undefined {
  if (v === null) return null
  return typeof v === 'string' && MD5.test(v) ? v : undefined
}
function readItem(v: unknown): QueueItem | null {
  if (!isObj(v)) return null
  const key = readKey(v.key)
  const md5 = readMd5(v.md5)
  return key && md5 !== undefined ? { key, md5 } : null
}
function readTarget(v: unknown): QueueTarget | null | undefined {
  if (v === null) return null
  if (!isObj(v) || typeof v.room !== 'string' || v.room === '') return undefined
  if (v.thread === undefined) return { room: v.room }
  return typeof v.thread === 'string' && v.thread !== '' ? { room: v.room, thread: v.thread } : undefined
}
function readQueue(v: unknown): Queue | null {
  if (!isObj(v) || typeof v.id !== 'string' || v.id === '' || typeof v.name !== 'string' || !Array.isArray(v.items)) return null
  const target = readTarget(v.target)
  if (target === undefined) return null
  const items = v.items.map(readItem)
  return items.every((i) => i !== null) ? { id: v.id, name: v.name, target, items: items as QueueItem[] } : null
}
function readStep(v: unknown): BrowseStep | null {
  if (!isObj(v)) return null
  if (v.kind === 'queue') {
    const key = readKey(v.key)
    return key && typeof v.queueId === 'string' ? { kind: 'queue', queueId: v.queueId, key } : null
  }
  if (v.kind === 'restore') {
    const mark = readItem(v.mark)
    return mark ? { kind: 'restore', mark } : null
  }
  if (v.kind === 'bin' && Array.isArray(v.replaced) && Array.isArray(v.removed)) {
    const mark = readItem(v.mark)
    const replaced = v.replaced.map(readItem)
    const removed = v.removed.map((r) => {
      if (!isObj(r) || typeof r.queueId !== 'string' || !Number.isSafeInteger(r.index) || (r.index as number) < 0) return null
      const item = readItem(r.item)
      return item ? { queueId: r.queueId, index: r.index as number, item } : null
    })
    if (!mark || replaced.some((x) => x === null) || removed.some((x) => x === null)) return null
    return { kind: 'bin', mark, replaced: replaced as BinMark[], removed: removed as { queueId: string; index: number; item: QueueItem }[] }
  }
  return null
}

/** A saved state, or null when any part of it is unreadable. */
export function readBrowse(saved: unknown): BrowseState | null {
  if (!isObj(saved) || !Array.isArray(saved.queues) || !Array.isArray(saved.bin) || !Array.isArray(saved.undo)) return null
  const queues = saved.queues.map(readQueue)
  const bin = saved.bin.map(readItem)
  const undo = saved.undo.map(readStep)
  if (queues.some((q) => q === null) || bin.some((m) => m === null) || undo.some((s) => s === null)) return null
  const qs = queues as Queue[]
  const marks = bin as BinMark[]
  if (new Set(qs.map((q) => q.id)).size !== qs.length) return null
  // What the functions above never make: a target on the default queue or
  // none on another, two queues for one target, one picture twice in a
  // queue, two marks at one path.
  if (qs.some((q) => (q.id === DEFAULT_QUEUE_ID) !== (q.target === null))) return null
  if (qs.some((q, n) => qs.some((o, m) => m > n && sameTarget(q.target, o.target)))) return null
  if (qs.some((q) => q.items.some((i, n) => q.items.some((o, m) => m > n && sameKey(i.key, o.key))))) return null
  if (marks.some((a, n) => marks.some((o, m) => m > n && samePath(a.key, o.key)))) return null
  return {
    queues: qs.some((q) => q.id === DEFAULT_QUEUE_ID) ? qs : [defaultQueue(), ...qs],
    bin: marks,
    undo: (undo as BrowseStep[]).slice(-UNDO_LIMIT),
  }
}

function stepFolder(step: BrowseStep): string {
  return step.kind === 'queue' ? step.key.folder : step.mark.key.folder
}

/** The state with nothing left of one folder: its pictures leave every queue
 *  and the bin, and its steps leave the undo list (undoing one would bring
 *  back a picture of a folder that is gone). Queues themselves stay. */
export function dropFolder(state: BrowseState, folder: string): BrowseState {
  return {
    queues: state.queues.map((q) => ({ ...q, items: q.items.filter((i) => i.key.folder !== folder) })),
    bin: state.bin.filter((m) => m.key.folder !== folder),
    undo: state.undo.filter((s) => stepFolder(s) !== folder),
  }
}
