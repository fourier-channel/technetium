// QuickQueue on a browser with no File System Access (Firefox): the folder
// handed over by <input type="file" webkitdirectory> (src/qq/pickedFolder.ts),
// remembered by name and fingerprint (folderStore.ts addPickedRoot), scanned
// into the index kept in this browser. Board #1104.
//
// The promises:
// - what the picker hands over becomes a read-only folder handle the Scan,
//   grid and thumbnails read like any other, and every write it is asked for
//   is REFUSED (never a silent no-op), so nothing can claim it saved there;
// - a list that carries no folder (Firefox for Android 141) is said, not shown;
// - choosing the same folder again on a later visit finds the same remembered
//   folder, so its kept index is used: a Scan reads only what was added or
//   CHANGED (size or time), not every picture, and not a changed picture
//   adopted by its name;
// - a different folder of the same name is not taken for it;
// - nothing about the picked snapshot outlives the page: after a reload the
//   folder reads 'prompt' until chosen again.
//
// The real folderStore runs on fake-indexeddb; the File objects are Node's.
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { FIXTURES } from './qqPromptTags.fixtures.ts'
import { readSegment } from '../src/qq/qqi.ts'
import {
  handOverEstimate, LOCAL_MS_PER_FILE, markOf, matchPicked, NETWORK_MS_PER_FILE, overlap, pickedList, pickedListWords, pickedStat,
  pickedTree, SAME_FOLDER, SAMPLE_TARGET,
} from '../src/qq/pickedFolder.ts'
import { FolderScan, INDEX_DIR, listTree } from '../src/qq/scan.ts'
import type { Keeper, QqDirHandle, QqFileHandle } from '../src/qq/folderStore.ts'

const g = globalThis as unknown as Record<string, unknown>
g.indexedDB = new IDBFactory()
g.IDBKeyRange = IDBKeyRange
const store = await import('../src/qq/folderStore.ts')

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const errName = async (p: Promise<unknown>) => p.then(() => 'resolved', (e) => String((e as { name?: string }).name))

/** A File as the picker hands it: its path below the chosen folder's parent. */
function picked(rel: string, bytes: Uint8Array, lastModified = 1_700_000_000_000): File {
  const f = new File([bytes], rel.slice(rel.lastIndexOf('/') + 1), { lastModified })
  Object.defineProperty(f, 'webkitRelativePath', { value: rel })
  return f
}

const A = await FIXTURES[0].bytes()
const B = await FIXTURES[2].bytes()

console.log('== what the picker hands over')
{
  const got = pickedList([picked('Outputs/a.png', A), picked('Outputs/day/b.png', A), picked('Outputs/.quickqueue/x.qqi', A)])
  check('a folder: its name, and each file by its path below it',
    got.ok && got.name === 'Outputs' && [...got.files.keys()].join() === 'a.png,day/b.png,.quickqueue/x.qqi', got)
  const android141 = pickedList([picked('', A)])
  check('files with no folder path (Firefox for Android 141) are refused, not shown', !android141.ok && android141.why === 'no-folder')
  check('...and the words say what fixes it', /Firefox for Android/.test(pickedListWords('no-folder')) && /142/.test(pickedListWords('no-folder')))
  check('two top folders is not one folder', !pickedList([picked('A/x.png', A), picked('B/y.png', A)]).ok)
  const empty = pickedList([])
  check('nothing handed over: said as such', !empty.ok && empty.why === 'empty')
}

console.log('== the snapshot as a folder handle')
{
  const files = new Map([['a.png', picked('O/a.png', A)], ['day/b.png', picked('O/day/b.png', B)], ['notes.txt', picked('O/notes.txt', A)]])
  const root = pickedTree('O', files)
  const names: string[] = []
  for await (const h of root.values()) names.push(`${h.kind}:${h.name}`)
  check('lists its folders and files', names.sort().join() === 'directory:day,file:a.png,file:notes.txt', names)
  const listed = await listTree(root)
  check('the Scan\'s listing sees its pictures', [...listed.files.keys()].sort().join() === 'a.png,day/b.png', [...listed.files.keys()])
  const f = await (await (await root.getDirectoryHandle('day')).getFileHandle('b.png')).getFile()
  check('a file reads as the File handed over', f === files.get('day/b.png'))
  check('read: granted', (await root.queryPermission({ mode: 'read' })) === 'granted')
  check('write: denied, asked or not', (await root.queryPermission({ mode: 'readwrite' })) === 'denied' &&
    (await root.requestPermission({ mode: 'readwrite' })) === 'denied')
  check('creating the index folder is REFUSED', (await errName(root.getDirectoryHandle(INDEX_DIR, { create: true }))) === 'NotAllowedError')
  check('creating a file is REFUSED', (await errName(root.getFileHandle('new.png', { create: true }))) === 'NotAllowedError')
  const fh = await root.getFileHandle('a.png') as QqFileHandle
  check('writing a file is REFUSED', (await errName(fh.createWritable())) === 'NotAllowedError')
  check('a missing name is NotFound, as a real folder says it', (await errName(root.getFileHandle('gone.png'))) === 'NotFoundError')
  check('the same snapshot is the same entry; another is not',
    (await root.isSameEntry(root)) && !(await root.isSameEntry(pickedTree('O', files))))
}

console.log('== knowing a folder again')
{
  const paths = Array.from({ length: 5000 }, (_, i) => `d${i % 40}/ComfyUI_${String(i).padStart(5, '0')}_.png`)
  const mark = markOf(paths)
  check('a big folder keeps a bounded sample', mark.sample.length <= SAMPLE_TARGET * 1.5 && mark.sample.length > 0 && mark.count === 5000, mark.sample.length)
  check('the same listing: all of it', overlap(mark, paths) === 1)
  const later = [...paths.slice(500), ...Array.from({ length: 800 }, (_, i) => `new/${i}.png`)]
  const share = overlap(mark, later)
  check('10% gone and 16% new: still mostly there', share > SAME_FOLDER && share < 1, share)
  const other = Array.from({ length: 5000 }, (_, i) => `x${i % 7}/IMG_${i}.jpg`)
  check('a different folder: next to none of it', overlap(mark, other) < 0.05, overlap(mark, other))
  check('hidden entries do not count', overlap(markOf([...paths, '.quickqueue/a.qqi']), paths) === 1 &&
    markOf([...paths, '.quickqueue/a.qqi']).count === 5000)
  const rows = [{ id: 1, name: 'Outputs', picked: mark }, { id: 2, name: 'Outputs', picked: markOf(other) }, { id: 3, name: 'Other' }]
  check('matched by name and fingerprint', matchPicked('Outputs', later, rows) === 1 && matchPicked('Outputs', other, rows) === 2)
  check('same name, different contents: a new folder', matchPicked('Outputs', ['z/1.png', 'z/2.png'], rows) === null)
  check('a different name is never matched', matchPicked('Renamed', paths, rows) === null)
  check('a File System Access folder (no fingerprint) is never matched', matchPicked('Other', paths, rows) === null)
  check('two empty folders of one name are the same', matchPicked('E', [], [{ id: 9, name: 'E', picked: markOf([]) }]) === 9)
}

// folderStore.ts browserKeeper's contract, in memory.
class MemKeeper implements Keeper {
  bytes: Uint8Array | null = null
  async read() { return this.bytes ? this.bytes.slice() : null }
  async writeAt(offset: number, b: Uint8Array) {
    const old = this.bytes ?? new Uint8Array(0)
    const next = new Uint8Array(offset + b.length)
    next.set(old.subarray(0, offset))
    next.set(b, offset)
    this.bytes = next
  }
  async drop() { this.bytes = null }
}

function library(changed = false, added = false): Map<string, File> {
  const m = new Map<string, File>()
  for (let i = 0; i < 30; i++) {
    const rel = `2026-12-${String(1 + (i % 3)).padStart(2, '0')}/${String(i).padStart(5, '0')}.png`
    const swap = changed && i === 7
    m.set(rel, picked(`Outputs/${rel}`, swap ? B : A, swap ? 1_700_000_999_000 : 1_700_000_000_000))
  }
  if (added) m.set('2026-12-04/00100.png', picked('Outputs/2026-12-04/00100.png', A))
  return m
}

async function scan(root: QqDirHandle, keeper: Keeper, stat?: ReturnType<typeof pickedStat>) {
  const s = new FolderScan({ root, deviceId: 'a'.repeat(32), keeper, saveTo: 'browser', locks: null, stat, calibrate: 2 })
  await s.prepare()
  return s.progress().phase === 'done' ? s.progress() : s.run()
}

console.log('== a Scan of a picked folder keeps its index in this browser')
{
  const k = new MemKeeper()
  const lib = library()
  const d1 = await scan(pickedTree('Outputs', lib), k, pickedStat(lib))
  check('every picture read and saved, no problem', d1.phase === 'done' && d1.read === 30 && d1.saved === 30 && !d1.problems.length, d1)
  const seg = k.bytes && await readSegment(k.bytes)
  check('...into the keeper, as one readable segment', !!seg && seg.ok)

  console.log('== chosen again with one picture changed and one added')
  const lib2 = library(true, true)
  const d2 = await scan(pickedTree('Outputs', lib2), k, pickedStat(lib2))
  check('reads exactly the added and the changed one', d2.phase === 'done' && d2.read === 2 && d2.changed === 1 && d2.adopted === 29, d2)
  const lib3 = library(true, true)
  const d3 = await scan(pickedTree('Outputs', lib3), k, pickedStat(lib3))
  check('chosen once more, nothing changed: nothing read', d3.phase === 'done' && d3.read === 0 && d3.adopted === 31, d3)

  console.log('== control: without the size and time, the changed one is adopted by its name')
  const k2 = new MemKeeper()
  await scan(pickedTree('Outputs', library()), k2)
  const c = await scan(pickedTree('Outputs', library(true, true)), k2)
  check('the control reads only the added one (so the check above measures `stat`)', c.read === 1 && c.changed === 0, c)
}

console.log('== remembered by fingerprint, never by handle (the real folderStore)')
{
  const lib = library()
  const first = await store.addPickedRoot('Outputs', lib)
  check('a first choice is a new folder', first.root.id > 0 && !first.known)
  check('...readable this visit', (await first.root.handle.queryPermission({ mode: 'read' })) === 'granted' && !!store.pickedStatFor(first.root.id))
  const again = await store.addPickedRoot('Outputs', library(true, true), first.root.id)
  check('chosen again: the same folder', again.known && again.root.id === first.root.id)
  const other = await store.addPickedRoot('Outputs', new Map([['z/1.png', picked('Outputs/z/1.png', A)]]))
  check('a different folder of the same name is a folder of its own', !other.known && other.root.id !== first.root.id)
  const rows = await store.listRoots()
  check('both remembered, each with a fingerprint and no stored handle',
    rows.length === 2 && rows.every((r) => !!r.picked))

  // A reload: the module afresh over the same database.
  const reloaded = await import('../src/qq/folderStore.ts?reload=1')
  const after = await reloaded.listRoots()
  const r0 = after.find((r) => r.id === first.root.id)!
  check('after a reload it is remembered but must be chosen again', (await r0.handle.queryPermission({ mode: 'read' })) === 'prompt')
  check('...and nothing of the old snapshot is read', (await errName(r0.handle.getFileHandle('x.png'))) === 'NotAllowedError' &&
    reloaded.pickedStatFor(first.root.id) === undefined)
  const back = await reloaded.addPickedRoot('Outputs', library(true, true), first.root.id)
  check('chosen again after the reload: the same folder', back.known && back.root.id === first.root.id)

  await reloaded.forgetRoot(first.root.id)
  check('forgotten: gone, with this visit\'s snapshot', (await reloaded.listRoots()).every((r) => r.id !== first.root.id) &&
    reloaded.pickedStatFor(first.root.id) === undefined)
}

console.log('== the hand-over estimate, against what was measured (board #1113)')
{
  const local = handOverEstimate(50_000).localSeconds
  const net = handOverEstimate(50_000).networkSeconds
  check('50,000 local: the measured 3.3 s, within 10%', Math.abs(local - 3.3) / 3.3 < 0.1, local)
  check('50,000 over a 1 ms share: the measured 77 s, within 10%', Math.abs(net - 77.4) / 77.4 < 0.1, net)
  check('the network costs more than the disk, per file', NETWORK_MS_PER_FILE > 10 * LOCAL_MS_PER_FILE)
  const panel = (await import('node:fs')).readFileSync(new URL('../src/qq/QuickQueuePanel.tsx', import.meta.url), 'utf8')
  check('the words before a pick say 3 seconds per 50,000 locally and over a minute on a share (what the constants give)',
    /about 3 seconds for every 50,000 files/.test(panel) && /over a minute for every 50,000 on a/.test(panel) && local < 4 && net > 60)
}

console.log(failures ? `\n${failures} FAILED` : '\nqqPicked: all ok')
if (failures) process.exit(1)
