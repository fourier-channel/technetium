// A search inside one conversation the server cannot read, or one whose
// encryption is not known here, never sends the words to the server: the
// server could not search it, so the request would only tell it what the
// person was looking for. A search over all rooms still asks the server for
// the readable rooms, and its note says the words went there.
import { search, encryptedNote } from '../src/client/search.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log('  ok   ' + name)
  } else {
    failures++
    console.log('  FAIL ' + name, extra ?? '')
  }
}

const ev = (roomId: string, id: string, body: string, ts: number) => ({
  getType: () => 'm.room.message', isRedacted: () => false, getContent: () => ({ msgtype: 'm.text', body }),
  getId: () => id, getRoomId: () => roomId, getSender: () => '@a:example.test', getTs: () => ts,
})
const room = (roomId: string, encrypted: boolean, events: ReturnType<typeof ev>[]) => ({
  roomId, hasEncryptionStateEvent: () => encrypted, getMyMembership: () => 'join',
  getLiveTimeline: () => ({ getEvents: () => events }),
})
const PLAIN = '!plain:example.test', DM = '!dm:example.test'
const rooms = [
  room(PLAIN, false, [ev(PLAIN, '$p', 'hello plain', 5)]),
  room(DM, true, [ev(DM, '$d', 'hello dm', 30)]),
]
function client() {
  const asked: string[] = []
  const c: any = {
    getRoom: (id: string) => rooms.find((r) => r.roomId === id) ?? null,
    getRooms: () => rooms,
    searchMessageText: async (o: { query: string }) => {
      asked.push(o.query)
      return { search_categories: { room_events: { results: [] } } }
    },
  }
  return { c, asked }
}

console.log('\n-- the words stay here for a conversation the server cannot read --')
{
  const { c, asked } = client()
  const r = await search(c, 'hello', 'room', DM)
  check('encrypted conversation: the server is not asked', asked.length === 0, asked)
  check('its loaded matches are shown', r.hits.map((h) => h.eventId).join() === '$d', r.hits)
  check('answered locally, with the encrypted note', r.source === 'local' && r.encryptedNote === encryptedNote(1, 'room'), r)
}
{
  const { c, asked } = client()
  const r = await search(c, 'hello', 'room', '!unknown:example.test')
  check('a conversation not known here: the server is not asked', asked.length === 0, asked)
  check('and nothing is claimed about it', r.source === 'local' && r.hits.length === 0, r)
}
{
  const { c, asked } = client()
  const r = await search(c, 'hello', 'room', null)
  check('no conversation given: the server is not asked', asked.length === 0 && r.source === 'local', { asked, r })
}

console.log('\n-- readable rooms still use the server --')
{
  const { c, asked } = client()
  await search(c, 'hello', 'room', PLAIN)
  check('a readable conversation asks the server', asked.join() === 'hello', asked)
}
{
  const { c, asked } = client()
  const r = await search(c, 'hello', 'all', null)
  check('all rooms asks the server', asked.join() === 'hello', asked)
  check('and its note says the words were sent to the server', /sent to the server/.test(r.encryptedNote ?? ''), r.encryptedNote)
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
