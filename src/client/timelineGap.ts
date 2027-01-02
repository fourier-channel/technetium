// ---------------------------------------------------------------------------
// The gap a burst leaves in a room's timeline, and how it is closed.
//
// Sliding sync asks for one timeline event per room (slidingSync.ts,
// TIMELINE_LIMIT). When two or more events land between polls -- a burst of
// messages, a run of reactions, a bot answering the message it was sent --
// the server sends only the newest, marks the window `limited`, and gives a
// `prev_batch` token for the rest. matrix-js-sdk 41.6.0 appends that one
// event to the live timeline and hangs the token on it; the reset it would
// need is a commented-out TODO in sliding-sync-sdk.js. The live timeline
// then reads: old events, a hole, the new event. Scrollback starts from the
// FRONT of the timeline, the far side of the old events, so nothing ever
// fills the hole.
//
// watchTimelineGaps closes it: when a limited window joins nothing already
// loaded, the room's MAIN timeline is reset from prev_batch before the SDK
// places the new events (resetMainTimeline). The forward token is left out
// on purpose -- EventTimelineSet.resetLiveTimeline then forgets every old
// timeline, so a later scrollback cannot join the old events back in
// somewhere the live view never shows.
//
// What the reset does NOT do, and why:
//  - It never calls Room.resetLiveTimeline. That one also resets every
//    thread, one /messages request per thread, and empties a thread the
//    reader has open. Threads keep their own timelines and are left alone.
//  - It does not lose a message the reader is still sending. Local echoes
//    live IN the main live timeline (chronological pending order); they are
//    carried over to the fresh one, so the server's echo still finds them.
//
// useTimeline keeps the old view on screen while the fresh timeline is
// refilled back to the oldest event the reader had (refillTimeline), waits,
// within REFILL_DECRYPT_MS, for what that fetched to decrypt, then rebuilds
// once: the refetched events are new objects, and rebuilt before they
// decrypt, the rows the reader was reading flash as locked. Bursts that arrive during a refill share it
// (createRefillRunner). A deletion that arrives meanwhile is applied to the
// old view (markDeleted). A refill that fails leaves the old view and says so.
//
// Pure apart from the listener it installs: checks/timelineGap.check.ts
// drives it with Node's EventEmitter and a fake room.
// ---------------------------------------------------------------------------

import type { Room } from 'matrix-js-sdk'
import { reportIgnored } from './report'

export interface GapVerdictInput {
  limited: boolean
  // Whether the response carried a prev_batch token. Without one, a reset
  // would leave the fresh timeline with no way back to anything before it.
  prevBatch: boolean
  // Event ids in the response's timeline, in order.
  received: readonly string[]
  // How many events the live timeline holds now.
  liveCount: number
  // Whether the room already holds an event (live, older or in a thread).
  isKnown: (eventId: string) => boolean
}

// A window that is `limited` and reaches nothing already loaded cannot be
// appended without leaving a hole. One that is not limited is contiguous by
// definition; one that reaches any loaded event is placed by the SDK's own
// dedup (events before the known one become scrollback).
export function isTimelineGap(i: GapVerdictInput): boolean {
  if (!i.limited || !i.prevBatch) return false
  if (i.liveCount === 0 || i.received.length === 0) return false
  return !i.received.some((id) => i.isKnown(id))
}

// ---------------------------------------------------------------------------
// The reset
// ---------------------------------------------------------------------------

// The parts of the SDK's events, timelines and timeline sets the reset uses.
// Structural, so the check can feed fakes.
export interface GapEvent {
  readonly status: string | null
  getId(): string | undefined
}
export interface GapTimeline {
  getEvents(): readonly GapEvent[]
}
export interface GapSet {
  getLiveTimeline(): GapTimeline
  resetLiveTimeline(backPaginationToken?: string, forwardPaginationToken?: string): void
  addEventToTimeline(
    ev: GapEvent,
    timeline: GapTimeline,
    opts: { toStartOfTimeline: boolean; addToState: boolean },
  ): void
}
export interface GapRoom {
  getLiveTimeline(): GapTimeline
  findEventById(eventId: string): unknown
  getTimelineSets(): readonly GapSet[]
  getUnfilteredTimelineSet(): GapSet
  // Points the room's state (members, power levels) at the new live
  // timeline. Room.resetLiveTimeline ends with it; a set reset alone does not.
  fixUpLegacyTimelineFields(): void
}

// A message the reader sent that the server has not echoed back yet:
// encrypting, queued, sending, failed (not_sent) or sent-awaiting-echo.
export function isUnsentEcho(ev: { readonly status: string | null }): boolean {
  return ev.status !== null && ev.status !== 'cancelled'
}

export function resetMainTimeline(room: GapRoom, backPaginationToken: string): void {
  const keep = room.getLiveTimeline().getEvents().filter(isUnsentEcho)
  for (const set of room.getTimelineSets()) set.resetLiveTimeline(backPaginationToken, undefined)
  room.fixUpLegacyTimelineFields()
  const main = room.getUnfilteredTimelineSet()
  for (const ev of keep) {
    main.addEventToTimeline(ev, main.getLiveTimeline(), { toStartOfTimeline: false, addToState: false })
  }
}

// The SDK's Room as a GapRoom. fixUpLegacyTimelineFields is internal to the
// SDK (private in its types), so it is reached through a cast and checked
// for at run time: an SDK without it gets no reset at all, reported, rather
// than a reset that leaves the room's state on a discarded timeline.
export function asGapRoom(room: Room): GapRoom | null {
  const fix = (room as unknown as { fixUpLegacyTimelineFields?: unknown }).fixUpLegacyTimelineFields
  if (typeof fix !== 'function') {
    reportIgnored('timeline: no state fix-up in this SDK, gaps are not closed', new Error('Room.fixUpLegacyTimelineFields missing'))
    return null
  }
  return {
    getLiveTimeline: () => room.getLiveTimeline(),
    findEventById: (id) => room.findEventById(id),
    getTimelineSets: () => room.getTimelineSets() as unknown as readonly GapSet[],
    getUnfilteredTimelineSet: () => room.getUnfilteredTimelineSet() as unknown as GapSet,
    fixUpLegacyTimelineFields: () => {
      ;(fix as () => void).call(room)
    },
  }
}

// The shape of a room's sliding sync data this module reads. Structural, so
// the check can feed plain objects (MSC3575RoomData satisfies it).
export interface GapRoomData {
  limited?: boolean
  initial?: boolean
  prev_batch?: string
  timeline?: readonly { event_id?: string }[]
}

type RoomDataListener = (roomId: string, roomData: GapRoomData) => void

// Installs the watcher ahead of the SDK's own RoomData listener. SlidingSync
// calls its listeners synchronously, in order, inside one map() (the SDK's
// emitPromised): the reset must happen before the SDK reads the timeline, and
// a throw here must never reach that map, or the SDK's listener would not run
// and the room's data would be lost.
export function watchTimelineGaps(
  prepend: (fn: RoomDataListener) => void,
  getRoom: (roomId: string) => GapRoom | null,
  remove: (fn: RoomDataListener) => void,
): () => void {
  const fn: RoomDataListener = (roomId, data) => {
    try {
      const room = getRoom(roomId)
      if (!room) return
      const received = (data.timeline ?? [])
        .map((e) => e.event_id)
        .filter((id): id is string => typeof id === 'string')
      const back = data.prev_batch
      const gap = isTimelineGap({
        limited: data.limited === true,
        prevBatch: typeof back === 'string' && back !== '',
        received,
        liveCount: room.getLiveTimeline().getEvents().length,
        isKnown: (id) => room.findEventById(id) !== undefined,
      })
      if (gap && typeof back === 'string') resetMainTimeline(room, back)
    } catch (err) {
      reportIgnored('timeline: gap reset', err)
    }
  }
  prepend(fn)
  return () => remove(fn)
}

// ---------------------------------------------------------------------------
// The refill
// ---------------------------------------------------------------------------

// The refill never walks the whole room: a reader deeper than REFILL_CAP
// events gets the most recent REFILL_CAP back and can page further by hand.
// The page budget is what reaching the cap costs at 100 a page, no more.
export const REFILL_CAP = 500
export const REFILL_MAX_PAGES = Math.ceil(REFILL_CAP / 100)
// How long a refill waits for the events it fetched to decrypt before the
// view is rebuilt anyway. Measured, 2027-01-02: 200 to 520 ms in Firefox.
export const REFILL_DECRYPT_MS = 4000

// The oldest event on screen that the server has: where the refill must
// reach for every row the reader could see to come back.
export function oldestSent(events: readonly GapEvent[]): string | null {
  for (const ev of events) {
    if (ev.status !== null) continue
    const id = ev.getId()
    if (id) return id
  }
  return null
}

export interface RefillInput {
  held: () => number
  // Whether the fresh live timeline holds this event.
  has: (eventId: string) => boolean
  // The oldest event the reader had on screen; null for none.
  anchor: string | null
  // The least depth a refilled view has (a room's usual opening depth).
  floor: number
  cap: number
  // One backward page of at most `limit` events; false once the room's start
  // is reached (the SDK's paginateEventTimeline contract).
  paginate: (limit: number) => Promise<boolean>
  pageSize: number
  maxPages: number
  // What the refill fetched that is still decrypting, asked once after the
  // pages are in; each promise settles when that event has decrypted or
  // failed to.
  decrypting: () => Array<Promise<unknown>>
  decryptMs: number
}

export interface RefillResult {
  pages: number
  reachedStart: boolean
  // Whether the anchor is back. False only when the cap or the page budget
  // ran out first, or the room ended without it.
  joined: boolean
  // Whether everything fetched had decrypted (or failed to) before the time
  // limit. False: the view is rebuilt anyway, and the rows still decrypting
  // show as locked until they do, as they would on any first load.
  decrypted: boolean
}

export async function refillTimeline(r: RefillInput): Promise<RefillResult> {
  const paged = await pageBack(r)
  const decrypted = await settledWithin(r.decrypting(), r.decryptMs)
  return { ...paged, decrypted }
}

// True once every promise has settled, either way; false if `ms` passes first.
export function settledWithin(ps: readonly Promise<unknown>[], ms: number): Promise<boolean> {
  if (ps.length === 0) return Promise.resolve(true)
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms)
    void Promise.allSettled(ps).then(() => {
      clearTimeout(t)
      resolve(true)
    })
  })
}

async function pageBack(r: RefillInput): Promise<Omit<RefillResult, 'decrypted'>> {
  let pages = 0
  const joinedNow = () => r.anchor === null || r.has(r.anchor)
  for (;;) {
    const held = r.held()
    const joined = joinedNow()
    if (joined && held >= r.floor) return { pages, reachedStart: false, joined }
    if (held >= r.cap || pages >= r.maxPages) return { pages, reachedStart: false, joined }
    // Joined: only the rest of the floor is missing. Not joined: how far back
    // the anchor sits is unknown, so a whole page, short of the cap.
    const limit = joined ? Math.min(r.pageSize, r.floor - held) : Math.min(r.pageSize, r.cap - held)
    pages++
    const more = await r.paginate(limit)
    if (!more) return { pages, reachedStart: true, joined: joinedNow() }
  }
}

// One backward page of whichever timeline is live when it starts. A second
// burst can replace the live timeline while the page is in flight; the
// page's "no more" is then about a timeline nobody shows, so it is reported
// as "go on" and the next page reads the new one.
export function livePager<T>(
  live: () => T,
  page: (timeline: T, limit: number) => Promise<boolean>,
): (limit: number) => Promise<boolean> {
  return async (limit) => {
    const tl = live()
    const more = await page(tl, limit)
    return more || tl !== live()
  }
}

export type RefillOutcome<R> = { ok: true; result: R } | { ok: false; error: unknown }

export interface RefillRunner {
  // A gap: start a refill, or, if one runs, have it run once more after.
  gap(): void
  // Try again after a failure. Nothing while a refill runs or none failed.
  retry(): void
  // A refill runs, or the last one failed: the old view is being held.
  busy(): boolean
  failed(): boolean
  dispose(): void
}

// Runs one refill at a time. Bursts that arrive while it runs share ONE
// follow-up run, and the view is rebuilt once, when the last run settles.
export function createRefillRunner<R>(o: {
  run: () => Promise<R>
  onSettled: (out: RefillOutcome<R>) => void
}): RefillRunner {
  let running = false
  let again = false
  let hasFailed = false
  let disposed = false
  const settle = (out: RefillOutcome<R>) => {
    if (disposed) return
    if (again) {
      start()
      return
    }
    running = false
    hasFailed = !out.ok
    o.onSettled(out)
  }
  const start = () => {
    running = true
    again = false
    hasFailed = false
    Promise.resolve()
      .then(o.run)
      .then(
        (result) => settle({ ok: true, result }),
        (error: unknown) => settle({ ok: false, error }),
      )
      .catch((err: unknown) => reportIgnored('timeline: refill settle', err))
  }
  return {
    gap() {
      if (disposed) return
      if (running) {
        again = true
        return
      }
      start()
    },
    retry() {
      if (disposed || running || !hasFailed) return
      start()
    },
    busy: () => running || hasFailed,
    failed: () => hasFailed,
    dispose() {
      disposed = true
      running = false
      hasFailed = false
    },
  }
}

// The old view with what was deleted since it was built shown as deleted. A
// gallery loses the pictures deleted from it and is deleted once all are (its
// row is keyed by its first picture, so the cells decide, not the key).
// Returns the same list when nothing changed.
export function markDeleted<C, T extends { id: string; kind: string; cells?: (C | null)[] }>(
  items: T[],
  gone: ReadonlySet<string>,
  cellId: (cell: C) => string | undefined,
): T[] {
  if (gone.size === 0) return items
  let changed = false
  const out = items.map((item): T => {
    if (item.kind === 'redacted') return item
    if (item.cells) {
      let cellsChanged = false
      const cells = item.cells.map((c) => {
        if (c === null) return c
        const id = cellId(c)
        if (id === undefined || !gone.has(id)) return c
        cellsChanged = true
        return null
      })
      if (!cellsChanged) return item
      changed = true
      if (cells.every((c) => c === null)) return { ...item, kind: 'redacted' }
      return { ...item, cells }
    }
    if (!gone.has(item.id)) return item
    changed = true
    return { ...item, kind: 'redacted' }
  })
  return changed ? out : items
}
