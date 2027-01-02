// Checks for the open room's deeper timeline window (client/openRoomSync.ts).
//
// The list asks for one timeline event per room. The rooms a person has open
// are also subscribed with a window of 10, on EVERY request, because
// simplified sliding sync keeps no request parameter between requests: the
// SDK's own room subscriptions are sent once and then taken as confirmed, so
// they are in force for one answer. That fault made the first measurement of
// this change (board #5157) read as "no effect". So the heart of this check is
// one predicate, `missingAfterFirst`: every request after the room was opened
// carries the room's subscription. It is run against the SDK's REAL request
// loop (lib/sliding-sync.js, started here against a fake transport), and, as
// a control, against the SDK's own once-only subscription, where it must find
// requests missing the room -- a predicate that cannot see the fault proves
// nothing about the fix.
//
// Then: the subscription follows the open room (open, switch, a second open
// room, leave, a lost position, a reconnect), opening a room resends at once
// rather than after the long poll, the wiring in slidingSync.ts gives the
// subscription the list's own required_state, and the first answer after a
// room is opened -- up to 10 older messages, overlapping what is loaded -- adds
// no duplicates and leaves the newest message where the reader has it (the
// SDK's processRoomData on a real Room).
//
// What is NOT proven here: the behaviour against a live homeserver (measured
// separately, #5157), or that the scroll position on screen holds -- the
// timeline view's own code does that for any older events landing at the top.
//
// This check loads SDK runtime modules itself; the module under check imports
// SDK types only (O-tp9).
import { readFileSync } from 'node:fs'
import {
  OPEN_ROOM_TIMELINE_LIMIT,
  createOpenRooms,
  followOpenRooms,
  joinedOnly,
  asScrollback,
  openRoomTransport,
  withOpenRooms,
} from '../src/client/openRoomSync.ts'
import { isTimelineGap } from '../src/client/timelineGap.ts'
import { SlidingSync } from 'matrix-js-sdk/lib/sliding-sync.js'
import type { MSC3575List, MSC3575RoomSubscription, MSC3575SlidingSyncRequest, MSC3575SlidingSyncResponse } from 'matrix-js-sdk/lib/sliding-sync'
import { logger as sdkLogger } from 'matrix-js-sdk/lib/logger.js'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const levels = sdkLogger as unknown as { getLevel(): number; setLevel(level: number | string): void }
const loggerWas = levels.getLevel()
levels.setLevel('silent')

const STATE: [string, string][] = [['m.room.encryption', ''], ['m.room.name', '']]
const SUB: MSC3575RoomSubscription = { timeline_limit: OPEN_ROOM_TIMELINE_LIMIT, required_state: STATE }
const tick = () => new Promise<void>((r) => setTimeout(r, 0))

// Of the requests from index `from` on, those that do not carry `id` with the
// open-room window. The one fact this change exists for.
function missingAfterFirst(bodies: MSC3575SlidingSyncRequest[], id: string, from: number): number[] {
  const out: number[] = []
  for (let i = from + 1; i < bodies.length; i++) {
    const s = bodies[i].room_subscriptions?.[id]
    if (!s || s.timeline_limit !== OPEN_ROOM_TIMELINE_LIMIT) out.push(i)
  }
  return out
}

// ----------------------------------------------------------------- pure parts
function pure() {
  console.log('== withOpenRooms, joinedOnly, the open-rooms store')
  const body: MSC3575SlidingSyncRequest = { lists: {}, timeout: 1 } as MSC3575SlidingSyncRequest
  check('no open room leaves the body as it was', withOpenRooms(body, [], SUB) === body)
  const one = withOpenRooms(body, ['!a'], SUB)
  check('an open room is subscribed with the window and state given',
    one.room_subscriptions?.['!a']?.timeline_limit === 10 && one.room_subscriptions?.['!a']?.required_state === STATE)
  check('the SDK\'s body is not written to', body.room_subscriptions === undefined)
  const sdks = withOpenRooms({ ...body, room_subscriptions: { '!x': { timeline_limit: 1 } }, unsubscribe_rooms: ['!a', '!y'] } as MSC3575SlidingSyncRequest, ['!a'], SUB)
  check('a subscription the SDK made is kept', sdks.room_subscriptions?.['!x']?.timeline_limit === 1)
  check('an open room is never also unsubscribed in the same request',
    JSON.stringify(sdks.unsubscribe_rooms) === '["!y"]', sdks.unsubscribe_rooms)
  const gone = withOpenRooms({ ...body, unsubscribe_rooms: ['!a'] } as MSC3575SlidingSyncRequest, ['!a'], SUB)
  check('and an emptied unsubscribe list is dropped, not sent empty', !('unsubscribe_rooms' in gone))

  const m: Record<string, string> = { '!a': 'join', '!b': 'leave', '!c': 'invite' }
  check('only joined rooms are subscribed', JSON.stringify(joinedOnly(['!a', '!b', '!c', '!d'], (id) => m[id])) === '["!a"]')

  const store = createOpenRooms()
  let changes = 0
  store.onChange(() => changes++)
  store.set(['!b', null, '!a', undefined, '', '!a'])
  check('the store keeps each id once, drops nulls and blanks', JSON.stringify(store.current()) === '["!a","!b"]', store.current())
  store.set(['!a', '!b'])
  store.set(['!b', '!a', null])
  check('publishing the same rooms again is not a change', changes === 1, changes)
  store.set(['!a'])
  check('a different set is', changes === 2, changes)

  // followOpenRooms on a stand-in: the SDK's stop() ends the loop, so a
  // listener left behind sends nothing there and the loop check below cannot
  // see it; it would still call resend on a dead instance for every layout
  // change for the rest of the page's life.
  const follow = createOpenRooms()
  let resends = 0
  let stops = 0
  const fake = { resend: () => { resends++ }, stop: () => { stops++ } }
  followOpenRooms(fake, follow)
  follow.set(['!a'])
  check('a change of open rooms resends', resends === 1, resends)
  fake.stop()
  follow.set(['!b'])
  check('stop still stops, and after it a change resends nothing', stops === 1 && resends === 1, { stops, resends })

  // asScrollback: only an expanded answer that is not already limited changes,
  // and only its limited flag; nothing it is handed is mutated.
  type Rooms = NonNullable<MSC3575SlidingSyncResponse['rooms']>
  const mk = (rooms?: Rooms) => ({ pos: '1', lists: {}, extensions: {}, rooms } as unknown as MSC3575SlidingSyncResponse)
  const expanded = { name: 'x', unstable_expanded_timeline: true, limited: false, timeline: [] } as unknown as Rooms[string]
  const already = { name: 'y', unstable_expanded_timeline: true, limited: true, timeline: [] } as unknown as Rooms[string]
  const plain = { name: 'z', limited: false, timeline: [] } as unknown as Rooms[string]
  const input = mk({ '!x': expanded, '!y': already, '!z': plain })
  const before = JSON.stringify(input)
  const out = asScrollback(input)
  check('asScrollback: an expanded answer that was not limited is handed on as limited', out.rooms?.['!x']?.limited === true, out.rooms?.['!x'])
  check('asScrollback: an expanded answer already limited is the same object', out.rooms?.['!y'] === already)
  check('asScrollback: an answer that was not expanded is the same object, still not limited', out.rooms?.['!z'] === plain && plain.limited === false)
  check('asScrollback: the answer it was handed is unchanged', JSON.stringify(input) === before)
  const none = mk(undefined)
  check('asScrollback: an answer with no rooms is the same object', asScrollback(none) === none)
  const noneExpanded = mk({ '!z': plain })
  check('asScrollback: an answer with nothing expanded is the same object', asScrollback(noneExpanded) === noneExpanded)

  // Handed on as limited, the small room's answer does not read as a gap: the
  // list had already delivered its newest message, which is in the answer.
  const ids = [1, 2, 3, 4, 5, 6].map((n) => '$h' + n)
  check('a small room handed on as limited is not a gap, so it is not reset',
    isTimelineGap({ limited: true, prevBatch: true, received: ids, liveCount: 1, isKnown: (id) => id === '$h6' }) === false)
  check('the control: the same answer with nothing of it held would read as a gap',
    isTimelineGap({ limited: true, prevBatch: true, received: ids, liveCount: 1, isKnown: () => false }) === true)
}

// ------------------------------------------------------------ the real loop
type Step = 'ok' | 'hang' | '400'

function rig(opts: { viaTransport: boolean }) {
  const bodies: MSC3575SlidingSyncRequest[] = []
  const script: Step[] = []
  let pos = 0
  const membership: Record<string, string> = {}
  const store = createOpenRooms()
  // The request the loop is waiting on, once the script has run dry: a long
  // poll with nothing to say. It is answered by the next run()'s first step,
  // or by an abort, as the SDK's resend() does.
  let parked: { answer(step: Step): void } | null = null
  const answer = (step: Step, ok: (r: MSC3575SlidingSyncResponse) => void, fail: (e: unknown) => void) => {
    if (step === '400') fail(Object.assign(new Error('unknown pos'), { httpStatus: 400 }))
    else setTimeout(() => ok({ pos: String(++pos), lists: {}, rooms: {} } as unknown as MSC3575SlidingSyncResponse), 0)
  }
  const send = (req: MSC3575SlidingSyncRequest, _base?: string, signal?: AbortSignal): Promise<MSC3575SlidingSyncResponse> => {
    bodies.push(JSON.parse(JSON.stringify(req)))
    return new Promise((ok, fail) => {
      const step = script.shift()
      if (step) return answer(step, ok, fail)
      const me = { answer: (s: Step) => answer(s, ok, fail) }
      parked = me
      signal?.addEventListener('abort', () => {
        if (parked === me) parked = null
        fail(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      }, { once: true })
    })
  }
  const client = opts.viaTransport
    ? openRoomTransport(send, () => joinedOnly(store.current(), (id) => membership[id]), SUB)
    : { slidingSync: send }
  const lists = new Map<string, MSC3575List>([['rooms', { ranges: [[0, 9]], timeline_limit: 1, required_state: STATE }]])
  const ss = new SlidingSync('http://hs.invalid', lists, { timeline_limit: 1 }, client as never, 20_000)
  if (opts.viaTransport) followOpenRooms(ss, store)
  // Answer the waiting request and the ones after it with `steps`, then wait
  // until the loop is waiting again with the script used up. Waited on, not
  // counted in ticks: after a 400 the SDK sleeps 50 ms before it sends again.
  // A loop that never parks again fails the check loudly rather than passing
  // on whatever requests had been sent by then.
  const run = async (...steps: Step[]) => {
    script.push(...steps)
    const waiting = parked
    if (waiting && script.length) { parked = null; waiting.answer(script.shift()!) }
    const end = Date.now() + 2000
    await tick()
    while (!(parked && script.length === 0)) {
      if (Date.now() > end) throw new Error(`rig: the loop did not come back to a long poll (${script.length} steps unused)`)
      await new Promise((r) => setTimeout(r, 1))
    }
  }
  const settle = () => new Promise((r) => setTimeout(r, 100))
  return { ss, bodies, store, membership, run, settle }
}

async function loop() {
  console.log('== the SDK\'s own request loop, through the open-room transport')
  const r = rig({ viaTransport: true })
  r.membership['!a'] = 'join'
  r.membership['!b'] = 'join'
  r.membership['!dm'] = 'join'
  void r.ss.start()
  await r.run('ok', 'ok')
  check('before any room is open, no request carries a subscription',
    r.bodies.length === 3 && r.bodies.every((b) => !b.room_subscriptions), r.bodies.map((b) => b.room_subscriptions))

  // Opening a room while the long poll is in flight.
  const before = r.bodies.length
  r.store.set(['!a'])
  await r.run()
  check('opening a room resends at once: the long poll is aborted and the next request sent',
    r.bodies.length === before + 1, r.bodies.length - before)
  const opened = before
  check('that request carries the room with the open-room window',
    r.bodies[opened]?.room_subscriptions?.['!a']?.timeline_limit === OPEN_ROOM_TIMELINE_LIMIT)
  check('and the state asked for it is the one given (the list\'s, per the wiring below)',
    JSON.stringify(r.bodies[opened]?.room_subscriptions?.['!a']?.required_state) === JSON.stringify(STATE))
  await r.run('ok', 'ok', 'ok', 'ok', 'ok')
  check('EVERY request after the room was opened carries its subscription',
    r.bodies.length >= opened + 6 && missingAfterFirst(r.bodies, '!a', opened).length === 0,
    { requests: r.bodies.length - opened, missing: missingAfterFirst(r.bodies, '!a', opened) })

  // Switching rooms.
  const sw = r.bodies.length
  r.store.set(['!b'])
  await r.run('ok', 'ok')
  check('switching rooms moves the subscription: every request after carries the new room',
    missingAfterFirst(r.bodies, '!b', sw - 1).length === 0, missingAfterFirst(r.bodies, '!b', sw - 1))
  check('and none carries the old one',
    r.bodies.slice(sw).every((b) => !b.room_subscriptions?.['!a']))

  // A DM open in the dock beside the room.
  const dock = r.bodies.length
  r.store.set(['!b', '!dm'])
  await r.run('ok', 'ok')
  check('a DM open in the dock rides beside the room',
    r.bodies.slice(dock).every((b) => b.room_subscriptions?.['!b'] && b.room_subscriptions?.['!dm']) && r.bodies.length > dock)

  // Leaving the room while the layout still shows it.
  // Nothing resends on a membership change: the request already waiting
  // was sent with the room in it, and the ones sent after it must not be.
  r.membership['!b'] = 'leave'
  const left = r.bodies.length
  await r.run('ok', 'ok')
  const afterLeave = r.bodies.slice(left)
  check('a room just left drops out of the next request; the DM stays',
    afterLeave.length === 2 && afterLeave.every((b) => !b.room_subscriptions?.['!b'] && b.room_subscriptions?.['!dm']),
    afterLeave.map((b) => b.room_subscriptions))

  // A lost position: the server answers 400, the SDK resets.
  r.membership['!b'] = 'join'
  // The waiting request is the one answered 400.
  const lost = r.bodies.length
  check('the request the server refuses still had a position', r.bodies[lost - 1]?.pos !== undefined)
  await r.run('400', 'ok', 'ok')
  const afterLost = r.bodies.slice(lost)
  check('after a lost position the SDK starts over with no position',
    afterLost.length === 3 && afterLost[0].pos === undefined, afterLost.map((b) => b.pos))
  check('and the subscription is in that first request and every one after it',
    afterLost.length === 3 && afterLost.every((b) => b.room_subscriptions?.['!b'] && b.room_subscriptions?.['!dm']),
    afterLost.map((b) => Object.keys(b.room_subscriptions ?? {})))

  // Closing everything.
  const closed = r.bodies.length
  r.store.set([])
  await r.run('ok')
  check('closing the rooms drops the subscriptions from the next request',
    r.bodies.length > closed && r.bodies.slice(closed).every((b) => !b.room_subscriptions))

  // Stopping: a later client's layout must not wake this one.
  r.ss.stop()
  const stopped = r.bodies.length
  r.store.set(['!a'])
  await r.settle()
  check('once the SDK stops the instance, opening a room sends nothing', r.bodies.length === stopped, r.bodies.length - stopped)

  // A reconnect is a new instance against the same store.
  const r2 = rig({ viaTransport: true })
  r2.membership['!a'] = 'join'
  r2.store.set(['!a'])
  void r2.ss.start()
  await r2.run('ok', 'ok')
  check('a new connection carries the open room from its very first request',
    r2.bodies.length >= 3 && r2.bodies.every((b) => b.room_subscriptions?.['!a']), r2.bodies.length)
  r2.ss.stop()

  console.log('== control: the SDK\'s own once-only room subscription')
  const c = rig({ viaTransport: false })
  void c.ss.start()
  await c.run('ok')
  const at = c.bodies.length
  c.ss.modifyRoomSubscriptions(new Set(['!a']))
  c.ss.modifyRoomSubscriptionInfo(SUB)
  await c.run('ok', 'ok', 'ok', 'ok')
  const miss = missingAfterFirst(c.bodies, '!a', at)
  check('the SDK\'s own subscription is in the request that opens it',
    c.bodies.slice(at - 1).some((b) => b.room_subscriptions?.['!a']))
  check('and missing from the requests after it, which the predicate above finds',
    miss.length >= 3, { requests: c.bodies.length - at, missing: miss.length })
  c.ss.stop()
}

// ------------------------------------------------------------------- wiring
function wiring() {
  console.log('== wiring (read from source: proves the shape, not the browser)')
  const src = readFileSync('src/client/slidingSync.ts', 'utf8')
  const build = src.slice(src.indexOf('export function buildSlidingSync'))
  check('the open-room subscription asks for the list\'s own required_state',
    /const openRoomSub = \{ timeline_limit: OPEN_ROOM_TIMELINE_LIMIT, required_state: LIST_REQUIRED_STATE \}/.test(build))
  const roomsList = build.slice(build.indexOf("'rooms',"), build.indexOf("['rosters'"))
  check('the rooms list asks for the same required_state',
    roomsList.length > 0 && /required_state: LIST_REQUIRED_STATE,/.test(roomsList), roomsList.length)
  check('SlidingSync is given the open-room transport, not the client',
    /new SlidingSync\([^\n]*, transport as unknown as MatrixClient, /.test(build) && !/new SlidingSync\([^\n]*,\s*client\b/.test(build))
  check('the transport sends through the client\'s own slidingSync, once per SDK request',
    /openRoomTransport\(\s*\(req, base, signal\) => client\.slidingSync\(req, base, signal\)/.test(build))
  check('only joined rooms are sent', /joinedOnly\(openRooms\.current\(\)/.test(build))
  check('opening a room resends', /followOpenRooms\(ss, openRooms\)/.test(build))
  check('the SDK\'s own subscription calls are not used anywhere',
    !/modifyRoomSubscriptions|useCustomSubscription|addCustomSubscription/.test(src))
  const app = readFileSync('src/App.tsx', 'utf8')
  check('the app publishes the main room and the dock\'s DM while the dock is open',
    /openRooms\.set\(\[openMainRoomId, openDockRoomId\]\)/.test(app)
      && /const openDockRoomId = space\.leaves\.dock\.open \? dockRoom\?\.roomId \?\? null : null/.test(app))
}

// ------------------------------------------------- the first answer on open
// The room was on the list at one event; it is opened, and the next answer
// brings up to 10 older messages. The SDK's processRoomData places them; this
// drives it on a real Room, through the same response path the client uses
// (openRoomTransport), with the flags Synapse really sends.
//
// What Synapse sends when a room's timeline_limit grows on a connection that
// has already sent the room (handlers/sliding_sync/__init__.py, "XXX: Odd
// behavior"): it ignores the from bound and returns the last 10 events, with
// unstable_expanded_timeline true and initial FALSE. It does not set limited
// itself: limited is true only when the room holds more events than were
// asked for. num_live counts the events newer than the connection's position.
async function firstAnswer() {
  console.log('== the first answer after opening a room (matrix-js-sdk processRoomData, the server\'s real flags)')
  const { createClient, RoomEvent } = await import('matrix-js-sdk/lib/matrix.js')
  const { Room } = await import('matrix-js-sdk/lib/models/room.js')
  const { MatrixEvent } = await import('matrix-js-sdk/lib/models/event.js')
  const { EventTimeline } = await import('matrix-js-sdk/lib/models/event-timeline.js')
  const { SlidingSyncSdk } = await import('matrix-js-sdk/lib/sliding-sync-sdk.js')
  const me = '@me:hs.invalid'
  const client = createClient({ baseUrl: 'http://hs.invalid', userId: me, accessToken: 'none', deviceId: 'D' })
  const ss = new SlidingSync('http://hs.invalid', new Map(), {}, { slidingSync: () => new Promise(() => {}) } as never, 20_000)
  const sdk = new SlidingSyncSdk(ss, client, {}, {}) as unknown as {
    processRoomData(c: unknown, room: unknown, data: unknown): Promise<void>
  }
  const raw = (n: number) => ({
    event_id: `$e${n}`, type: 'm.room.message', room_id: '!r', sender: '@a:hs.invalid', origin_server_ts: n, content: { body: 'x' },
  })
  const span = (from: number, to: number) => { const out = []; for (let n = from; n <= to; n++) out.push(raw(n)); return out }
  const ids = (room: InstanceType<typeof Room>) => room.getLiveTimeline().getEvents().map((e) => e.getId())
  const num = (id: string | undefined) => Number(id?.slice(2))

  // The answer reaches the SDK the way the client's does: through the
  // open-room transport, whose response is what SlidingSync hands on.
  const viaTransport = async (room: MSC3575SlidingSyncResponse['rooms'][string]) => {
    const t = openRoomTransport((() => Promise.resolve({ pos: 'p', lists: {}, rooms: { '!r': room }, extensions: {} })) as never, () => [], { timeline_limit: OPEN_ROOM_TIMELINE_LIMIT, required_state: [] })
    const res = await t.slidingSync({ lists: {}, room_subscriptions: {} } as never, undefined, undefined) as MSC3575SlidingSyncResponse
    return res.rooms['!r']
  }

  type Case = {
    name: string; held: [number, number]; answer: [number, number]; limited: boolean; numLive: number; want: [number, number]
    // the server's history before the answer's oldest event, for one page back
    pageBack?: { first: number; limit: number; want: [number, number] }
  }
  const cases: Case[] = [
    { name: 'the room held its newest message only', held: [50, 50], answer: [41, 50], limited: true, numLive: 0, want: [41, 50] },
    { name: 'the reader had paged further back than 10', held: [21, 50], answer: [41, 50], limited: true, numLive: 0, want: [21, 50],
      pageBack: { first: 1, limit: 100, want: [1, 50] } },
    { name: 'a message arrived as the room opened', held: [50, 50], answer: [42, 51], limited: true, numLive: 1, want: [42, 51] },
    { name: 'a small room: fewer than 10 events, all of them sent', held: [6, 6], answer: [1, 6], limited: false, numLive: 0, want: [1, 6] },
  ]
  for (const k of cases) {
    const room = new Room('!r', client, me)
    client.store.storeRoom(room)
    for (const e of span(k.held[0], k.held[1])) room.getLiveTimeline().getTimelineSet().addLiveEvent(new MatrixEvent(e), { addToState: false })
    room.getLiveTimeline().setPaginationToken(`before${k.held[0]}`, EventTimeline.BACKWARDS)
    const heldLast = ids(room).at(-1)
    // Every event the SDK appends at the bottom of the live timeline: what
    // the read marker, the count poll and the chat's "new message" rules see.
    // Heard on the ROOM: a Room made here is not re-emitted through the client.
    const appended: string[] = []
    let heard = 0
    const onTimeline = (ev: InstanceType<typeof MatrixEvent>, _r: unknown, toStart: boolean | undefined) => {
      heard++
      if (!toStart) appended.push(ev.getId()!)
    }
    const heldCount = ids(room).length
    room.on(RoomEvent.Timeline, onTimeline as never)
    const data = await viaTransport({
      name: 'r', required_state: [], timeline: span(k.answer[0], k.answer[1]) as never,
      initial: false, unstable_expanded_timeline: true, limited: k.limited, prev_batch: `before${k.answer[0]}`, num_live: k.numLive,
    } as never)
    await sdk.processRoomData(client, room, data)
    room.off(RoomEvent.Timeline, onTimeline as never)
    const got = ids(room)
    const want = span(k.want[0], k.want[1]).map((e) => e.event_id)
    check(`${k.name}: no duplicates, in order, nothing lost`,
      JSON.stringify(got) === JSON.stringify(want), { got: got.length <= 12 ? got.map(num).join(',') : `${got[0]}..${got.at(-1)} (${got.length})`, dupes: got.length - new Set(got).size })
    check(`${k.name}: the newest message the reader had is still where it was, newer ones after it`,
      got.indexOf(heldLast!) === want.indexOf(heldLast!))
    // The listener must have heard every message the answer added, or the
    // next check passes on silence.
    check(`${k.name}: every message the answer added was heard`, heard >= new Set(got).size - heldCount, { heard, added: new Set(got).size - heldCount })
    const oldAsNew = appended.filter((id) => num(id) <= num(heldLast))
    check(`${k.name}: no older message arrives at the bottom as if it were new`, oldAsNew.length === 0, oldAsNew.map(num).join(','))
    check(`${k.name}: the way back starts before the oldest message held`,
      (room.getLiveTimeline().getPaginationToken(EventTimeline.BACKWARDS) ?? '') !== '' && num(got[0]) === Math.min(k.held[0], k.answer[0]),
      room.getLiveTimeline().getPaginationToken(EventTimeline.BACKWARDS))

    if (k.pageBack) {
      // One page back, as the chat's Load older does (paginateEventTimeline on
      // the live timeline). The server answers from whatever token the
      // timeline holds, with the events before it, newest first.
      const pb = k.pageBack
      const asked: string[] = []
      const real = (client as unknown as { createMessagesRequest: unknown }).createMessagesRequest
      ;(client as unknown as { createMessagesRequest: unknown }).createMessagesRequest = (_room: string, from: string, limit: number) => {
        asked.push(from)
        const before = Number(from.replace('before', ''))
        const top = before - 1
        const bottom = Math.max(pb.first, top - limit + 1)
        const chunk = span(bottom, top).reverse()
        return Promise.resolve({ chunk, start: from, end: bottom > pb.first ? `before${bottom}` : undefined })
      }
      const more = await client.paginateEventTimeline(room.getLiveTimeline(), { backwards: true, limit: pb.limit })
      ;(client as unknown as { createMessagesRequest: unknown }).createMessagesRequest = real
      const after = ids(room)
      const wantAfter = span(pb.want[0], pb.want[1]).map((e) => e.event_id)
      const overlap = asked.length === 1 ? Math.max(0, (Number(asked[0].replace('before', '')) - 1) - k.held[0] + 1) : -1
      check(`${k.name}, one page back of ${pb.limit}: no duplicates, in order, nothing lost`,
        JSON.stringify(after) === JSON.stringify(wantAfter), { got: `${after[0]}..${after.at(-1)} (${after.length})`, dupes: after.length - new Set(after).size })
      check(`${k.name}, one page back of ${pb.limit}: the page was asked from ${asked[0]}; ${overlap} of what it returned was already held`,
        asked.length === 1 && overlap >= 0, asked)
      check(`${k.name}, one page back of ${pb.limit}: the way back moves on past what was fetched (no stall)`,
        more === false || num(after[0]) < k.held[0], { more, token: room.getLiveTimeline().getPaginationToken(EventTimeline.BACKWARDS) })
    }
    client.store.removeRoom('!r')
  }
  client.stopClient()
}

pure()
await loop()
wiring()
await firstAnswer()
levels.setLevel(loggerWas)

console.log(failures === 0 ? '\nopenRoomSync: all ok' : `\nopenRoomSync: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
