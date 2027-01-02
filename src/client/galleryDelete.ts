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

/**
 * How many pictures the sender said the gallery has, or null. Written by the
 * sender like the id, so it is a hint for how far to look, never a promise.
 */
export function galleryCountOf(content: unknown): number | null {
  if (galleryIdOf(content) === null) return null
  const n = ((content as Record<string, unknown>)[GALLERY_FIELD] as { count?: unknown }).count
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 1000 ? n : null
}

/**
 * Does this picture carry the gallery's caption? The composer puts the caption
 * on the first picture only: its body is the caption and its real name moves
 * to `filename` (ui/Composer.tsx buildImageContent, MSC2530).
 */
export function carriesCaption(content: unknown): boolean {
  if (galleryIdOf(content) === null) return false
  const c = content as Record<string, unknown>
  return typeof c.filename === 'string' && typeof c.body === 'string' && c.body.length > 0 && c.body !== c.filename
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
 *
 * `missing`: the sender said the gallery has `count` pictures and `missing` of
 * them are not in this browser even after looking (already deleted, or too
 * far away to load) -- so "all" is never said. `caption`: the picked set takes
 * the captioned first picture with it ('goes') or keeps it ('stays').
 */
export function confirmWords(o: {
  selected: number
  total: number
  gallery: boolean
  stillSending: boolean
  missing?: { missing: number; count: number }
  caption?: 'goes' | 'stays' | 'none'
}): ConfirmWords {
  const gone = 'This removes it for everyone. It cannot be undone.'
  if (!o.gallery) return { title: 'Delete message?', body: gone, button: 'Delete', disabled: false }
  const whole = o.selected === o.total
  const pick = 'Tap a picture to keep it.'
  if (o.selected === 0) {
    return { title: 'Delete pictures?', body: 'Nothing is picked. Tap a picture to delete it.', button: 'Delete', disabled: true }
  }
  const lost = o.missing && o.missing.missing > 0 && !o.stillSending ? o.missing : null
  const away = lost
    ? ` ${lost.missing} of the gallery's ${lost.count} ${lost.missing === 1 ? 'is' : 'are'} not here: already deleted, or not loaded in this browser. ${lost.missing === 1 ? 'It is' : 'They are'} not touched.`
    : ''
  const cap =
    o.caption === 'goes'
      ? ' The caption is on the first picture, so it goes with it.'
      : o.caption === 'stays'
        ? ' The caption is on the first picture, so it stays.'
        : ''
  if (whole) {
    const stop = o.stillSending ? ' The pictures still sending stop, and any that arrive are removed too.' : ''
    const what = lost ? `these ${pictures(o.total)}` : `all ${pictures(o.total)}`
    return {
      title: lost ? 'Delete these pictures?' : 'Delete gallery?',
      body: `This removes ${what} for everyone. It cannot be undone.${stop}${away} ${pick}`,
      button: `Delete ${pictures(o.selected)}`,
      disabled: false,
    }
  }
  return {
    title: o.selected === 1 ? 'Delete this picture?' : `Delete ${o.selected} of ${o.total} pictures?`,
    body: `This removes ${o.selected === 1 ? 'it' : 'them'} for everyone; the rest of the gallery stays. It cannot be undone.${cap}${away} ${pick}`,
    button: `Delete ${pictures(o.selected)}`,
    disabled: false,
  }
}

/** While the dialog looks for the pictures of a gallery this browser has not loaded. */
export const LOADING_WORDS = 'Finding the rest of the gallery...'

/** Tiles shown at once, so a large gallery pages instead of scrolling on a phone. */
export const TILES_PER_PAGE = 12

/** The ids on page `page` (from 0), clamped to the last page. */
export function tilePage<T>(ids: readonly T[], page: number): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(ids.length / TILES_PER_PAGE))
  const p = Math.min(Math.max(0, Math.floor(page)), pages - 1)
  return { items: ids.slice(p * TILES_PER_PAGE, (p + 1) * TILES_PER_PAGE), page: p, pages }
}

/** "13-20 of 20". */
export function pagerWords(page: number, total: number): string {
  const first = page * TILES_PER_PAGE + 1
  const last = Math.min(total, (page + 1) * TILES_PER_PAGE)
  return `${first}-${last} of ${total}`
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
