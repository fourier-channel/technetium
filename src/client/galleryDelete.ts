// ---------------------------------------------------------------------------
// Deleting a gallery: which events are the set, and the words.
//
// A gallery is one post on screen and several m.image events on the server,
// each carrying the same net.41chan.gallery id (ui/Composer.tsx). Delete used
// to redact the one event the row was keyed by, and the rest stayed up.
//
// The id is chosen by whoever sends the event, so anybody can send a picture
// claiming someone else's gallery id. The set is therefore that id FROM THE
// SAME SENDER, and nothing else: a delete (the sender's or a moderator's)
// can never take another person's picture with it, and the timeline groups
// by the same rule (useTimeline.ts), so what is shown as one gallery is what
// Delete removes.
//
// Pure: no SDK values, so the check suite proves it over its inputs
// (checks/galleryDelete.check.ts). The runtime is galleryDeleteRun.ts.
// ---------------------------------------------------------------------------

export const GALLERY_FIELD = 'net.41chan.gallery'

/** How long after a gallery delete a picture of it that still lands is removed. */
export const LATE_WATCH_MS = 10 * 60_000

/** The gallery id an m.image carries, or null. */
export function galleryIdOf(content: unknown): string | null {
  if (!content || typeof content !== 'object') return null
  const c = content as Record<string, unknown>
  if (c.msgtype !== 'm.image') return null
  const g = c[GALLERY_FIELD]
  if (!g || typeof g !== 'object') return null
  const id = (g as { id?: unknown }).id
  return typeof id === 'string' && id.length > 0 ? id : null
}

export interface GalleryMember {
  eventId: string
  sender: string
  galleryId: string | null
  redacted: boolean
}

export interface GalleryTarget {
  eventId: string
  sender: string
  galleryId: string | null
}

/** A local echo has no server id yet: nothing can be redacted by it. */
function isServerId(eventId: string): boolean {
  return eventId.length > 0 && !eventId.startsWith('~')
}

/**
 * The event ids Delete removes for `target`: the target itself, then every
 * candidate with the same gallery id AND the same sender, each once, in the
 * order met. Redacted events and local echoes are left out.
 */
export function gallerySet(target: GalleryTarget, candidates: readonly GalleryMember[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    if (!isServerId(id) || seen.has(id)) return
    seen.add(id)
    out.push(id)
  }
  const gid = target.galleryId
  if (gid === null) {
    add(target.eventId)
    return out
  }
  const members = candidates.filter((m) => !m.redacted && m.sender === target.sender && m.galleryId === gid)
  // The target leads only if it is not met among the candidates; otherwise
  // the candidates' own order (the timeline's) stands.
  if (!members.some((m) => m.eventId === target.eventId)) add(target.eventId)
  for (const m of members) add(m.eventId)
  return out
}

export interface GalleryWatch {
  roomId: string
  sender: string
  galleryId: string
  until: number
}

/** A picture of a deleted gallery that landed after the delete, inside its window. */
export function isLateArrival(
  watches: readonly GalleryWatch[],
  ev: { roomId: string; sender: string; galleryId: string | null; eventId: string },
  now: number,
): boolean {
  if (ev.galleryId === null || !isServerId(ev.eventId)) return false
  return watches.some((w) => w.until >= now && w.roomId === ev.roomId && w.sender === ev.sender && w.galleryId === ev.galleryId)
}

function pictures(n: number): string {
  return n === 1 ? '1 picture' : `${n} pictures`
}

export interface ConfirmWords {
  title: string
  body: string
  button: string
  disabled: boolean
}

/**
 * The confirmation. `selected` of `total` pictures are picked (a plain message
 * is 1 of 1, `gallery` false). `stillSending`: this browser is still sending
 * the rest of the gallery, which deleting the whole of it stops.
 */
export function confirmWords(o: { selected: number; total: number; gallery: boolean; stillSending: boolean }): ConfirmWords {
  const gone = 'This removes it for everyone. It cannot be undone.'
  if (!o.gallery) return { title: 'Delete message?', body: gone, button: 'Delete', disabled: false }
  const whole = o.selected === o.total
  const pick = 'Tap a picture to keep it.'
  if (o.selected === 0) {
    return { title: 'Delete pictures?', body: 'Nothing is picked. Tap a picture to delete it.', button: 'Delete', disabled: true }
  }
  if (whole) {
    const stop = o.stillSending ? ' The pictures still sending stop, and any that arrive are removed too.' : ''
    return {
      title: 'Delete gallery?',
      body: `This removes all ${pictures(o.total)} for everyone. It cannot be undone.${stop} ${pick}`,
      button: `Delete ${pictures(o.selected)}`,
      disabled: false,
    }
  }
  return {
    title: o.selected === 1 ? 'Delete this picture?' : `Delete ${o.selected} of ${o.total} pictures?`,
    body: `This removes ${o.selected === 1 ? 'it' : 'them'} for everyone; the rest of the gallery stays. It cannot be undone. ${pick}`,
    button: `Delete ${pictures(o.selected)}`,
    disabled: false,
  }
}

/** While it runs: `done` of `total` already removed. */
export function progressWords(done: number, total: number): string {
  return `Deleting ${Math.min(done + 1, total)} of ${total}...`
}

/** When it has run. */
export function outcomeWords(o: { total: number; failed: number }): string {
  const ok = o.total - o.failed
  if (o.total === 1) return o.failed === 0 ? 'Deleted.' : 'It could not be deleted and is still there.'
  if (o.failed === 0) return `Deleted ${pictures(o.total)}.`
  if (ok === 0) return `Nothing was deleted. ${pictures(o.failed)} ${o.failed === 1 ? 'is' : 'are'} still there.`
  return `${ok} of ${o.total} deleted. ${pictures(o.failed)} could not be deleted and ${o.failed === 1 ? 'is' : 'are'} still there.`
}
