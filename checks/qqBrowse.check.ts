// QuickQueue browse mode as decisions (src/qq/browseQueue.ts): what a swipe
// up (queue) and a swipe down (bin) do, what undo restores, when a bin mark
// or a queue item still means the file in front of us, and what survives a
// reload. All pure; the file handles live beside this state, and the store
// (IndexedDB) only saves and loads what these functions return.
// Every name below is made up.
import {
  binPicture, binStateAt, dropStaleAt, emptyBrowse, ensureQueue, itemCurrent, markedPaths,
  readBrowse, queuePicture, restorePicture, setMd5, undoLast,
  DEFAULT_QUEUE_ID, UNDO_LIMIT, type BrowseState, type PictureKey,
} from '../src/qq/browseQueue.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const key = (path: string, size = 100, modified = 1000, folder = 'folder-one'): PictureKey => ({ folder, path, size, modified })
const items = (s: BrowseState, id: string) => (s.queues.find((q) => q.id === id)?.items ?? []).map((i) => `${i.key.folder}/${i.key.path}`)
const MD5A = '0123456789abcdef0123456789abcdef'
const MD5B = 'fedcba9876543210fedcba9876543210'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

console.log('== queues are their own things')
let s = emptyBrowse()
check('a fresh state has one default queue with no target', s.queues.length === 1 && s.queues[0].id === DEFAULT_QUEUE_ID && s.queues[0].target === null)
check('the default queue has a name the notice can say', s.queues[0].name.length > 0)
const roomA = ensureQueue(s, { id: 'q-room-a', name: 'Room A', target: { room: '!room-a:example.test' } })
check('a queue for a room is made on first use', roomA.queueId === 'q-room-a' && roomA.state.queues.length === 2)
check('the input state is not changed', s.queues.length === 1)
s = roomA.state
const again = ensureQueue(s, { id: 'q-other', name: 'Room A again', target: { room: '!room-a:example.test' } })
check('asking again for the same target finds the same queue', again.queueId === 'q-room-a' && again.state === s)
const thread = ensureQueue(s, { id: 'q-thread', name: 'A thread', target: { room: '!room-a:example.test', thread: '$t1' } })
check('a thread of that room is another target', thread.queueId === 'q-thread' && thread.state.queues.length === 3)
const noRoom = ensureQueue(s, { id: 'q-x', name: 'x', target: null })
check('no target means the default queue, never a second one', noRoom.queueId === DEFAULT_QUEUE_ID && noRoom.state === s)
check('two queues may not share an id', ensureQueue(s, { id: 'q-room-a', name: 'clash', target: { room: '!room-b:example.test' } }).queueId === null)
check('making a queue is not an undo step', s.undo.length === 0)

console.log('== swipe up queues')
let r = queuePicture(s, 'q-room-a', key('cat-01.png'))
check('it queues, and names the queue for the notice', r.outcome === 'queued' && r.queueName === 'Room A' && items(r.state, 'q-room-a').join() === 'folder-one/cat-01.png')
check('an item starts with no md5 (read after the swipe)', r.state.queues[1].items[0].md5 === null)
s = r.state
r = queuePicture(s, 'q-room-a', key('cat-01.png'))
check('queueing it again changes nothing and adds no undo step', r.outcome === 'already-queued' && r.state === s)
r = queuePicture(s, DEFAULT_QUEUE_ID, key('cat-01.png'))
check('one picture can be in two queues', r.outcome === 'queued' && items(r.state, DEFAULT_QUEUE_ID).length === 1 && items(r.state, 'q-room-a').length === 1)
s = r.state
r = queuePicture(s, 'q-room-a', key('cat-01.png', 100, 1000, 'folder-two'))
check('the same name in another folder is another picture', r.outcome === 'queued' && items(r.state, 'q-room-a').length === 2)
s = r.state
check('a queue keeps the order things were queued in', items(s, 'q-room-a').join() === 'folder-one/cat-01.png,folder-two/cat-01.png')
check('a queue that does not exist refuses', queuePicture(s, 'q-none', key('cat-02.png')).outcome === 'refused')

console.log('== undo')
let u = undoLast(s)
check('undo takes back the last queue', u.undone?.kind === 'queue' && items(u.state, 'q-room-a').join() === 'folder-one/cat-01.png')
u = undoLast(undoLast(u.state).state)
check('undo walks back to the start', u.state.queues.every((q) => q.items.length === 0))
const nothing = undoLast(u.state)
check('undo with nothing to undo is a no-op that says so', nothing.undone === null && nothing.state === u.state)

console.log('== swipe down bins, and moves no file')
let b = ensureQueue(emptyBrowse(), { id: 'q-a', name: 'A', target: { room: '!a:example.test' } }).state
b = queuePicture(b, 'q-a', key('dog-01.png')).state
b = queuePicture(b, 'q-a', key('dog-02.png')).state
b = queuePicture(b, DEFAULT_QUEUE_ID, key('dog-01.png')).state
b = queuePicture(b, 'q-a', key('dog-03.png')).state
const before = b
const binned = binPicture(b, key('dog-01.png'))
check('a bin reports itself', binned.outcome === 'binned')
check('the picture reads as binned', binStateAt(binned.state, key('dog-01.png')) === 'binned')
check('the same name in another folder does not', binStateAt(binned.state, key('dog-01.png', 100, 1000, 'folder-two')) === 'not-binned')
check('it leaves every queue', items(binned.state, 'q-a').join() === 'folder-one/dog-02.png,folder-one/dog-03.png' && items(binned.state, DEFAULT_QUEUE_ID).length === 0)
check('browse can skip it from the path alone, before any read', markedPaths(binned.state, 'folder-one').has('dog-01.png') && !markedPaths(binned.state, 'folder-two').has('dog-01.png'))
check('binning it twice changes nothing', binPicture(binned.state, key('dog-01.png')).state === binned.state)
check('a binned picture cannot be queued', queuePicture(binned.state, 'q-a', key('dog-01.png')).outcome === 'binned')
const back = undoLast(binned.state)
check('undo of a bin unbins it', back.undone?.kind === 'bin' && binStateAt(back.state, key('dog-01.png')) === 'not-binned')
check('and puts it back in every queue at the place it had', same(back.state.queues, before.queues), back.state.queues)

console.log('== a different file at the same path is never hidden or posted by mistake')
check('bigger: the mark is stale, not binned', binStateAt(binned.state, key('dog-01.png', 200)) === 'stale')
check('rewritten (newer): stale', binStateAt(binned.state, key('dog-01.png', 100, 2000)) === 'stale')
const hashedMark = setMd5(binned.state, key('dog-01.png'), MD5A)
check('same size and time but other content: stale once the mark has an md5', binStateAt(hashedMark, key('dog-01.png'), MD5B) === 'stale')
check('same content: still binned', binStateAt(hashedMark, key('dog-01.png'), MD5A) === 'binned')
check('a stale path is still a candidate for the cheap skip (browse reads it to be sure)', markedPaths(binned.state, 'folder-one').has('dog-01.png'))
const dropped = dropStaleAt(binned.state, key('dog-01.png', 200))
check('a stale mark is dropped when its path is read, and the drop is counted', dropped.dropped === 1 && binStateAt(dropped.state, key('dog-01.png', 200)) === 'not-binned')
check('dropping is not an undo step', dropped.state.undo.length === binned.state.undo.length)
check('nothing stale, nothing dropped', dropStaleAt(binned.state, key('dog-01.png')).state === binned.state)
const rebin = binPicture(binned.state, key('dog-01.png', 200))
check('binning the new file replaces the stale mark', rebin.outcome === 'binned' && binStateAt(rebin.state, key('dog-01.png', 200)) === 'binned' && binStateAt(rebin.state, key('dog-01.png')) === 'stale')
check('and undo brings the old mark back exactly', same(undoLast(rebin.state).state.bin, binned.state.bin))
const q1 = queuePicture(ensureQueue(emptyBrowse(), { id: 'q-a', name: 'A', target: null }).state, DEFAULT_QUEUE_ID, key('bird-01.png'))
const item = q1.state.queues[0].items[0]
check('a queue item matches the file it was queued from', itemCurrent(item, key('bird-01.png')))
check('not a bigger file at that path', !itemCurrent(item, key('bird-01.png', 200)))
check('not a rewritten one', !itemCurrent(item, key('bird-01.png', 100, 2000)))
const hashedItem = setMd5(q1.state, key('bird-01.png'), MD5A).queues[0].items[0]
check('not one with the same size and time but other content', !itemCurrent(hashedItem, key('bird-01.png'), MD5B))
check('the same content passes', itemCurrent(hashedItem, key('bird-01.png'), MD5A))
check('with no md5 yet, a send must read one: an item with none is never current at send', !itemCurrent(item, key('bird-01.png'), MD5A))

console.log('== restore from the bin list')
const restored = restorePicture(binned.state, key('dog-01.png'))
check('restore unbins it', restored.outcome === 'restored' && binStateAt(restored.state, key('dog-01.png')) === 'not-binned')
check('restore does not re-queue it (that is a choice made later)', items(restored.state, DEFAULT_QUEUE_ID).length === 0)
check('restore of a picture not binned changes nothing', restorePicture(before, key('dog-01.png')).state === before)
check('restore is itself undoable', binStateAt(undoLast(restored.state).state, key('dog-01.png')) === 'binned')

console.log('== md5 arrives after the swipe')
let m = queuePicture(emptyBrowse(), DEFAULT_QUEUE_ID, key('fish-01.png')).state
m = ensureQueue(m, { id: 'q-b', name: 'B', target: { room: '!b:example.test' } }).state
m = queuePicture(m, 'q-b', key('fish-01.png')).state
const hashed = setMd5(m, key('fish-01.png'), MD5A)
check('it fills every queue holding that picture', hashed.queues.every((q) => q.items[0].md5 === MD5A))
check('setting it is not an undo step', hashed.undo.length === m.undo.length)
check('a malformed md5 is refused', setMd5(m, key('fish-01.png'), 'not-a-hash') === m)
check('an md5 for another file at that path changes nothing', setMd5(m, key('fish-01.png', 200), MD5A) === m)
check('an md5 for a picture in no queue changes nothing', setMd5(m, key('other.png'), MD5A) === m)

console.log('== a kept md5 is never replaced by another')
const markA = setMd5(binned.state, key('dog-01.png'), MD5A)
const markAB = setMd5(markA, key('dog-01.png'), MD5B)
check('a mark kept with md5 A stays A when B is read', markAB.bin[0].md5 === MD5A, markAB.bin)
check('so the other file (B) is still stale, never hidden', binStateAt(markAB, key('dog-01.png'), MD5B) === 'stale')
const itemA = setMd5(q1.state, key('bird-01.png'), MD5A)
const itemAB = setMd5(itemA, key('bird-01.png'), MD5B).queues[0].items[0]
check('a queue item kept with md5 A stays A when B is read', itemAB.md5 === MD5A)
check('so the other file (B) is never current for a send', !itemCurrent(itemAB, key('bird-01.png'), MD5B))
let uu = queuePicture(emptyBrowse(), DEFAULT_QUEUE_ID, key('cat-01.png')).state
uu = binPicture(uu, key('cat-01.png')).state
uu = setMd5(uu, key('cat-01.png'), MD5A)
const unbinned = undoLast(uu).state
check('an md5 read between a bin and its undo comes back with the item', unbinned.queues[0].items[0]?.md5 === MD5A, unbinned.queues[0].items)
let rr = binPicture(emptyBrowse(), key('cat-02.png')).state
rr = restorePicture(rr, key('cat-02.png')).state
rr = setMd5(rr, key('cat-02.png'), MD5A)
check('an md5 read between a restore and its undo comes back with the mark', undoLast(rr).state.bin[0]?.md5 === MD5A)
check('binning a file whose mark is stale by md5 only replaces the mark', binPicture(markA, key('dog-01.png'), MD5B).outcome === 'binned')
check('binning the same file again is already binned', binPicture(markA, key('dog-01.png'), MD5A).outcome === 'already-binned')
const binWith = binPicture(emptyBrowse(), key('cat-03.png'), MD5B).state
check('binning with an md5 keeps that md5 on the mark', binWith.bin[0]?.md5 === MD5B, binWith.bin)
check('and that mark hides no other file at the same path', queuePicture(binWith, DEFAULT_QUEUE_ID, key('cat-03.png'), MD5A).outcome === 'queued')
const qStale = queuePicture(markA, DEFAULT_QUEUE_ID, key('dog-01.png'), MD5B)
check('queueing a file whose mark is stale by md5 only queues it, with its md5', qStale.outcome === 'queued' && qStale.state.queues[0].items.at(-1)?.md5 === MD5B, qStale.outcome)
check('queueing the binned file itself still says binned', queuePicture(markA, DEFAULT_QUEUE_ID, key('dog-01.png'), MD5A).outcome === 'binned')
check('queueing a different file under a queued key says so and changes nothing', queuePicture(itemA, DEFAULT_QUEUE_ID, key('bird-01.png'), MD5B).outcome === 'other-file-queued')

console.log('== undo is bounded')
let many = emptyBrowse()
for (let i = 0; i < UNDO_LIMIT + 10; i++) many = queuePicture(many, DEFAULT_QUEUE_ID, key(`n-${i}.png`)).state
check(`undo keeps the last ${UNDO_LIMIT} steps`, many.undo.length === UNDO_LIMIT)
check('the queue itself keeps everything', many.queues[0].items.length === UNDO_LIMIT + 10)

console.log('== it survives a reload, read strictly')
const saved = JSON.parse(JSON.stringify(rebin.state)) as unknown
const loaded = readBrowse(saved) ?? emptyBrowse()
check('a saved state reads back the same', same(loaded, rebin.state))
check('undo still works after the reload', same(undoLast(loaded).state.bin, binned.state.bin))
const refused = (v: unknown) => readBrowse(v) === null
check('a damaged state is refused, never read as empty (the store keeps it)', refused({ queues: 7, bin: 'x' }) && refused(undefined))
const good = JSON.parse(JSON.stringify(before)) as { queues: { items: unknown[] }[] }
good.queues[1].items.push({ key: { folder: 'folder-one', path: 5, size: 1, modified: 1 }, md5: null })
check('one malformed item refuses the whole state, with no silent partial', refused(good))
const climb = JSON.parse(JSON.stringify(before)) as { queues: { items: { key: PictureKey }[] }[] }
climb.queues[1].items[0].key.path = '../x.png'
check('a saved path that climbs out of its folder is refused', refused(climb))
const noDefault = JSON.parse(JSON.stringify(before)) as { queues: { id: string }[] }
noDefault.queues = noDefault.queues.filter((q) => q.id !== DEFAULT_QUEUE_ID)
check('a saved state without the default queue gets it back', readBrowse(noDefault)?.queues.some((q) => q.id === DEFAULT_QUEUE_ID) === true)
type Raw = { queues: { id: string; target: unknown; items: unknown[] }[]; bin: unknown[]; undo: unknown[] }
const raw = (st: BrowseState) => JSON.parse(JSON.stringify(st)) as Raw
const long = raw(many)
long.undo = [...long.undo.slice(0, 10), ...long.undo]
check(`a saved undo list longer than ${UNDO_LIMIT} loads cut to its last ${UNDO_LIMIT}`, same(readBrowse(long)?.undo, many.undo), readBrowse(long)?.undo.length)
const dupId = raw(before)
dupId.queues.push({ ...dupId.queues[1], target: { room: '!other:example.test' } })
check('two queues with one id are refused', refused(dupId))
const dupTarget = raw(before)
dupTarget.queues.push({ ...dupTarget.queues[1], id: 'q-copy', items: [] })
check('two queues with one target are refused', refused(dupTarget))
const defTarget = raw(before)
defTarget.queues[0].target = { room: '!x:example.test' }
check('a default queue with a target is refused', refused(defTarget))
const twice = raw(before)
twice.queues[1].items.push(twice.queues[1].items[0])
check('the same picture twice in one queue is refused', refused(twice))
const badStep = raw(before)
badStep.undo.push({ kind: 'nope' })
check('a bad undo step refuses the state', refused(badStep))
const badMark = raw(binned.state)
badMark.bin.push({ key: { folder: 'folder-one', path: '../x.png', size: 1, modified: 1 }, md5: null })
check('a bad bin mark refuses the state', refused(badMark))
const twoMarks = raw(binned.state)
twoMarks.bin.push({ ...(twoMarks.bin[0] as object), key: { ...(twoMarks.bin[0] as { key: PictureKey }).key, size: 999 } })
check('two bin marks at one path are refused', refused(twoMarks))
for (const bad of ['../x.png', '/x.png', 'a/../../x.png', '', 'a//b.png', 'a\\b.png']) {
  check(`queueing path ${JSON.stringify(bad)} is refused`, queuePicture(emptyBrowse(), DEFAULT_QUEUE_ID, key(bad)).outcome === 'refused')
}
check('a fractional size is refused', queuePicture(emptyBrowse(), DEFAULT_QUEUE_ID, key('a.png', 1.5)).outcome === 'refused')
check('a nested path is fine', queuePicture(emptyBrowse(), DEFAULT_QUEUE_ID, key('sub/a.png')).outcome === 'queued')

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nquickqueue browse: all checks passed')
