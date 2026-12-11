import type { QqDirHandle, QqFileHandle, QqWritable } from './folderStore'
import { pathKey } from './qqi'

// ---------------------------------------------------------------------------
// A folder handed over by the browser's own folder picker,
// <input type="file" webkitdirectory>, where File System Access is missing
// (Firefox, Firefox for Android 142 and later, Safari). Board #1104.
//
// What the picker gives is a SNAPSHOT: every file under the chosen folder as a
// File, each with its path below the folder's parent (webkitRelativePath),
// enumerated whole before the page sees any of it. Read only, no handle that
// survives a reload, no write. So:
// - pickedTree() turns that list into a QqDirHandle, so the grid, the
//   thumbnails, the lightbox and the Scan read it through the one code path
//   File System Access uses. Its write permission reads 'denied' and every
//   create or write refuses, so a Scan keeps its index in this browser (the
//   keeper, folderStore.ts browserKeeper) and says so first, as it does for a
//   folder File System Access may not write.
// - A picked folder is remembered by name and by a fingerprint of its listing
//   (markOf), never by a handle. Choosing it again on a later visit finds the
//   same remembered folder (matchPicked), so its kept index, listing and
//   thumbnails are used again and a Scan reads only what changed: each File
//   carries its size and modified time for free, so a changed picture is read
//   again rather than adopted by name (scan.ts PlanAsListed `stat`).
// - It is never pretended to persist: after a reload the folder is listed as
//   remembered but must be chosen again, and the panel says why.
//
// Pure apart from File and DOMException (O-tp9).
// ---------------------------------------------------------------------------

/** What the picker handed over, made sense of. */
export type PickedList =
  | { ok: true; name: string; files: Map<string, File> }
  | { ok: false; why: 'empty' | 'no-folder' }

/**
 * Reads the picker's file list. `name` is the chosen folder's own name, and
 * `files` every file by its path below it (`/`-separated). A list whose files
 * carry no folder path came from a picker that chose files, not a folder:
 * Firefox for Android 141 hands back an empty webkitRelativePath (MDN BCD,
 * bug 1973726), and a browser that ignores the attribute picks files.
 */
export function pickedList(list: ArrayLike<File>): PickedList {
  if (!list.length) return { ok: false, why: 'empty' }
  let name: string | null = null
  const files = new Map<string, File>()
  for (let i = 0; i < list.length; i++) {
    const f = list[i]
    const rel = (f.webkitRelativePath || '').replace(/\\/g, '/')
    const slash = rel.indexOf('/')
    if (slash <= 0) return { ok: false, why: 'no-folder' }
    const top = rel.slice(0, slash)
    if (name === null) name = top
    else if (top !== name) return { ok: false, why: 'no-folder' }
    files.set(rel.slice(slash + 1), f)
  }
  return { ok: true, name: name!, files }
}

/** Words for a pick that gave no folder. */
export function pickedListWords(why: 'empty' | 'no-folder'): string {
  return why === 'empty'
    ? 'The browser handed over no files from that folder. An empty folder looks like this; so does a folder this browser could not read.'
    : 'The browser handed over files without the folder they are in, so QuickQueue cannot show them as a folder. ' +
      'Firefox for Android does this before version 142; updating it fixes it.'
}

interface Node {
  dirs: Map<string, Node>
  files: Map<string, File>
}

function refused(what: string): DOMException {
  return new DOMException(`A folder chosen with the browser's picker is read only (${what})`, 'NotAllowedError')
}

function notFound(name: string): DOMException {
  return new DOMException(`"${name}" is not in the chosen folder`, 'NotFoundError')
}

class PickedFile implements QqFileHandle {
  readonly kind = 'file' as const
  readonly name: string
  private readonly file: File
  constructor(name: string, file: File) {
    this.name = name
    this.file = file
  }
  getFile(): Promise<File> {
    return Promise.resolve(this.file)
  }
  createWritable(): Promise<QqWritable> {
    return Promise.reject(refused(`writing ${this.name}`))
  }
}

class PickedDir implements QqDirHandle {
  readonly kind = 'directory' as const
  readonly name: string
  private readonly node: Node
  constructor(name: string, node: Node) {
    this.name = name
    this.node = node
  }
  isSameEntry(other: QqDirHandle): Promise<boolean> {
    return Promise.resolve(other instanceof PickedDir && other.node === this.node)
  }
  queryPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState> {
    return Promise.resolve(opts.mode === 'read' ? 'granted' : 'denied')
  }
  requestPermission(opts: { mode: 'read' | 'readwrite' }): Promise<PermissionState> {
    return this.queryPermission(opts)
  }
  async *values(): AsyncIterable<QqDirHandle | QqFileHandle> {
    for (const [n, d] of this.node.dirs) yield new PickedDir(n, d)
    for (const [n, f] of this.node.files) yield new PickedFile(n, f)
  }
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<QqDirHandle> {
    const d = this.node.dirs.get(name)
    if (d) return Promise.resolve(new PickedDir(name, d))
    return Promise.reject(opts?.create ? refused(`creating ${name}`) : notFound(name))
  }
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<QqFileHandle> {
    const f = this.node.files.get(name)
    if (f) return Promise.resolve(new PickedFile(name, f))
    return Promise.reject(opts?.create ? refused(`creating ${name}`) : notFound(name))
  }
}

/** The picked files as a read-only folder handle. Empty path segments are
 *  folded away, as a path is when listed. */
export function pickedTree(name: string, files: Map<string, File>): QqDirHandle {
  const root: Node = { dirs: new Map(), files: new Map() }
  for (const [path, file] of files) {
    const parts = path.split('/').filter(Boolean)
    if (!parts.length) continue
    let node = root
    for (const p of parts.slice(0, -1)) {
      let next = node.dirs.get(p)
      if (!next) node.dirs.set(p, (next = { dirs: new Map(), files: new Map() }))
      node = next
    }
    node.files.set(parts[parts.length - 1], file)
  }
  return new PickedDir(name, root)
}

/** Size and modified time of each picked file, by path: free with the
 *  picker (scan.ts reads a changed picture again rather than adopting it). */
export function pickedStat(files: Map<string, File>): (path: string) => { size: number; mtime: number } | undefined {
  const byKey = new Map<string, File>()
  for (const [p, f] of files) byKey.set(pathKey(p), f)
  return (path) => {
    const f = byKey.get(pathKey(path))
    return f ? { size: f.size, mtime: Math.floor(f.lastModified) } : undefined
  }
}

// --- Knowing a folder again --------------------------------------------------

/** A picked folder's fingerprint, kept with its row. The paths below it are
 *  hashed and sampled by hash (every path whose hash is a multiple of `k`),
 *  so the same path is always in or always out of the sample and a folder of
 *  any size keeps about SAMPLE_TARGET numbers at most. No name is kept. */
export interface PickedMark {
  k: number
  sample: number[]
  /** Files listed when it was last chosen. */
  count: number
}

export const SAMPLE_TARGET = 1024
/** A remembered folder of the same name is this one when at least this share
 *  of its sampled paths is still there. */
export const SAME_FOLDER = 0.5

function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Hidden entries (`.quickqueue/` among them) change as QuickQueue works, so
 *  they are not part of what identifies a folder. */
const counted = (path: string) => !path.split('/').some((p) => p.startsWith('.'))

export function markOf(paths: Iterable<string>): PickedMark {
  const hashes: number[] = []
  for (const p of paths) if (counted(p)) hashes.push(fnv1a(pathKey(p)))
  let k = 1
  while (hashes.length / k > SAMPLE_TARGET) k *= 2
  const sample = [...new Set(hashes.filter((h) => h % k === 0))].sort((a, b) => a - b)
  return { k, sample, count: hashes.length }
}

/** The share of `mark`'s sample still among `paths`. Two empty folders are
 *  the same; an empty one and a full one are not. */
export function overlap(mark: PickedMark, paths: Iterable<string>): number {
  const now = new Set<number>()
  let any = false
  for (const p of paths) {
    if (!counted(p)) continue
    any = true
    const h = fnv1a(pathKey(p))
    if (h % mark.k === 0) now.add(h)
  }
  if (!mark.sample.length) return any ? 0 : 1
  let hit = 0
  for (const h of mark.sample) if (now.has(h)) hit++
  return hit / mark.sample.length
}

export interface PickedRow { id: number; name: string; picked?: PickedMark }

/** Which remembered folder a fresh pick is: the same name, and the most of
 *  its fingerprint still there, at least SAME_FOLDER of it. Null: a new
 *  folder. `prefer` (the folder the user asked to choose again) wins a tie. */
export function matchPicked(name: string, paths: string[], rows: PickedRow[], prefer?: number): number | null {
  let best: number | null = null
  let bestShare = -1
  for (const r of rows) {
    if (!r.picked || r.name !== name) continue
    const share = overlap(r.picked, paths)
    if (share < SAME_FOLDER) continue
    if (share > bestShare || (share === bestShare && r.id === prefer)) {
      best = r.id
      bestShare = share
    }
  }
  return best
}

/** Whether this browser has the folder picker. A browser that has neither it
 *  nor File System Access cannot open folders at all. */
export function folderPickerSupported(): boolean {
  return typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype &&
    typeof indexedDB !== 'undefined'
}

// --- What a hand-over costs ----------------------------------------------------

/**
 * What the browser's picker costs before the page sees anything: it lists
 * and stats every file in the folder, with no progress the page can show.
 * Measured by tools/probe/qq-picker.mjs in Firefox on vesper, 2026-12-11:
 * - the computer's own disk: 50,000 files in 3.3 s (2,000 in 0.13 s), linear;
 * - an SMB share with a 1 ms round trip: 10,000 files in 1.5 s but 50,000 in
 *   77 s. Past the SMB client's one-second attribute cache every file costs
 *   its own round trip, so a big folder costs about one round trip per file,
 *   and Wi-Fi's longer round trips cost more.
 * Linux's SMB client; Windows' was not measured. Estimates, said as such.
 */
export const LOCAL_MS_PER_FILE = 0.066
export const NETWORK_MS_PER_FILE = 1.55

export function handOverEstimate(files: number): { localSeconds: number; networkSeconds: number } {
  return { localSeconds: (files * LOCAL_MS_PER_FILE) / 1000, networkSeconds: (files * NETWORK_MS_PER_FILE) / 1000 }
}

/** Past this many files, or on a network share, a subfolder first is advised. */
export const BIG_FOLDER = 20_000
