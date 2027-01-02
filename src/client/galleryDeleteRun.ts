// ---------------------------------------------------------------------------
// Deleting a gallery: the part that talks to the homeserver.
//
// Three jobs, all per client (a new session has a new client, so nothing here
// outlives its session):
//   1. The composer registers each gallery while it sends it, so a delete of
//      the whole of it can tell the rest not to go (beginGallerySend).
//   2. A delete of a whole gallery watches for pictures of it that still land
//      -- one already uploading when Delete was pressed, or one sent from
//      another tab or device -- and removes them (watchGallery).
//   3. The removal itself, one event at a time, with progress and the ids
//      that failed (deleteEvents).
// The rules (which events are the set, what counts as a late picture, the
// words) are pure and checked: client/galleryDelete.ts.
// ---------------------------------------------------------------------------

import { MatrixEventEvent, RoomEvent, type MatrixClient, type MatrixEvent } from 'matrix-js-sdk'
import { galleryIdOf, isLateArrival, LATE_WATCH_MS, type GalleryWatch } from './galleryDelete'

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
  end(): void
}

export function beginGallerySend(client: MatrixClient, roomId: string, sender: string, galleryId: string): GallerySend {
  const key = sendKey(roomId, sender, galleryId)
  const handle: SendHandle = { cancelled: false }
  sendsOf(client).set(key, handle)
  return {
    cancelled: () => handle.cancelled,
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
  // Ids already being removed, so the timeline and decryption events for one
  // picture do not redact it twice.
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
 * sender, same id) that lands in the next LATE_WATCH_MS is removed too. In an
 * encrypted room the id is readable only once the event is decrypted, so the
 * decryption event is watched as well.
 */
export function watchGallery(client: MatrixClient, roomId: string, sender: string, galleryId: string, deleting: readonly string[]): void {
  cancelGallerySend(client, roomId, sender, galleryId)
  let w = watchers.get(client)
  if (!w) {
    const onTimeline = (ev: MatrixEvent) => redactLate(client, cur, ev)
    const onDecrypted = (ev: MatrixEvent) => redactLate(client, cur, ev)
    const cur: Watcher = {
      watches: [],
      taken: new Set(),
      detach: () => {
        client.off(RoomEvent.Timeline, onTimeline)
        client.off(MatrixEventEvent.Decrypted, onDecrypted)
        watchers.delete(client)
      },
    }
    client.on(RoomEvent.Timeline, onTimeline)
    client.on(MatrixEventEvent.Decrypted, onDecrypted)
    watchers.set(client, cur)
    w = cur
  }
  // The pictures the dialog is removing itself are not removed twice.
  for (const id of deleting) w.taken.add(id)
  w.watches.push({ roomId, sender, galleryId, until: Date.now() + LATE_WATCH_MS })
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
