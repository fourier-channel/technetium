// ---------------------------------------------------------------------------
// Deleting a gallery: the part that talks to the homeserver.
//
// Five jobs, all per client (a new session has a new client, so nothing here
// outlives its session):
//   1. The composer registers each gallery while it sends it, so a delete of
//      the whole of it can tell the rest not to go (beginGallerySend). A
//      picture whose upload finishes after that is not sent at all.
//   2. A delete of a whole gallery watches for pictures of it that still land
//      -- one this browser already handed to the server, one sent from another
//      tab or device -- and removes them (watchGallery).
//   3. Which pictures are the gallery, from every timeline this browser holds
//      (planFor), and looking further for the ones not loaded yet (loadRest).
//   4. The removal itself, one event at a time, with progress and the ids
//      that failed (deleteEvents).
//   5. One run of the dialog: start, and Try again on only what failed
//      (deleteRunner).
// The rules (which events are the set, what counts as a late picture, the
// words) are pure and checked: client/galleryDelete.ts. This module is checked
// against a fake client: checks/galleryDeleteRun.check.ts. It imports SDK
// TYPES only (O-tp9), so the event names are spelled here and the check
// compares them with the SDK's own declarations.
// ---------------------------------------------------------------------------

import type { Direction, EventTimeline, MatrixClient, MatrixEvent, MatrixEventEvent, RoomEvent } from 'matrix-js-sdk'
import { gallerySet, galleryCountOf, galleryIdOf, carriesCaption, isLateArrival, LATE_WATCH_MS, type GalleryMember, type GalleryWatch } from './galleryDelete'
import { reportIgnored } from './report'

/** The SDK's own values, spelled out (checks/galleryDeleteRun.check.ts reads the SDK's .d.ts and compares). */
export const SDK_NAMES = {
  timeline: 'Room.timeline' as RoomEvent.Timeline,
  localEchoUpdated: 'Room.localEchoUpdated' as RoomEvent.LocalEchoUpdated,
  decrypted: 'Event.decrypted' as MatrixEventEvent.Decrypted,
  backward: 'b' as Direction.Backward,
  forward: 'f' as Direction.Forward,
} as const

interface SendHandle {
  cancelled: boolean
}

const sends = new WeakMap<MatrixClient, Map<string, SendHandle>>()

function sendKey(roomId: string, sender: string, galleryId: string): string {
  return `${roomId}\u0000${sender}\u0000${galleryId}`
}

function sendsOf(client: MatrixClient): Map<string, SendHandle> {
  let m = sends.get(client)
  if (!m) {
    m = new Map()
    sends.set(client, m)
  }
  return m
}

/** The composer holds this while it sends a gallery; it asks `cancelled()` before each picture. */
export interface GallerySend {
  cancelled(): boolean
  /**
   * Send one picture's event unless the gallery was deleted meanwhile: a
   * picture whose upload was still running when Delete was pressed is then
   * never sent. Resolves null when nothing was sent.
   */
  send<T>(fn: () => Promise<T>): Promise<T | null>
  end(): void
}

export function beginGallerySend(client: MatrixClient, roomId: string, sender: string, galleryId: string): GallerySend {
  const key = sendKey(roomId, sender, galleryId)
  const handle: SendHandle = { cancelled: false }
  sendsOf(client).set(key, handle)
  return {
    cancelled: () => handle.cancelled,
    send: (fn) => (handle.cancelled ? Promise.resolve(null) : fn()),
    end: () => {
      const m = sendsOf(client)
      if (m.get(key) === handle) m.delete(key)
    },
  }
}

/** Is this browser still sending that gallery? */
export function isGallerySending(client: MatrixClient, roomId: string, sender: string, galleryId: string): boolean {
  return sendsOf(client).has(sendKey(roomId, sender, galleryId))
}

function cancelGallerySend(client: MatrixClient, roomId: string, sender: string, galleryId: string): void {
  const h = sendsOf(client).get(sendKey(roomId, sender, galleryId))
  if (h) h.cancelled = true
}

interface Watcher {
  watches: GalleryWatch[]
  // Ids already being removed, so the timeline, local-echo and decryption
  // events for one picture do not redact it twice.
  taken: Set<string>
  detach: () => void
}

const watchers = new WeakMap<MatrixClient, Watcher>()

function redactLate(client: MatrixClient, w: Watcher, ev: MatrixEvent): void {
  const now = Date.now()
  w.watches = w.watches.filter((x) => x.until >= now)
  if (w.watches.length === 0) {
    w.detach()
    return
  }
  const eventId = ev.getId() ?? ''
  const roomId = ev.getRoomId() ?? ''
  if (ev.isRedacted() || w.taken.has(eventId)) return
  const late = isLateArrival(w.watches, { roomId, sender: ev.getSender() ?? '', galleryId: galleryIdOf(ev.getContent()), eventId }, now)
  if (!late) return
  w.taken.add(eventId)
  // G-bf03: called as a method so it keeps its `this`. A failure here is
  // reported, not swallowed (G-tc05): the picture stays, and its own Delete
  // still works on it.
  client.redactEvent(roomId, eventId).catch((err) => {
    w.taken.delete(eventId)
    console.error('Removing a picture of a deleted gallery failed:', err)
  })
}

/**
 * After the whole of a gallery is deleted: any picture of it (same room, same
 * sender, same id) that lands in the next LATE_WATCH_MS is removed too.
 *   - Timeline: a picture from another tab or device.
 *   - Local echo: a picture THIS browser sent. It sits in the timeline under a
 *     `~` id that cannot be redacted; when the server takes it the SDK swaps
 *     in the real id and emits no new timeline event, only this one.
 *   - Decrypted: in an encrypted room the gallery id is readable only once the
 *     event is decrypted.
 * Returns `claim(ids)`: marks ids as being removed by the caller and returns
 * the ones the watch had not already taken, so nothing is redacted twice.
 */
export function watchGallery(
  client: MatrixClient,
  roomId: string,
  sender: string,
  galleryId: string,
  deleting: readonly string[] = [],
): (ids: readonly string[]) => string[] {
  cancelGallerySend(client, roomId, sender, galleryId)
  let w = watchers.get(client)
  if (!w) {
    const onEvent = (ev: MatrixEvent) => redactLate(client, cur, ev)
    const cur: Watcher = {
      watches: [],
      taken: new Set(),
      detach: () => {
        client.off(SDK_NAMES.timeline, onEvent)
        client.off(SDK_NAMES.localEchoUpdated, onEvent)
        client.off(SDK_NAMES.decrypted, onEvent)
        watchers.delete(client)
      },
    }
    client.on(SDK_NAMES.timeline, onEvent)
    client.on(SDK_NAMES.localEchoUpdated, onEvent)
    client.on(SDK_NAMES.decrypted, onEvent)
    watchers.set(client, cur)
    w = cur
  }
  const taken = w.taken
  // The pictures the dialog is removing itself are not removed twice.
  const claim = (ids: readonly string[]): string[] => {
    const mine: string[] = []
    for (const id of ids) {
      if (taken.has(id)) continue
      taken.add(id)
      mine.push(id)
    }
    return mine
  }
  claim(deleting)
  w.watches.push({ roomId, sender, galleryId, until: Date.now() + LATE_WATCH_MS })
  return claim
}

/**
 * Remove `ids` one at a time, in order. `onProgress(done)` after each. Resolves
 * with the ids that could not be removed; never rejects.
 */
export async function deleteEvents(
  client: MatrixClient,
  roomId: string,
  ids: readonly string[],
  onProgress: (done: number) => void,
): Promise<string[]> {
  const failed: string[] = []
  let done = 0
  for (const id of ids) {
    try {
      // G-bf03: called as a method so it keeps its `this`.
      await client.redactEvent(roomId, id)
    } catch (err) {
      console.error('Redaction failed:', err)
      failed.push(id)
    }
    done++
    onProgress(done)
  }
  return failed
}

// ---------------------------------------------------------------------------
// Which pictures are the gallery.
// ---------------------------------------------------------------------------

export interface DeletePlan {
  roomId: string
  sender: string
  galleryId: string | null
  ids: string[]
  byId: Map<string, MatrixEvent>
  gallery: boolean
  stillSending: boolean
  /** The sender's own count, or null. */
  count: number | null
  /** Pictures the count says exist that this browser does not hold. 0 while still sending. */
  missing: number
  /** The picture carrying the caption, when it is in the set. */
  captionId: string | null
}

export function planFor(client: MatrixClient, target: MatrixEvent, cells: readonly (MatrixEvent | null)[] | undefined): DeletePlan {
  const roomId = target.getRoomId() ?? ''
  const sender = target.getSender() ?? ''
  const galleryId = galleryIdOf(target.getContent())
  const byId = new Map<string, MatrixEvent>()
  const members: GalleryMember[] = []
  const take = (e: MatrixEvent | null | undefined) => {
    const id = e?.getId()
    if (!e || !id || byId.has(id)) return
    byId.set(id, e)
    members.push({ eventId: id, sender: e.getSender() ?? '', galleryId: galleryIdOf(e.getContent()), redacted: e.isRedacted() })
  }
  take(target)
  if (galleryId !== null) {
    // What is on screen first, then every timeline this browser holds it in:
    // the thread's, the room's live one, and the one the target sits in.
    for (const e of cells ?? []) take(e)
    for (const e of target.getThread()?.liveTimeline.getEvents() ?? []) take(e)
    const room = client.getRoom(roomId)
    for (const e of room?.getLiveTimeline().getEvents() ?? []) take(e)
    const id = target.getId()
    if (room && id) for (const e of room.getTimelineForEvent(id)?.getEvents() ?? []) take(e)
  }
  const ids = gallerySet({ eventId: target.getId() ?? '', sender, galleryId }, members)
  const stillSending = galleryId !== null && isGallerySending(client, roomId, sender, galleryId)
  const count = galleryId !== null ? galleryCountOf(target.getContent()) : null
  const missing = count !== null && !stillSending ? Math.max(0, count - ids.length) : 0
  const captionId = ids.find((id) => carriesCaption(byId.get(id)?.getContent())) ?? null
  return {
    roomId,
    sender,
    galleryId,
    ids,
    byId,
    gallery: galleryId !== null && (ids.length > 1 || stillSending || missing > 0),
    stillSending,
    count,
    missing,
    captionId,
  }
}

/** Worth looking further before asking? */
export function needsMore(plan: DeletePlan): boolean {
  return plan.galleryId !== null && !plan.stillSending && plan.missing > 0
}

/** The most the dialog loads, each way, looking for the rest of a gallery. */
export const LOAD_PAGES = 4
export const LOAD_PAGE_SIZE = 50

/**
 * Load the target's timeline around it, back then forward, until the gallery
 * is whole or LOAD_PAGES pages each way have come back. Resolves with the plan
 * it ends on; never rejects. A request that fails ends that direction, and is
 * reported: the words then say how many are still not here.
 */
export async function loadRest(client: MatrixClient, target: MatrixEvent, cells: readonly (MatrixEvent | null)[] | undefined): Promise<DeletePlan> {
  let plan = planFor(client, target, cells)
  if (!needsMore(plan)) return plan
  const room = client.getRoom(plan.roomId)
  const id = target.getId()
  const tl: EventTimeline | null =
    target.getThread()?.liveTimeline ?? (room && id ? room.getTimelineForEvent(id) : null) ?? room?.getLiveTimeline() ?? null
  if (!tl) return plan
  for (const backwards of [true, false]) {
    const dir = backwards ? SDK_NAMES.backward : SDK_NAMES.forward
    for (let page = 0; page < LOAD_PAGES; page++) {
      if (tl.getPaginationToken(dir) === null) break
      let more: boolean
      try {
        more = await client.paginateEventTimeline(tl, { backwards, limit: LOAD_PAGE_SIZE })
      } catch (err) {
        reportIgnored('gallery delete: loading the rest', err)
        break
      }
      plan = planFor(client, target, cells)
      if (!needsMore(plan)) return plan
      if (!more) break
    }
  }
  return plan
}

// ---------------------------------------------------------------------------
// One run of the dialog.
// ---------------------------------------------------------------------------

export type DeletePhase =
  | { kind: 'loading' }
  | { kind: 'confirm' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'failed'; total: number; failed: string[] }

export interface DeleteRunner {
  /** Delete the picked ids. All of the set picked is the whole gallery: its send stops and the watch is set. */
  start(chosen: readonly string[]): Promise<void>
  /** Only what the last attempt could not remove, never the whole set again. */
  retry(): Promise<void>
}

/**
 * `replan` reads the set again (planFor) at the moment a whole delete starts.
 * The dialog's set is read when it opens; a picture that gets its server id
 * while the dialog is open -- by local echo, or arriving on the timeline -- is
 * in neither that set nor the watch, which starts only at Delete. So a whole
 * delete sets the watch FIRST, then reads the set again and removes all of it:
 * anything that lands after the watch is set is the watch's, anything before
 * is in the second reading.
 */
export function deleteRunner(
  client: MatrixClient,
  plan: Pick<DeletePlan, 'roomId' | 'sender' | 'galleryId' | 'ids'>,
  onPhase: (p: DeletePhase) => void,
  onDone: () => void,
  replan?: () => readonly string[],
): DeleteRunner {
  let failed: string[] = []
  const go = async (chosen: readonly string[], whole: boolean) => {
    let ids: readonly string[] = chosen
    if (whole && plan.galleryId !== null) {
      const claim = watchGallery(client, plan.roomId, plan.sender, plan.galleryId)
      const again = replan?.() ?? []
      ids = claim([...chosen, ...again.filter((id) => !chosen.includes(id))])
      // Everything was already being removed by an earlier watch.
      if (ids.length === 0) {
        onDone()
        return
      }
    }
    if (ids.length === 0) return
    onPhase({ kind: 'running', done: 0, total: ids.length })
    failed = await deleteEvents(client, plan.roomId, ids, (done) => onPhase({ kind: 'running', done, total: ids.length }))
    if (failed.length === 0) onDone()
    else onPhase({ kind: 'failed', total: ids.length, failed })
  }
  return {
    start: (chosen) => go(chosen, chosen.length === plan.ids.length && chosen.every((id) => plan.ids.includes(id))),
    // The watch, if any, was set by start.
    retry: () => go(failed, false),
  }
}
