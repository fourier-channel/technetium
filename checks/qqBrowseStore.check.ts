// The browse state's home in IndexedDB (folderStore.ts, version 5): the
// upgrade from version 4 keeps every record of the four older stores, the
// state round-trips, an unreadable saved state loads as empty AND says so,
// and forgetting a folder drops its pictures from the queues and the bin.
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
check('a fresh browse store is not reported as discarded', first.discarded === false)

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
await browse.save(s)
const back = await browse.load()
check('a saved state loads back the same', JSON.stringify(back.state) === JSON.stringify(s), back)
check('a readable state is not reported as discarded', back.discarded === false)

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
check('an unreadable state is reported as discarded', bad.discarded === true)

// --- forgetting a folder --------------------------------------------------------

await browse.save(s)
await store.forgetRoot(1)
const after = await browse.load()
const paths = after.state.queues.flatMap((q) => q.items.map((i) => `${i.key.folder}:${i.key.path}`))
check('forgetting folder 1 drops its queued picture', !paths.includes('1:sub/fake-1.png'), paths)
check('forgetting folder 1 keeps folder 2 queued', paths.includes('2:fake-3.png'), paths)
check('forgetting folder 1 drops its bin mark', after.state.bin.every((m) => m.key.folder !== '1'), after.state.bin)
check('forgetting folder 1 drops its undo steps', JSON.stringify(after.state.undo).indexOf('"folder":"1"') === -1, after.state.undo)
check('folder 2 survives forgetting folder 1', (await store.listRoots()).map((r) => r.name).join(',') === 'fake-folder-b')

if (failures) {
  console.log(`quickqueue browse store: ${failures} FAILED`)
  process.exit(1)
}
console.log('quickqueue browse store: all checks passed')
