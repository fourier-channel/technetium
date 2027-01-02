import type { MSC3575RoomSubscription, MSC3575SlidingSyncRequest, MSC3575SlidingSyncResponse } from 'matrix-js-sdk/lib/sliding-sync'

// The rooms a person has OPEN get a deeper timeline window than the room list.
//
// The list asks for one event per room (TIMELINE_LIMIT in slidingSync.ts), so a
// burst between two polls reaches an open room as its newest message only and
// the rest comes by paging (timelineGap.ts). Measured on a flood of 600
// messages (board #5157): at one event per room, answers were cut short in
// nearly every poll and the longest gap a reader saw was 2.3 to 2.6 s; with a
// window of 10 for the open room, no answer was cut short and the longest gap
// was 0.54 s. 20 was no better and cost more. Quiet polls cost the same with
// the subscription as without it: the server sends a room only when it changed.
//
// SENT ON EVERY REQUEST, not once. The SDK's own room subscriptions
// (SlidingSync.modifyRoomSubscriptions) are sent in one request and then
// taken as confirmed; simplified sliding sync (MSC4186) keeps no request
// parameter between requests, so a subscription sent once is in force for one
// answer and gone after it. That is the fault that made the first measurement
// of this change read as "no effect": the subscription was in the first
// request only. So this module adds the open rooms to every request body on
// its way out, from what is open at that moment -- there is no state to lose
// on a reconnect, a lost position (a 400 resets the SDK's position and its
// confirmed set) or a switch of room.
//
// ONE request loop: the SDK's. This does not poll; it rewrites the body the
// SDK's loop is about to send (buildSlidingSync hands SlidingSync a client
// whose slidingSync() goes through withOpenRooms).

export const OPEN_ROOM_TIMELINE_LIMIT = 10

// A copy of `body` with `sub` for every id in `open`. Leaves anything the SDK
// itself put in room_subscriptions alone, except that an open room gets the
// open-room shape, and takes an open room out of unsubscribe_rooms so one
// request never both subscribes and unsubscribes it.
export function withOpenRooms(
  body: MSC3575SlidingSyncRequest,
  open: readonly string[],
  sub: MSC3575RoomSubscription,
): MSC3575SlidingSyncRequest {
  if (open.length === 0) return body
  const room_subscriptions: Record<string, MSC3575RoomSubscription> = { ...(body.room_subscriptions ?? {}) }
  for (const id of open) room_subscriptions[id] = sub
  const out: MSC3575SlidingSyncRequest = { ...body, room_subscriptions }
  if (body.unsubscribe_rooms) {
    const keep = body.unsubscribe_rooms.filter((id) => !open.includes(id))
    if (keep.length > 0) out.unsubscribe_rooms = keep
    else delete out.unsubscribe_rooms
  }
  return out
}

// The ids the app has open right now. App.tsx publishes them (the room in the
// main pane, and the DM in the dock while the dock is open -- a DM is never the
// selected room); buildSlidingSync reads them per request and resends when
// they change, so a newly opened room's window arrives at once rather than
// after the long poll in flight ends.
//
// Remembered: nothing. What is open is already the layout's and the selection's
// state; this is a view of it for the sync loop, rebuilt on every publish.
type Listener = () => void

export interface OpenRooms {
  set(ids: readonly (string | null | undefined)[]): void
  current(): readonly string[]
  onChange(fn: Listener): () => void
}

export function createOpenRooms(): OpenRooms {
  let ids: readonly string[] = []
  const listeners = new Set<Listener>()
  return {
    set(next) {
      const clean = [...new Set(next.filter((id): id is string => typeof id === 'string' && id.length > 0))].sort()
      if (clean.length === ids.length && clean.every((id, i) => id === ids[i])) return
      ids = clean
      for (const fn of [...listeners]) fn()
    },
    current: () => ids,
    onChange(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
}

// The one instance the app publishes into.
export const openRooms = createOpenRooms()

// The client SlidingSync is given: at SDK 41.6.0 SlidingSync uses its client
// for slidingSync() and nothing else (lib/sliding-sync.js, the single call in
// start()). If a later SDK reaches for anything more, this object has no such
// member and the loop throws on its first request -- loudly, and the check in
// checks/openRoomSync.check.ts, which drives the real SlidingSync through
// this, fails with it.
export interface SlidingSyncTransport {
  slidingSync(req: MSC3575SlidingSyncRequest, proxyBaseUrl?: string, abortSignal?: AbortSignal): Promise<MSC3575SlidingSyncResponse>
}

// Only rooms we are joined to: a room just left drops out of the next request,
// whatever the layout still shows.
export function joinedOnly(
  ids: readonly string[],
  membership: (id: string) => string | undefined,
): string[] {
  return ids.filter((id) => membership(id) === 'join')
}

// Resend when what is open changes, so a room opened while a long poll is in
// flight gets its window now rather than when the poll ends (resend() aborts
// the poll and the loop sends again at once). Undone when the SDK stops the
// instance, so a signed-out client is not woken by the next one's layout.
export interface ResendableSync {
  resend(): void
  stop(): void
}

export function followOpenRooms(ss: ResendableSync, store: OpenRooms): void {
  const off = store.onChange(() => ss.resend())
  const stop = ss.stop.bind(ss)
  ss.stop = () => { off(); stop() }
}

// The answer that first carries an opened room's window of 10 is scrollback:
// the server marks it unstable_expanded_timeline, sends initial false (the list
// already sent the room), and sets limited only when the room holds MORE than
// the window. The SDK sorts received events into old (before what it holds),
// dupes and new only when limited or initial is set; otherwise it appends them
// all at the live end. So a room of 10 events or fewer, whose newest event the
// list already delivered, came out newest-first-then-the-rest (6,1,2,3,4,5),
// the old messages arriving as if new. Handing such an answer to the SDK as
// limited turns its own sorting on. It also sets the back-pagination token to
// the answer's prev_batch, which is where the window starts, so a reader who
// had paged further back pages once over events already held (one page, not a
// stall). timelineGap does not reset on it: a reset needs none of the received
// events to be held, and here the list's newest one always is.
export function asScrollback(res: MSC3575SlidingSyncResponse): MSC3575SlidingSyncResponse {
  const rooms = res.rooms
  if (!rooms) return res
  let out: typeof rooms | undefined
  for (const [id, room] of Object.entries(rooms)) {
    if ((room as { unstable_expanded_timeline?: unknown }).unstable_expanded_timeline !== true || room.limited) continue
    out ??= { ...rooms }
    out[id] = { ...room, limited: true }
  }
  return out ? { ...res, rooms: out } : res
}

export function openRoomTransport(
  send: SlidingSyncTransport['slidingSync'],
  open: () => readonly string[],
  sub: MSC3575RoomSubscription,
): SlidingSyncTransport {
  return {
    slidingSync: (req, proxyBaseUrl, abortSignal) =>
      send(withOpenRooms(req, open(), sub), proxyBaseUrl, abortSignal).then(asScrollback),
  }
}
