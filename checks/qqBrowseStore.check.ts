// The browse state's home in IndexedDB (folderStore.ts, version 5): the
// upgrade from version 4 keeps every record of the four older stores, the
// state round-trips, a change is applied to what is stored (two tabs lose
// nothing), an unreadable saved state is reported and kept, never written
// over, forgetting a folder drops its pictures and any copy that cannot be
// read and says how many, and an older page meeting a newer database is
// told to reload, not shown an empty QuickQueue.
// Made-up folders, paths and bytes only.
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'

const g = globalThis as unknown as Record<string, unknown>
g.indexedDB = new IDBFactory()
g.IDBKeyRange = IDBKeyRange

const store = await import('../src/qq/folderStore.ts')
const bq = await import('../src/qq/browseQueue.ts')

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}

const DB = 'technetium-quickqueue'

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

/** A version 4 database exactly as the shipped code made it, with a record
 *  in each of its four stores. */
async function makeV4(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(DB, 4)
    open.onupgradeneeded = () => {
      const db = open.result
      db.createObjectStore('roots', { keyPath: 'id', autoIncrement: true })
      db.createObjectStore('kept', { keyPath: 'rootId' })
      db.createObjectStore('listings', { keyPath: 'rootId' })
      db.createObjectStore('thumbs', { keyPath: 'key' }).createIndex('at', 'at')
    }
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['roots', 'kept', 'listings', 'thumbs'], 'readwrite')
      tx.objectStore('roots').put({ id: 1, name: 'fake-folder-a', picked: { count: 2, digest: 'x' } })
      tx.objectStore('roots').put({ id: 2, name: 'fake-folder-b', picked: { count: 1, digest: 'y' } })
      tx.objectStore('kept').put({ rootId: 1, bytes: new Uint8Array([1, 2, 3]) })
      tx.objectStore('listings').put({ rootId: 1, bytes: new Uint8Array([4, 5]) })
      tx.objectStore('thumbs').put({ key: '1/sub/fake-1.png', at: 1000, bytes: new Uint8Array([9]) })
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => reject(tx.error)
    }
    open.onerror = () => reject(open.error)
  })
}

async function rawDb(): Promise<IDBDatabase> {
  return req(indexedDB.open(DB))
}

await makeV4()

// --- the upgrade, through the real code --------------------------------------

const browse = store.browserBrowse()
const first = await browse.load()
check('a fresh browse store loads the empty state', JSON.stringify(first.state) === JSON.stringify(bq.emptyBrowse()), first)
check('a fresh browse store reports nothing unreadable', first.unreadableKept === 0, first)

{
  const db = await rawDb()
  check('the database is now version 5', db.version === 5, db.version)
  check('the browse store exists', db.objectStoreNames.contains('browse'))
  for (const s of ['roots', 'kept', 'listings', 'thumbs']) check(`the ${s} store survives`, db.objectStoreNames.contains(s))
  const tx = db.transaction(['roots', 'kept', 'listings', 'thumbs'], 'readonly')
  const roots = await req(tx.objectStore('roots').getAll())
  const kept = await req(tx.objectStore('kept').getAll())
  const listings = await req(tx.objectStore('listings').getAll())
  const thumbs = await req(tx.objectStore('thumbs').getAll())
  const thumbIdx = tx.objectStore('thumbs').indexNames.contains('at')
  db.close()
  check('both roots survive', roots.length === 2 && roots[0].name === 'fake-folder-a' && roots[1].name === 'fake-folder-b', roots)
  check('the kept index survives', kept.length === 1 && kept[0].rootId === 1 && kept[0].bytes.length === 3, kept)
  check('the listing survives', listings.length === 1 && listings[0].bytes[1] === 5, listings)
  check('the thumbnail survives', thumbs.length === 1 && thumbs[0].key === '1/sub/fake-1.png' && thumbs[0].at === 1000, thumbs)
  check('the thumbnails keep their last-used index', thumbIdx)
}

const listed = await store.listRoots()
check('listRoots still reads both roots after the upgrade', listed.map((r) => r.name).join(',') === 'fake-folder-a,fake-folder-b', listed.map((r) => r.name))
check('the listing still reads through its accessor', (await store.browserListing(1).read())?.[0] === 4)

// --- round trip ----------------------------------------------------------------

const keyA = { folder: '1', path: 'sub/fake-1.png', size: 10, modified: 111 }
const keyA2 = { folder: '1', path: 'fake-2.png', size: 20, modified: 222 }
const keyB = { folder: '2', path: 'fake-3.png', size: 30, modified: 333 }
let s = bq.emptyBrowse()
s = bq.queuePicture(s, bq.DEFAULT_QUEUE_ID, keyA).state
s = bq.queuePicture(s, bq.DEFAULT_QUEUE_ID, keyB).state
s = bq.binPicture(s, keyA2).state
await browse.change(() => ({ state: s }))
const back = await browse.load()
check('a saved state loads back the same', JSON.stringify(back.state) === JSON.stringify(s), back)
check('a readable state reports nothing unreadable', back.unreadableKept === 0, back)

// --- two tabs ------------------------------------------------------------------
// Each tab loaded the same state earlier; each applies its own swipe. The
// change is applied to what is stored, so neither swipe is lost.
{
  const tabA = store.browserBrowse()
  const tabB = store.browserBrowse()
  await tabA.load()
  await tabB.load()
  const one = { folder: '2', path: 'fake-one.png', size: 1, modified: 1 }
  const two = { folder: '2', path: 'fake-two.png', size: 2, modified: 2 }
  const gotA = await tabA.change((cur) => bq.queuePicture(cur, bq.DEFAULT_QUEUE_ID, one))
  const gotB = await tabB.change((cur) => bq.queuePicture(cur, bq.DEFAULT_QUEUE_ID, two))
  check('each tab is told its own outcome', gotA.outcome === 'queued' && gotB.outcome === 'queued', [gotA.outcome, gotB.outcome])
  const both = (await browse.load()).state.queues[0].items.map((i) => i.key.path)
  check('two tabs each queue a picture and both are kept', both.includes('fake-one.png') && both.includes('fake-two.png'), both)
  check('the second tab saw the first tab\'s picture', gotB.state.queues[0].items.some((i) => i.key.path === 'fake-one.png'))
  const before = JSON.stringify((await browse.load()).state)
  const own = new Error('made-up failure')
  let caught: unknown = null
  try { await tabA.change(() => { throw own }) } catch (e) { caught = e }
  check('a change that throws rejects with its own error', caught === own, caught)
  check('and writes nothing', JSON.stringify((await browse.load()).state) === before)
  // What fn returns is read back before anything is written: a state that
  // would not load is refused, and the saved one is left as it was.
  let asyncErr: unknown = null
  // @ts-expect-error -- the type refuses an async fn; this proves the store does too
  try { await tabA.change(async (cur) => ({ state: cur })) } catch (e) { asyncErr = e }
  check('an async change is refused', asyncErr instanceof Error && /could not be read back/.test(asyncErr.message), asyncErr)
  check('and the saved state is unchanged', JSON.stringify((await browse.load()).state) === before)
  let twiceErr: unknown = null
  try {
    await tabA.change((cur) => {
      const q = cur.queues[0]
      return { state: { ...cur, queues: [{ ...q, items: [...q.items, q.items[0]] }, ...cur.queues.slice(1)] } }
    })
  } catch (e) { twiceErr = e }
  check('a change that puts one picture twice in a queue is refused', twiceErr instanceof Error && /could not be read back/.test(twiceErr.message), twiceErr)
  const after = await browse.load()
  check('and the saved state is unchanged, with nothing kept as unreadable', JSON.stringify(after.state) === before && after.unreadableKept === 0, after.unreadableKept)
  await browse.change(() => ({ state: s }))
}

// --- unreadable ---------------------------------------------------------------

{
  const db = await rawDb()
  const tx = db.transaction(['browse'], 'readwrite')
  tx.objectStore('browse').put({ id: 'state', state: { queues: 'not a list', bin: [], undo: [] } })
  await new Promise<void>((resolve) => { tx.oncomplete = () => resolve() })
  db.close()
}
const bad = await browse.load()
check('an unreadable state loads as empty', JSON.stringify(bad.state) === JSON.stringify(bq.emptyBrowse()), bad)
check('an unreadable state is reported, not read as nothing saved', bad.unreadableKept === 1, bad)
await browse.change(() => ({ state: s }))
const afterSave = await browse.load()
check('a save after an unreadable load writes the new state', JSON.stringify(afterSave.state) === JSON.stringify(s), afterSave)
check('and still reports the unreadable copy kept', afterSave.unreadableKept === 1, afterSave)
async function keptCopies(): Promise<unknown[]> {
  const db = await rawDb()
  const rows = await req(db.transaction(['browse'], 'readonly').objectStore('browse').getAll()) as { id: string; state: unknown }[]
  db.close()
  return rows.filter((r) => r.id !== 'state').map((r) => r.state)
}
const copies = await keptCopies()
check('the unreadable copy is kept as it was, never written over', copies.length === 1 && JSON.stringify(copies[0]) === JSON.stringify({ queues: 'not a list', bin: [], undo: [] }), copies)
await browse.change(() => ({ state: s }))
check('a second save keeps one copy, not two', (await keptCopies()).length === 1)

// --- forgetting a folder --------------------------------------------------------

await browse.change(() => ({ state: s }))
const forgot = await store.forgetRoot(1)
check('forgetting a folder drops the copy that cannot be read, and says so', forgot.unreadableDropped === 1, forgot)
const after = await browse.load()
const paths = after.state.queues.flatMap((q) => q.items.map((i) => `${i.key.folder}:${i.key.path}`))
check('forgetting folder 1 drops its queued picture', !paths.includes('1:sub/fake-1.png'), paths)
check('forgetting folder 1 keeps folder 2 queued', paths.includes('2:fake-3.png'), paths)
check('forgetting folder 1 drops its bin mark', after.state.bin.every((m) => m.key.folder !== '1'), after.state.bin)
check('forgetting folder 1 drops its undo steps', JSON.stringify(after.state.undo).indexOf('"folder":"1"') === -1, after.state.undo)
check('folder 2 survives forgetting folder 1', (await store.listRoots()).map((r) => r.name).join(',') === 'fake-folder-b')
check('nothing unreadable is left after forgetting', after.unreadableKept === 0 && (await keptCopies()).length === 0, after)

// --- forgetting with a state that cannot be read ---------------------------------
// A copy that cannot be read may still name the forgotten folder's files and
// cannot be cut down to the rest, so forgetting a folder drops it and counts
// it; it is not replaced by an empty state that hides the loss.
async function putRaw(id: string, state: unknown) {
  const db = await rawDb()
  const tx = db.transaction(['browse'], 'readwrite')
  tx.objectStore('browse').put({ id, state })
  await new Promise<void>((resolve) => { tx.oncomplete = () => resolve() })
  db.close()
}
await putRaw('state', { queues: 'not a list', bin: [], undo: [] })
await putRaw('unreadable-1', { queues: 'also not a list', bin: [], undo: [] })
check('an unreadable state and a kept copy are both counted', (await browse.load()).unreadableKept === 2)
const forgot2 = await store.forgetRoot(2)
check('forgetting drops the unreadable state and the copy, and says two', forgot2.unreadableDropped === 2, forgot2)
const left = await browse.load()
check('afterwards nothing unreadable is left', left.unreadableKept === 0 && (await keptCopies()).length === 0, left)
{
  const db = await rawDb()
  const rows = await req(db.transaction(['browse'], 'readonly').objectStore('browse').getAll()) as unknown[]
  db.close()
  check('and no empty state is written in its place', rows.length === 0, rows)
}

// --- an older page meeting a newer database ------------------------------------
// A rollback, or a tab left open across a deploy, opens the database at a
// lower version than it has: VersionError. The line says to reload.
{
  g.indexedDB = new IDBFactory()
  const db = await req(indexedDB.open(DB, 99))
  db.close()
  let err: unknown = null
  try { await store.listRoots() } catch (e) { err = e }
  check('an older page meeting a newer database is refused', err !== null)
  check('and is told to reload, not that storage is off', store.storageProblem(err) === store.STORAGE_NEWER, store.storageProblem(err))
  check('any other storage failure keeps the private-window line', store.storageProblem(new Error('made-up')) === store.STORAGE_REFUSED)
}

if (failures) {
  console.log(`quickqueue browse store: ${failures} FAILED`)
  process.exit(1)
}
console.log('quickqueue browse store: all checks passed')
