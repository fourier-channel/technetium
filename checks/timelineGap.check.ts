// Checks for the gap a burst leaves in a room's timeline (Finding C).
//
// Sliding sync asks for ONE timeline event per room (slidingSync.ts,
// TIMELINE_LIMIT). When two or more events land between two polls -- a burst
// of messages, a dozen reactions to one picture, a bot's reply on top of the
// message it answers -- the response carries only the newest, marked
// `limited`, with a `prev_batch` token for the rest. matrix-js-sdk 41.6.0
// appends that one event to the end of the live timeline and sets the
// backward token on it (sliding-sync-sdk.js processRoomData); the code that
// would reset the timeline on a gap is a commented-out TODO. The live timeline
// then reads old events, a hole, the new event, and nothing ever fills the
// hole: scrollback walks backwards from the FRONT of the timeline, which is
// the far side of the old events.
//
// The fix, proven here in its pure parts:
//  - watchTimelineGaps runs BEFORE the SDK's own listener for each room's
//    data and, when the response does not join anything already loaded,
//    resets the room's MAIN timeline from prev_batch with no forward token
//    (resetMainTimeline). Threads are left alone, and messages still being
//    sent are carried over, so the reader's own things survive.
//  - useTimeline keeps the view on screen, refills the timeline live when the
//    run starts back to the oldest event the reader had, waits, within a
//    time limit, for what that fetched to decrypt, and rebuilds from THAT
//    timeline even when a later burst has replaced it (refillPinned,
//    settledView). Bursts that arrive while a refill runs share one
//    follow-up run, and every run that lands rebuilds the view
//    (createRefillRunner). A page of a replaced timeline leaves the room's
//    event map as the reset left it (pagerFor), proven on the SDK's own
//    timeline set. A refill that fails keeps the old view and says so. A
//    deletion that arrives meanwhile is applied to the old view and to a
//    rebuild from a replaced timeline (markDeleted, settledView).
//
// What is NOT proven here: the behaviour against a live homeserver. The
// emitter below is Node's own EventEmitter standing in for SlidingSync, and
// the room is a fake with the members the watcher uses.
//
// This check loads the SDK's EventTimelineSet and MatrixEvent at run time
// (sdkTimelines below). The modules under check still import SDK types only
// (O-tp9); the SDK is already a dependency, so nothing new is installed.
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import {
  REFILL_CAP,
  REFILL_DECRYPT_MS,
  REFILL_MAX_PAGES,
  asGapRoom,
  createRefillRunner,
  isTimelineGap,
  isUnsentEcho,
  markDeleted,
  oldestSent,
  pagerFor,
  refillPinned,
  refillTimeline,
  resetMainTimeline,
  settledView,
  watchTimelineGaps,
  type GapEvent,
  type GapRoom,
  type GapRoomData,
  type GapSet,
  type GapTimeline,
  type RefillEvent,
} from '../src/client/timelineGap.ts'
import { EventTimelineSet } from 'matrix-js-sdk/lib/models/event-timeline-set.js'
import { MatrixEvent } from 'matrix-js-sdk/lib/models/event.js'
import { logger as sdkLogger } from 'matrix-js-sdk/lib/logger.js'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
function quietly<T>(fn: () => T): { value: T; reported: number } {
  const origError = console.error
  const origWarn = console.warn
  let reported = 0
  console.error = () => { reported++ }
  console.warn = () => { reported++ }
  try { return { value: fn(), reported } } finally {
    console.error = origError
    console.warn = origWarn
  }
}

// ------------------------------------------------------------------ verdict
console.log('== when a response leaves a gap')
const known = new Set(['$a', '$b', '$c'])
const isKnown = (id: string) => known.has(id)
const base = { limited: true, prevBatch: true, received: ['$x'], liveCount: 3, isKnown }
check('a limited response that joins nothing loaded is a gap', isTimelineGap(base))
check('several new events that join nothing are a gap',
  isTimelineGap({ ...base, received: ['$x', '$y', '$z'] }))
check('a response that is not limited is contiguous', !isTimelineGap({ ...base, limited: false }))
check('a limited response that reaches a loaded event joins it',
  !isTimelineGap({ ...base, received: ['$c', '$x'] }))
check('any loaded event in the window is enough, wherever it sits',
  !isTimelineGap({ ...base, received: ['$x', '$b', '$y'] }))
check('an empty live timeline has nothing to be disconnected from',
  !isTimelineGap({ ...base, liveCount: 0 }))
check('a response with no timeline events leaves nothing to place',
  !isTimelineGap({ ...base, received: [] }))
check('without prev_batch a reset would strand the room with no way back, so no reset',
  !isTimelineGap({ ...base, prevBatch: false }))

// -------------------------------------------------------------- fake room
class Ev implements GapEvent {
  id: string
  status: string | null
  constructor(id: string, status: string | null = null) { this.id = id; this.status = status }
  getId() { return this.id }
}
class Tl implements GapTimeline {
  events: Ev[]
  constructor(events: Ev[]) { this.events = events }
  getEvents() { return this.events }
}
class FakeSet implements GapSet {
  live: Tl
  name: string
  log: string[]
  throwOnReset = false
  constructor(name: string, log: string[], events: Ev[]) { this.name = name; this.log = log; this.live = new Tl(events) }
  getLiveTimeline() { return this.live }
  resetLiveTimeline(back?: string, fwd?: string) {
    if (this.throwOnReset) throw new Error('reset blew up')
    this.log.push(`reset ${this.name} back=${back} fwd=${fwd}`)
    this.live = new Tl([])
  }
  addEventToTimeline(ev: GapEvent, tl: GapTimeline, opts: { toStartOfTimeline: boolean; addToState: boolean }) {
    this.log.push(`add ${this.name} ${ev.getId()} start=${opts.toStartOfTimeline} state=${opts.addToState} live=${tl === this.live}`)
    ;(tl as Tl).events.push(ev as Ev)
  }
}
class FakeRoom implements GapRoom {
  log: string[] = []
  main: FakeSet
  sets: FakeSet[]
  inThreads: Set<string>
  constructor(events: Ev[], threadIds: string[] = [], extraSet = false) {
    this.main = new FakeSet('main', this.log, events)
    this.sets = extraSet ? [this.main, new FakeSet('filtered', this.log, [])] : [this.main]
    this.inThreads = new Set(threadIds)
  }
  getLiveTimeline() { return this.main.live }
  findEventById(id: string) {
    return this.main.live.events.find((e) => e.id === id) ?? (this.inThreads.has(id) ? { id } : undefined)
  }
  getTimelineSets() { return this.sets }
  getUnfilteredTimelineSet() { return this.main }
  fixUpLegacyTimelineFields() { this.log.push('fixUp') }
  // What the SDK's Room.resetLiveTimeline would do besides: reset every
  // THREAD as well, one /messages request each, emptying an open thread.
  resetLiveTimeline() { this.log.push('room.resetLiveTimeline (threads too)') }
}
const evs = (...ids: string[]) => ids.map((id) => new Ev(id))

// ----------------------------------------------------------- main-timeline reset
console.log('== the reset touches the main timeline only, and keeps what is still sending')
{
  const room = new FakeRoom([
    ...evs('$a', '$b'),
    new Ev('~local1', 'sending'),
    new Ev('~local2', 'not_sent'),
    new Ev('~gone', 'cancelled'),
    new Ev('~sent', 'sent'),
    new Ev('~enc', 'encrypting'),
  ], [], true)
  resetMainTimeline(room, 't_prev')
  const resets = room.log.filter((l) => l.startsWith('reset'))
  check('every timeline set of the room is reset from prev_batch, with no forward token',
    resets.length === 2 && resets.every((l) => /back=t_prev fwd=undefined/.test(l)), resets)
  check('the room-wide reset is NOT used, so no thread is reset or refetched',
    !room.log.some((l) => l.startsWith('room.resetLiveTimeline')), room.log)
  check('the room state is pointed at the new timeline after the reset',
    room.log.indexOf('fixUp') > room.log.lastIndexOf(resets[resets.length - 1]), room.log)
  const kept = room.main.live.events.map((e) => e.id)
  check('messages still sending, queued, failed, encrypting or awaiting their echo are carried over, in order',
    JSON.stringify(kept) === JSON.stringify(['~local1', '~local2', '~sent', '~enc']), kept)
  check('a cancelled message is not brought back', !kept.includes('~gone'))
  check('the old server events are dropped from the fresh timeline', !kept.includes('$a') && !kept.includes('$b'))
  const adds = room.log.filter((l) => l.startsWith('add'))
  check('carried messages go to the end of the NEW live timeline, without touching state',
    adds.length === 4 && adds.every((l) => /start=false state=false live=true/.test(l)), adds)
  check('and only after the room state was fixed up',
    room.log.indexOf('fixUp') < room.log.indexOf(adds[0]), room.log)
}
check('an unsent echo is anything with a status except cancelled',
  isUnsentEcho({ status: 'queued' }) && !isUnsentEcho({ status: null }) && !isUnsentEcho({ status: 'cancelled' }))

// ------------------------------------------------------------------ watcher
console.log('== the watcher runs before the SDK and resets from prev_batch')
const EVENT = 'SlidingSync.RoomData'
function harness(rooms: Record<string, FakeRoom>) {
  const ss = new EventEmitter()
  // The SDK registers first (SlidingSyncSdk's constructor runs inside
  // startClient, after buildSlidingSync returned). Record what it sees.
  const sdkSaw: { roomId: string; liveAtCall: number }[] = []
  ss.on(EVENT, (roomId: string) => {
    sdkSaw.push({ roomId, liveAtCall: rooms[roomId]?.main.live.events.length ?? -1 })
  })
  const stop = watchTimelineGaps(
    (fn) => { ss.prependListener(EVENT, fn) },
    (id) => rooms[id] ?? null,
    (fn) => { ss.off(EVENT, fn) },
  )
  // What SlidingSync.emitPromised does: every listener, in order, called
  // synchronously, the results awaited together.
  const emit = (roomId: string, data: GapRoomData) => {
    for (const l of ss.listeners(EVENT)) (l as (r: string, d: GapRoomData) => unknown)(roomId, data)
  }
  return { ss, sdkSaw, emit, stop }
}
const burst = (ids: string[], extra: Partial<GapRoomData> = {}): GapRoomData => ({
  limited: true, prev_batch: 't_prev', timeline: ids.map((event_id) => ({ event_id })), ...extra,
})
const resetsOf = (room: FakeRoom) => room.log.filter((l) => l.startsWith('reset'))

{
  const room = new FakeRoom(evs('$a', '$b', '$c'))
  const h = harness({ '!r': room })
  h.emit('!r', burst(['$x']))
  check('a gap resets the main timeline once', resetsOf(room).length === 1, room.log)
  check('from prev_batch, with NO forward token, so the disconnected events are forgotten',
    /back=t_prev fwd=undefined/.test(resetsOf(room)[0] ?? ''), room.log)
  check('the reset happened before the SDK placed the new event',
    h.sdkSaw.length === 1 && h.sdkSaw[0].liveAtCall === 0, h.sdkSaw)
}
{
  const room = new FakeRoom([...evs('$a'), new Ev('~mine', 'sending')])
  const h = harness({ '!r': room })
  h.emit('!r', burst(['$x']))
  check('a message still sending is in the fresh timeline before the SDK appends the burst, so its echo still matches',
    h.sdkSaw[0]?.liveAtCall === 1 && room.main.live.events[0]?.id === '~mine', { sdkSaw: h.sdkSaw, live: room.main.live.events })
}
{
  const room = new FakeRoom(evs('$a', '$b', '$c'))
  const h = harness({ '!r': room })
  h.emit('!r', burst(['$c', '$x']))
  check('a response joining a loaded event is left to the SDK', resetsOf(room).length === 0)
  check('and the SDK still saw it', h.sdkSaw.length === 1 && h.sdkSaw[0].liveAtCall === 3, h.sdkSaw)
}
{
  const room = new FakeRoom(evs('$a'), ['$t1'])
  const h = harness({ '!r': room })
  h.emit('!r', burst(['$t1', '$x']))
  check('an event known in a thread counts as joining (findEventById, not the main list only)',
    resetsOf(room).length === 0)
}
{
  const room = new FakeRoom(evs('$a'))
  const h = harness({ '!r': room })
  h.emit('!r', burst(['$x'], { limited: false }))
  check('an ordinary response is left alone', resetsOf(room).length === 0)
  h.emit('!r', burst(['$y'], { prev_batch: undefined }))
  check('a limited response with no prev_batch is left alone', resetsOf(room).length === 0)
}
{
  const h = harness({})
  let threw = false
  try { h.emit('!nobody', burst(['$x'])) } catch { threw = true }
  check('a room the client does not hold yet is left to the SDK, without throwing',
    !threw && h.sdkSaw.length === 1, h.sdkSaw)
}
{
  const room = new FakeRoom(evs('$a'))
  room.main.throwOnReset = true
  const h = harness({ '!r': room })
  let threw = false
  const { reported } = quietly(() => {
    try { h.emit('!r', burst(['$x'])) } catch { threw = true }
  })
  // emitPromised calls listeners inside one .map(): a synchronous throw from
  // ours would abort the call to the SDK's, and the room's data would be lost.
  check('a reset that throws never stops the SDK from placing the data',
    !threw && h.sdkSaw.length === 1, { threw, sdkSaw: h.sdkSaw })
  check('and the failure is reported, not swallowed (G-tc05)', reported > 0, reported)
}
{
  const room = new FakeRoom(evs('$a'))
  const h = harness({ '!r': room })
  h.stop()
  h.emit('!r', burst(['$x']))
  check('stop() removes the watcher', resetsOf(room).length === 0 && h.ss.listenerCount(EVENT) === 1)
}
{
  // A Room whose SDK no longer has the state fix-up: no reset may start,
  // because resetting the sets without it would leave the room's state
  // pointing at the discarded timeline.
  const bare = { getLiveTimeline() {}, findEventById() {}, getTimelineSets() { return [] }, getUnfilteredTimelineSet() {} }
  const { value, reported } = quietly(() => asGapRoom(bare as never))
  check('without the SDK state fix-up the room is not reset at all, and that is reported',
    value === null && reported > 0, { value, reported })
  const withFix = { ...bare, fixUpLegacyTimelineFields() {} }
  check('with it, the room is adapted', quietly(() => asGapRoom(withFix as never)).value !== null)
}

// ------------------------------------------------------------------- refill
console.log('== the refill reaches back to the oldest event the reader had')
check('the oldest event on screen is the oldest one the server has',
  oldestSent([new Ev('~l', 'sending'), new Ev('$a'), new Ev('$b')]) === '$a')
check('a view of nothing but unsent messages has no anchor', oldestSent([new Ev('~l', 'sending')]) === null)
check('the page budget covers the cap and no more', REFILL_MAX_PAGES === Math.ceil(REFILL_CAP / 100), REFILL_MAX_PAGES)

// A room whose history is $e100000 (oldest) .. $e1 (newest); the fresh
// timeline holds the newest, and each page prepends the next `limit` older.
function history(startHeld = 1, total = 100_000, perPageCap = Infinity) {
  let held = startHeld
  const asked: number[] = []
  return {
    held: () => held,
    asked,
    // Event $eN is held once N <= held (newest first).
    has: (id: string) => Number(id.slice(2)) <= held,
    paginate: async (limit: number) => {
      asked.push(limit)
      held = Math.min(total, held + Math.min(limit, perPageCap))
      return held < total
    },
  }
}
const refillArgs = { floor: 60, cap: REFILL_CAP, pageSize: 100, maxPages: REFILL_MAX_PAGES, decrypting: () => [], decryptMs: 1000 }

async function refills() {
  {
    const h = history()
    const r = await refillTimeline({ ...h, anchor: '$e240', ...refillArgs })
    check('the refill stops once the oldest event the reader had is back', h.held() >= 240 && h.held() < 340, { held: h.held(), asked: h.asked })
    check('and says it joined', r.joined === true && r.reachedStart === false, r)
    check('in pages no larger than the page size', h.asked.every((n) => n > 0 && n <= 100), h.asked)
  }
  {
    const h = history()
    const r = await refillTimeline({ ...h, anchor: '$e20', ...refillArgs })
    check('a shallow view is back in one page', r.pages === 1 && r.joined && h.held() >= 60, { held: h.held(), r })
  }
  {
    const h = history()
    await refillTimeline({ ...h, anchor: null, ...refillArgs })
    check('with no anchor the refill goes to the floor, asking only for what is missing',
      h.held() === 60 && h.asked.length === 1 && h.asked[0] === 59, { held: h.held(), asked: h.asked })
  }
  {
    const h = history(80)
    const r = await refillTimeline({ ...h, anchor: '$e70', ...refillArgs })
    check('a timeline that already holds the anchor and the floor asks for nothing', r.pages === 0 && h.asked.length === 0, r)
  }
  {
    const h = history(40)
    await refillTimeline({ ...h, anchor: '$e30', ...refillArgs })
    check('an anchor already held but short of the floor asks for the rest of the floor',
      h.held() === 60 && h.asked[0] === 20, { held: h.held(), asked: h.asked })
  }
  {
    const h = history()
    const r = await refillTimeline({ ...h, anchor: '$e100000', ...refillArgs })
    check('a reader deeper than the cap gets the cap back, never the whole room',
      h.held() === REFILL_CAP && r.joined === false, { held: h.held(), r })
    check('which costs at most the page budget', r.pages <= REFILL_MAX_PAGES, r)
  }
  {
    const h = history(1, 21)
    const r = await refillTimeline({ ...h, anchor: '$e240', ...refillArgs })
    check('the refill stops at the start of the room and says so', r.reachedStart === true && h.held() === 21, { r, held: h.held() })
  }
  {
    const h = history(1, 100_000, 0)
    const r = await refillTimeline({ ...h, anchor: '$e240', ...refillArgs })
    check('a refill that never grows the timeline is bounded by the page budget',
      r.pages === REFILL_MAX_PAGES && h.asked.length === REFILL_MAX_PAGES, r)
  }
  await pinned()
  console.log('== the refilled events are decrypted before the view is rebuilt')
  // Measured in Firefox against a throwaway homeserver, 2027-01-02: a burst in
  // an encrypted room refilled the fresh timeline with the SAME messages the
  // reader had, as new ciphertext. The view was rebuilt at once, so every row
  // on screen turned into a padlock for 200 to 520 ms and then back.
  {
    const h = history()
    const dec = deferred<void>()
    let asked = 0
    let done = false
    const run = refillTimeline({ ...h, anchor: '$e240', ...refillArgs, decrypting: () => { asked++; return [dec.promise] } })
      .then((r) => { done = true; return r })
    await tick(); await tick()
    check('a refill whose events are still decrypting has not settled', done === false && asked === 1, { done, asked })
    dec.resolve()
    const r = await run
    check('it settles once they have, and says so', done && r.decrypted === true, r)
    check('asking what is decrypting only after the pages are in', asked === 1 && h.held() >= 240, { asked, held: h.held() })
  }
  {
    const h = history()
    const never = new Promise<void>(() => {})
    const t0 = Date.now()
    const r = await refillTimeline({ ...h, anchor: '$e240', ...refillArgs, decrypting: () => [never], decryptMs: 30 })
    check('a decryption that never ends holds the view no longer than the time limit',
      r.decrypted === false && r.joined === true && Date.now() - t0 < 1000, { r, ms: Date.now() - t0 })
  }
  {
    const h = history()
    const r = await refillTimeline({ ...h, anchor: '$e240', ...refillArgs, decrypting: () => [Promise.reject(new Error('no key'))] })
    check('a decryption that fails still settles the refill (the row is a padlock, as any undecryptable one)', r.decrypted === true, r)
  }
  check('the time limit is a few seconds, not forever and not a blink', REFILL_DECRYPT_MS >= 1000 && REFILL_DECRYPT_MS <= 10_000, REFILL_DECRYPT_MS)
  // In a flood every refill's wait is time the reader sees no new message:
  // it leaves room under the 3 s the view may go without one.
  check('the decrypt wait leaves room under 3 s for the pages', REFILL_DECRYPT_MS <= 2000, REFILL_DECRYPT_MS)
}

// ------------------------------------------------------------ pinned refill
// A room whose history is $e1 (newest) and older. A timeline holds its
// `depth` newest history events, then any newer events only it has (what
// arrived after the gap that made it). Each page adds the next `limit`.
class PEv implements RefillEvent {
  status: string | null = null
  readonly id: string
  readonly encrypted: boolean
  constructor(id: string, encrypted: boolean) { this.id = id; this.encrypted = encrypted }
  getId() { return this.id }
  isBeingDecrypted() { return false }
  shouldAttemptDecryption() { return this.encrypted }
}
class PTl {
  private cache = new Map<number, PEv>()
  private readonly newer: PEv[]
  depth: number
  readonly encrypted: boolean
  constructor(depth: number, newer: string[] = [], encrypted = false) {
    this.depth = depth
    this.encrypted = encrypted
    this.newer = newer.map((id) => new PEv(id, false))
  }
  private ev(n: number) {
    let e = this.cache.get(n)
    if (!e) { e = new PEv('$e' + n, this.encrypted); this.cache.set(n, e) }
    return e
  }
  getEvents(): PEv[] {
    const out: PEv[] = []
    for (let n = this.depth; n >= 1; n--) out.push(this.ev(n))
    return [...out, ...this.newer]
  }
}
const rows = (events: PEv[]) => events.map((e) => ({ id: e.getId(), kind: 'message' }))
const pinnedArgs = { floor: 60, cap: REFILL_CAP, pageSize: 100, maxPages: REFILL_MAX_PAGES }
const noCells = () => undefined

async function pinned() {
  console.log('== a refill keeps the timeline it started on, whatever replaces it')
  {
    // A burst replaces the live timeline while the run waits for what it
    // fetched to decrypt: in a flood, nearly every run.
    const X = new PTl(1, [], true)
    let live = X
    const waits: ReturnType<typeof deferred<void>>[] = []
    const decrypted: PEv[] = []
    const run = refillPinned({
      ...pinnedArgs,
      live: () => live,
      page: async (tl, limit) => { tl.depth += limit; return true },
      decrypt: (ev) => { decrypted.push(ev); const d = deferred<void>(); waits.push(d); return d.promise },
      anchor: '$e240',
      decryptMs: 60_000,
    })
    await tick()
    live = new PTl(0, ['$n1'])
    for (const w of waits) w.resolve()
    const r = await run
    const view = settledView({ timeline: r.timeline, live, gone: new Set(), build: rows, cellId: noCells })
    check('a gap during the decryption wait keeps the reader\'s oldest event on screen',
      view.items.some((i) => i.id === '$e240'), { rows: view.items.length, first: view.items[0] })
    check('and the anchor the next run refills to is that timeline\'s oldest, not the fresh one\'s',
      view.anchor === '$e301', view.anchor)
    check('what was waited on to decrypt is what that timeline fetched',
      decrypted.length === 301 && decrypted.every((e) => X.getEvents().includes(e)), decrypted.length)
  }
  {
    // A burst replaces the live timeline between two pages, for a reader
    // scrolled well up.
    const X = new PTl(1, [], true)
    let live = X
    let calls = 0
    const decrypted: PEv[] = []
    const r = await refillPinned({
      ...pinnedArgs,
      live: () => live,
      page: async (tl, limit) => {
        tl.depth += limit
        if (++calls === 2) live = new PTl(0, ['$n1'])
        return true
      },
      decrypt: (ev) => { decrypted.push(ev); return Promise.resolve() },
      anchor: '$e350',
      decryptMs: 60_000,
    })
    const view = settledView({ timeline: r.timeline, live, gone: new Set(), build: rows, cellId: noCells })
    check('a gap during paging keeps the reader\'s oldest event on screen',
      r.joined && !r.reachedStart && view.items.some((i) => i.id === '$e350'),
      { joined: r.joined, reachedStart: r.reachedStart, rows: view.items.length })
    check('and the anchor', view.anchor === '$e401', view.anchor)
    check('and waits on what it fetched, not on the fresh timeline',
      decrypted.length === 401 && decrypted.every((e) => X.getEvents().includes(e)), decrypted.length)
  }
  {
    // The page of a replaced timeline answered "no more": that is the start
    // of the room for the timeline the view is built from.
    const X = new PTl(1)
    let live = X
    const r = await refillPinned({
      ...pinnedArgs,
      live: () => live,
      page: async (tl) => { tl.depth = 21; live = new PTl(0, ['$n1']); return false },
      decrypt: () => Promise.resolve(),
      anchor: '$e240',
      decryptMs: 1000,
    })
    check('the start of the room, reached on the timeline the view is built from, is the start',
      r.reachedStart && r.timeline === X, { reachedStart: r.reachedStart, kept: r.timeline === X })
  }
}

// ------------------------------------------------------------------- runner
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

async function runners() {
  console.log('== bursts share one refill; a failure keeps the old view')
  {
    const runs: ReturnType<typeof deferred<string>>[] = []
    const settled: unknown[] = []
    const order: string[] = []
    const runner = createRefillRunner({
      run: () => { order.push('run'); const d = deferred<string>(); runs.push(d); return d.promise },
      onSettled: (o) => { order.push('rebuild'); settled.push(o) },
    })
    runner.gap()
    await tick()
    check('a gap starts one refill', runs.length === 1 && runner.busy())
    runner.gap()
    runner.gap()
    await tick()
    check('bursts during a refill start nothing new meanwhile', runs.length === 1)
    runs[0].resolve('first')
    await tick()
    // A steady flood queues a run behind every run. Rebuilding only when
    // nothing is queued held the view for as long as the flood lasted:
    // 28 s on the throwaway stack, 2027-01-02.
    check('a run that lands rebuilds the view even with another queued',
      settled.length === 1 && JSON.stringify(settled[0]) === JSON.stringify({ ok: true, result: 'first' }), settled)
    check('and the bursts behind it share ONE follow-up run, still holding the view',
      runs.length === 2 && runner.busy(), { runs: runs.length })
    check('which starts after the rebuild, so it refills to the anchor the rebuild left',
      order.join(' ') === 'run rebuild run', order)
    runs[1].resolve('second')
    await tick()
    check('the follow-up rebuilds the view again when it lands',
      settled.length === 2 && JSON.stringify(settled[1]) === JSON.stringify({ ok: true, result: 'second' }), settled)
    check('then the runner is idle', !runner.busy() && !runner.failed())
  }
  {
    // The flood itself: a gap lands on every tick, each run takes three.
    const runs: ReturnType<typeof deferred<string>>[] = []
    let rebuilds = 0
    const runner = createRefillRunner({
      run: () => { const d = deferred<string>(); runs.push(d); return d.promise },
      onSettled: () => { rebuilds++ },
    })
    for (let t = 0; t < 60; t++) {
      runner.gap()
      if (t % 3 === 2) runs[runs.length - 1].resolve('landed')
      await tick()
    }
    check('a gap every tick gives a rebuild after every run that ended well, not once at the end',
      rebuilds >= 19 && rebuilds === runs.length - 1, { rebuilds, runs: runs.length })
  }
  {
    // A run that fails with another queued: the follow-up is the retry.
    const runs: ReturnType<typeof deferred<string>>[] = []
    const settled: { ok: boolean }[] = []
    const runner = createRefillRunner({
      run: () => { const d = deferred<string>(); runs.push(d); return d.promise },
      onSettled: (o) => { settled.push(o) },
    })
    runner.gap()
    await tick()
    runner.gap()
    runs[0].reject(new Error('network'))
    await tick()
    check('a run that fails with another queued is not shown as failed; the follow-up runs',
      settled.length === 0 && runs.length === 2 && runner.busy() && !runner.failed(), { settled, runs: runs.length })
    runs[1].resolve('ok')
    await tick()
    check('and its landing rebuilds the view', settled.length === 1 && settled[0].ok && !runner.busy(), settled)
  }

  {
    const runs: ReturnType<typeof deferred<string>>[] = []
    const settled: { ok: boolean }[] = []
    const runner = createRefillRunner({
      run: () => { const d = deferred<string>(); runs.push(d); return d.promise },
      onSettled: (o) => { settled.push(o) },
    })
    runner.gap()
    await tick()
    runs[0].reject(new Error('offline'))
    await tick()
    check('a failed refill is reported as failed', settled.length === 1 && settled[0].ok === false, settled)
    check('and the runner holds the view (busy) until it is retried', runner.busy() && runner.failed())
    runner.retry()
    await tick()
    check('Try again runs it again', runs.length === 2)
    runner.retry()
    await tick()
    check('a second Try again while it runs starts nothing', runs.length === 2)
    runs[1].resolve('ok')
    await tick()
    check('a retry that lands clears the failure', settled.length === 2 && settled[1].ok === true && !runner.busy())
    runner.retry()
    await tick()
    check('Try again when nothing failed does nothing', runs.length === 2)
    runner.gap()
    await tick()
    runs[2].reject(new Error('offline again'))
    await tick()
    runner.gap()
    await tick()
    check('a new burst while failed starts a refill of its own', runs.length === 4, runs.length)
  }
  {
    let runs = 0
    const settled: { ok: boolean }[] = []
    const runner = createRefillRunner({
      run: () => { runs++; throw new Error('sync throw') },
      onSettled: (o) => { settled.push(o) },
    })
    runner.gap()
    await tick()
    check('a run that throws at once is a failure, not an escape', runs === 1 && settled[0]?.ok === false, settled)
  }
  {
    const d = deferred<string>()
    let settled = 0
    const runner = createRefillRunner({ run: () => d.promise, onSettled: () => { settled++ } })
    runner.gap()
    await tick()
    runner.dispose()
    d.resolve('late')
    await tick()
    runner.gap()
    await tick()
    check('after dispose nothing settles and nothing starts', settled === 0 && !runner.busy())
  }
}

// ------------------------------------------------------------------ deletions
function deletions() {
  console.log('== a deletion that arrives during the refill is applied to the old view')
  type Cell = { id: string }
  type Item = { id: string; kind: string; cells?: (Cell | null)[] }
  const cellId = (c: Cell) => c.id
  const a: Item = { id: '$a', kind: 'message' }
  const b: Item = { id: '$b', kind: 'message' }
  // A gallery's row is keyed by its first event, which is also a cell.
  const g: Item = { id: '$g1', kind: 'gallery', cells: [{ id: '$g1' }, { id: '$g2' }] }
  const items = [a, b, g]
  const out = markDeleted(items, new Set(['$b', '$g2']), cellId)
  check('a deleted message shows as deleted', out[1].kind === 'redacted', out[1])
  check('the others are the same objects, untouched', out[0] === a && items[1].kind === 'message')
  check('a deleted picture leaves its gallery', out[2].kind === 'gallery' && out[2].cells?.[1] === null && out[2].cells?.[0]?.id === '$g1', out[2])
  const first = markDeleted(items, new Set(['$g1']), cellId)
  check('deleting the picture a gallery is keyed by keeps the rest of the gallery',
    first[2].kind === 'gallery' && first[2].cells?.[0] === null && first[2].cells?.[1]?.id === '$g2', first[2])
  const all = markDeleted(items, new Set(['$g1', '$g2']), cellId)
  check('a gallery whose every picture is deleted shows as deleted', all[2].kind === 'redacted', all[2])
  check('nothing deleted is the same list, so nothing re-renders', markDeleted(items, new Set(['$zz']), cellId) === items)

  console.log('== a deletion during a flood survives a rebuild from the timeline the refill kept')
  // The deletion reached the live timeline, not the one the refill kept: the
  // SDK no longer searches a dropped timeline, so its copy is not redacted.
  const kept = new PTl(5)
  const live = new PTl(5, ['$n1'])
  const gone = new Set(['$e3'])
  const fromKept = settledView({ timeline: kept, live, gone, build: rows, cellId: noCells })
  check('a deletion during the flood stays deleted after the rebuild from the older timeline',
    fromKept.items.find((i) => i.id === '$e3')?.kind === 'redacted', fromKept.items)
  check('and is remembered for the next rebuild, since that timeline never saw it', gone.has('$e3'), [...gone])
  const fromLive = settledView({ timeline: live, live, gone, build: rows, cellId: noCells })
  check('a rebuild from the live timeline, which the deletion reached, lets it go',
    gone.size === 0 && fromLive.items.length === 6, { gone: [...gone], rows: fromLive.items.length })
}

// ------------------------------------------------------- the SDK's own set
// What a page after a reset does to the room's event map, on matrix-js-sdk's
// own EventTimelineSet. addEventsToTimeline is what paginateEventTimeline
// lands a page with.
async function sdkTimelines() {
  console.log('== paging a replaced timeline leaves the map as the reset left it (matrix-js-sdk)')
  const levels = sdkLogger as unknown as { getLevel(): number; setLevel(level: number | string): void }
  const was = levels.getLevel()
  levels.setLevel('silent')
  try {
    const ev = (n: number) => new MatrixEvent({
      event_id: `$e${n}`, type: 'm.room.message', room_id: '!r', sender: '@a', origin_server_ts: n, content: { body: 'x' },
    })
    const range = (from: number, to: number) => {
      const out: MatrixEvent[] = []
      for (let n = from; n >= to; n--) out.push(ev(n))
      return out
    }
    const set = new EventTimelineSet(undefined, { timelineSupport: true })
    const X = set.getLiveTimeline()
    // What the reader sees: $e50 (oldest) to $e59.
    for (let n = 50; n < 60; n++) set.addLiveEvent(ev(n), { addToState: false })
    // A gap: the reset with no forward token drops X.
    set.resetLiveTimeline('tokY', undefined)
    const Y = set.getLiveTimeline()
    set.addLiveEvent(ev(100), { addToState: false })
    const pager = pagerFor(set, async (tl) => {
      if (tl === X) set.addEventsToTimeline(range(49, 40), true, false, tl, 'tokX2')
      else set.addEventsToTimeline(range(99, 40), true, false, tl, 'tokY2')
      return true
    })
    // A run's page of X was in flight across the reset, and lands now.
    await pager(X, 10)
    check('the page of the replaced timeline lands in it', X.getEvents().length === 20, X.getEvents().length)
    // Only the replaced timeline's events are forgotten: an event of a
    // timeline the set still holds stays findable by id (deletions, edits),
    // or a later page would add it a second time.
    check('after that page, an event of the live timeline is still mapped to it',
      set.getTimelineForEvent('$e100') === Y, set.getTimelineForEvent('$e100') === null ? 'unmapped' : 'other')
    check('and an event of the replaced timeline is not mapped at all',
      set.getTimelineForEvent('$e55') === null && set.getTimelineForEvent('$e45') === null)
    // The next run refills the live timeline back to the anchor.
    await pager(Y, 60)
    const ys = Y.getEvents()
    check('the next refill of the live timeline reaches the anchor and keeps all it paged',
      ys.length === 61 && ys[0].getId() === '$e40', { len: ys.length, oldest: ys[0]?.getId() })
    check('its back token is the page\'s, so the start of the room is not claimed',
      Y.getPaginationToken('b' as never) === 'tokY2', Y.getPaginationToken('b' as never))
    check('and it is not spliced onto the replaced timeline', Y.getNeighbouringTimeline('b' as never) === null)
  } finally {
    levels.setLevel(was)
  }
}


// ------------------------------------------------------------------- wiring
function wiring() {
  console.log('== wiring (read from source: proves the shape, not the browser)')
  const ss = readFileSync('src/client/slidingSync.ts', 'utf8')
  const build = ss.slice(ss.indexOf('export function buildSlidingSync'))
  check('buildSlidingSync attaches the watcher', /watchTimelineGaps\(/.test(build))
  check('the watcher is PREPENDED on RoomData, so it runs before the SDK',
    /prependListener\(SlidingSyncEvent\.RoomData/.test(build))
  check('rooms are looked up on the client and adapted', /asGapRoom\(/.test(build) && /client\.getRoom\(/.test(build))

  const gap = readFileSync('src/client/timelineGap.ts', 'utf8')
  const watch = gap.slice(gap.indexOf('export function watchTimelineGaps'))
  check('the watcher resets through resetMainTimeline, never the room-wide reset',
    /resetMainTimeline\(room, /.test(watch) && !/room\.resetLiveTimeline\(/.test(watch))

  const tl = readFileSync('src/client/useTimeline.ts', 'utf8')
  check('the depth-count refill is gone', !/refillDepth|heldRef/.test(tl))
  const onReset = tl.slice(tl.indexOf('const onReset'), tl.indexOf('const onDecrypted'))
  check('a main-timeline reset hands the gap to the runner', /runner\.gap\(\)/.test(onReset))
  const runnerSrc = tl.slice(tl.indexOf('createRefillRunner({'), tl.indexOf('const scheduleRefresh'))
  check('the runner refills the timeline live when it starts, and keeps it',
    /refillPinned\(\{/.test(runnerSrc) && /live: \(\) => room\.getLiveTimeline\(\)/.test(runnerSrc))
  check('back to the anchor the last rebuild recorded', /anchor: anchorRef\.current/.test(runnerSrc))
  check('waiting for what the refill fetched to decrypt, within the time limit',
    /decrypt: \(ev\) => client\.decryptEventIfNeeded\(ev\)/.test(runnerSrc) && /decryptMs: REFILL_DECRYPT_MS/.test(runnerSrc))
  check('within the floor, the cap and the page budget',
    /floor: INITIAL_SCROLLBACK/.test(runnerSrc) && /cap: REFILL_CAP/.test(runnerSrc) && /maxPages: REFILL_MAX_PAGES/.test(runnerSrc))
  check('paging backwards through the main set\'s pager, which forgets dropped timelines',
    /pagerFor\(main, \(tl, limit\) => client\.paginateEventTimeline\(tl, \{ backwards: true/.test(runnerSrc))
  check('a failed refill is reported (G-tc05) and shown', /reportIgnored\('timeline: refill/.test(runnerSrc) && /setRefillFailed\(true\)/.test(runnerSrc))
  check('a refill that lands rebuilds the view from the timeline it kept, with its anchor, and clears the failure',
    /settledView\(\{[\s\S]*timeline: out\.result\.timeline/.test(runnerSrc) && /gone,/.test(runnerSrc) &&
      /anchorRef\.current = view\.anchor/.test(runnerSrc) && /setItems\(view\.items\)[\s\S]*setRefillFailed\(false\)/.test(runnerSrc))
  check('and never from whatever is live when it settles', !/refresh\(\)/.test(runnerSrc))
  check('the start of the room is claimed only by a refill that landed', /result\.reachedStart\) setAtStart\(true\)/.test(runnerSrc))
  const sched = tl.slice(tl.indexOf('const scheduleRefresh'), tl.indexOf('queueMicrotask'))
  check('while a refill runs or has failed, live changes do not collapse the view', /runner\.busy\(\)/.test(sched), sched.slice(0, 200))
  const refresh = tl.slice(tl.indexOf('const refresh = useCallback'), tl.indexOf('useEffect(() => {'))
  check('refresh records the oldest event on screen', /anchorRef\.current = /.test(refresh) && /oldestSent\(/.test(refresh))
  const onTimeline = tl.slice(tl.indexOf('const onTimeline'), tl.indexOf('const onLocalEcho'))
  check('a deletion received during a refill is applied to the old view',
    /isRedaction\(\)/.test(onTimeline) && /markDeleted\(/.test(onTimeline))
  check('live traffic while failed retries the refill', /runner\.failed\(\)[\s\S]*runner\.retry\(\)/.test(onTimeline))
  check('the browser coming back online retries it', /addEventListener\('online'/.test(tl) && /removeEventListener\('online'/.test(tl))
  const initial = tl.slice(tl.indexOf('INITIAL_SCROLLBACK) {'), tl.indexOf('const onTimeline'))
  check('the room-open deepening does not collapse a view a refill is holding', /runner\.busy\(\)/.test(initial))
  const loadOlder = tl.slice(tl.indexOf('const loadOlder'), tl.indexOf('return { items, loadOlder'))
  check('Load older during a refill never rebuilds from the short timeline', /\.busy\(\)/.test(loadOlder.slice(0, 400)))
  check('the hook returns the failure and the retry', /refillFailed, retryRefill \}/.test(tl))

  const ui = readFileSync('src/ui/Timeline.tsx', 'utf8')
  check('the timeline shows a failed refill with Try again',
    /refillFailed &&/.test(ui) && /onClick=\{retryRefill\}/.test(ui))

  console.log('== matrix-js-sdk contract (pinned deliberately)')
  let sdk = '', emitter = '', set = '', room = ''
  try {
    sdk = readFileSync('node_modules/matrix-js-sdk/lib/sliding-sync-sdk.js', 'utf8')
    emitter = readFileSync('node_modules/matrix-js-sdk/lib/models/typed-event-emitter.js', 'utf8')
    set = readFileSync('node_modules/matrix-js-sdk/lib/models/event-timeline-set.js', 'utf8')
    room = readFileSync('node_modules/matrix-js-sdk/lib/models/room.js', 'utf8')
  } catch {
    failures++
    console.log('  FAIL matrix-js-sdk sources could not be read; nothing below was measured')
  }
  check('the SDK still leaves the gap unhandled (if it starts resetting itself, revisit this)',
    /\/\* TODO\s*else if \(roomData\.limited\)/.test(sdk))
  check('the SDK still reads the timeline inside its RoomData listener',
    /onRoomData\(roomId, roomData\)/.test(sdk) && /this\.slidingSync\.on\(SlidingSyncEvent\.RoomData/.test(sdk))
  check('emitPromised still calls every listener synchronously, in order',
    /listeners\.map\(l => l\(\.\.\.args\)\)/.test(emitter))
  check('a reset with no forward token still forgets every old timeline',
    /resetAllTimelines = !this\.timelineSupport \|\| !forwardPaginationToken/.test(set))
  const roomReset = room.slice(room.indexOf('  resetLiveTimeline(backPaginationToken, forwardPaginationToken) {'), room.indexOf('  fixUpLegacyTimelineFields() {'))
  check('the room-wide reset still resets every thread too (why it is not used)',
    /for \(var thread of this\.threads\.values\(\)\)[\s\S]*thread\.resetLiveTimeline/.test(roomReset), roomReset.slice(0, 300))
  check('and still ends in the state fix-up resetMainTimeline calls',
    /this\.fixUpLegacyTimelineFields\(\);/.test(roomReset) && /this\.oldState = this\.getLiveTimeline\(\)\.getState/.test(room))
}

await refills()
await runners()
deletions()
await sdkTimelines()
wiring()
if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nall ok')
