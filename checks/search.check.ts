// Checks for message search across plain and encrypted rooms (search.ts).
//
// The server's /search sees only what it stores in the clear, so an encrypted
// room never appears in its answer. These hold that such rooms are searched
// over the messages this browser has decrypted, and that the outcome SAYS so,
// rather than answering "No matches" about a room it could not read.
import { readFileSync } from 'node:fs'
import { encryptedNote, encryptedRoomsInScope, search } from '../src/client/search.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const ev = (roomId: string, id: string, body: string, ts: number) => ({
  getType: () => 'm.room.message', isRedacted: () => false, getContent: () => ({ msgtype: 'm.text', body }),
  getId: () => id, getRoomId: () => roomId, getSender: () => '@a:x.net', getTs: () => ts,
})
const room = (roomId: string, encrypted: boolean, events: ReturnType<typeof ev>[], membership = 'join') => ({
  roomId, hasEncryptionStateEvent: () => encrypted, getMyMembership: () => membership,
  getLiveTimeline: () => ({ getEvents: () => events }),
})
const PLAIN = '!plain:x.net', DM = '!dm:x.net', DM2 = '!dm2:x.net'
const rooms = [
  room(PLAIN, false, [ev(PLAIN, '$p-loaded', 'hello loaded plain', 5)]),
  room(DM, true, [ev(DM, '$d1', 'hello from the dm', 30), ev(DM, '$d2', 'nothing here', 31)]),
  room(DM2, true, [ev(DM2, '$e1', 'HELLO again', 20)]),
  room('!left:x.net', true, [ev('!left:x.net', '$l', 'hello left', 40)], 'leave'),
]
// The server answers for the plain room only: it holds ciphertext for the rest.
const serverHit = { result: { event_id: '$p-server', room_id: PLAIN, sender: '@b:x.net', origin_server_ts: 10, content: { body: 'hello from the server' } } }
const fakeClient = (serverOk = true): any => ({
  getRoom: (id: string) => rooms.find((r) => r.roomId === id) ?? null,
  getRooms: () => rooms,
  searchMessageText: async () => {
    if (!serverOk) throw Object.assign(new Error('no'), { httpStatus: 404 })
    return { search_categories: { room_events: { results: [serverHit] } } }
  },
})

console.log('== which rooms the server cannot search')
{
  const c = fakeClient()
  check('all rooms: the joined encrypted ones, not a left one', [...encryptedRoomsInScope(c, 'all', null)].sort().join() === [DM, DM2].sort().join())
  check('this room, encrypted', encryptedRoomsInScope(c, 'room', DM).size === 1)
  check('this room, plain', encryptedRoomsInScope(c, 'room', PLAIN).size === 0)
  check('an unknown room is not claimed', encryptedRoomsInScope(c, 'room', '!nope:x.net').size === 0 && encryptedRoomsInScope(c, 'room', null).size === 0)
}

console.log('== the note')
check('none when nothing encrypted is in scope', encryptedNote(0, 'room') === undefined && encryptedNote(0, 'all') === undefined)
check('this room: says it is encrypted and the search is partial', /encrypted/.test(encryptedNote(1, 'room')!) && /not a complete search/.test(encryptedNote(1, 'room')!))
check('all rooms: counts them, singular and plural', /^1 encrypted conversation cannot/.test(encryptedNote(1, 'all')!) && /^3 encrypted conversations cannot/.test(encryptedNote(3, 'all')!))

console.log('== a search that reaches encrypted rooms')
{
  const all = await search(fakeClient(), 'hello', 'all', null)
  const ids = all.hits.map((h) => h.eventId)
  check('all rooms: the server\'s hits AND the decrypted messages loaded here', ids.includes('$p-server') && ids.includes('$d1') && ids.includes('$e1'), ids)
  check('the plain room is not searched twice (server only, no loaded copy)', !ids.includes('$p-loaded'), ids)
  check('a left room is not searched', !ids.includes('$l'))
  check('newest first across both sources', ids.join() === '$d1,$e1,$p-server', ids)
  check('and it says two encrypted conversations were searched only that far', all.source === 'server' && all.encryptedNote === encryptedNote(2, 'all'))

  const inDm = await search(fakeClient(), 'hello', 'room', DM)
  check('in an encrypted DM: its loaded matches, not "no matches"', inDm.hits.map((h) => h.eventId).join() === '$d1', inDm.hits)
  check('and the note for this room', inDm.encryptedNote === encryptedNote(1, 'room'))

  const plain = await search(fakeClient(), 'hello', 'room', PLAIN)
  check('a plain room is searched by the server alone, with no note', plain.hits.map((h) => h.eventId).join() === '$p-server' && plain.encryptedNote === undefined)

  const declined = await search(fakeClient(false), 'hello', 'all', null)
  check('a server that declines still falls back to everything loaded, said as partial', declined.source === 'local' && !!declined.degradedReason && declined.hits.length === 4 - 1)
}

console.log('== the panel says it')
{
  const panel = readFileSync(new URL('../src/ui/SearchPanel.tsx', import.meta.url), 'utf8')
  check('the note is shown with the server\'s results', /outcome\?\.source === 'server' && outcome\.encryptedNote && \(/.test(panel) && /\{outcome\.encryptedNote\}/.test(panel))
  check('an empty search in an encrypted room says "in loaded messages"', /scope === 'room' && outcome\.encryptedNote\) \? ' in loaded messages'/.test(panel))
  const tl = readFileSync(new URL('../src/ui/Timeline.tsx', import.meta.url), 'utf8')
  const dock = readFileSync(new URL('../src/ui/DmDock.tsx', import.meta.url), 'utf8')
  check('the DM dock renders the Timeline that opens the search panel', /<SearchPanel client=\{client\} room=\{room\}/.test(tl) && /<Timeline\b/.test(dock))
}

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'))
process.exit(failures === 0 ? 0 : 1)
