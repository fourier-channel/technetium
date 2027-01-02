import { useEffect, useRef, useState, useCallback } from 'react'
import {
  ClientEvent,
  RoomEvent,
  type IContent,
  type MatrixClient,
  type Room,
  type MatrixEvent,
  type EventTimelineSet,
  MatrixEventEvent,
} from 'matrix-js-sdk'
import { MEDIA_TAGS_EVENT } from './mediaTags'
import { parseMxc } from './media'
import { hiddenMedia, onHiddenChanged } from './hiddenMedia'
import { pictureMxcOf } from './booruRef'
import { getIgnoredUsers } from './ignoredUsers'
import { isBackgroundPost } from './backgroundPost'
import { INTERACTION_EVENT } from './interactionEvents'
import { reportIgnored } from './report'
import {
  REFILL_CAP,
  REFILL_DECRYPT_MS,
  REFILL_MAX_PAGES,
  createRefillRunner,
  markDeleted,
  oldestSent,
  pagerFor,
  refillPinned,
  settledView,
  type RefillRunner,
} from './timelineGap'
import { isSystemEvent } from './systemEvents'
import { useShowSystemEvents } from './systemEventPref'
import {
  buildRelationIndex,
  effectiveContent,
  isRelationOnlyEvent,
  mergeReactions,
  resolveReply,
  type ReactionTally,
  type RelationSource,
  type ReplyRef,
} from './relations'

// Classification the renderer switches on, so it never re-parses event shape.
export type TimelineItemKind =
  | 'message'
  | 'encrypted'
  | 'redacted'
  | 'other'
  | 'gallery'
  // A membership change (m.room.member). Its own kind because it renders as a
  // PERSON rather than as a message: no sender pill, no action bar, no footer.
  | 'member'
  // W6.1 -- a date marker inserted BETWEEN items. Carries no event of its own.
  | 'day'

export type GalleryLayout = 'grid' | 'stack' | 'strip'

export interface TimelineItem {
  event: MatrixEvent
  kind: TimelineItemKind
  id: string
  // kind 'gallery' only: cells sized to the batch's declared count, with images
  // placed by their net.41chan.gallery.index. null = a slot whose image hasn't
  // arrived (pending, failed, or interleaved elsewhere in the timeline).
  cells?: (MatrixEvent | null)[]
  // kind 'gallery' only: the sender's chosen layout (defaults to 'grid').
  layout?: GalleryLayout

  // --- S1 relations read layer ---
  // Effective content with the winning m.replace applied. Renderers must read
  // THIS, never event.getContent(), so an edit shows without depending on
  // whether the sdk happened to aggregate the replacement.
  content: IContent
  // Set when an edit was applied; carries the edit's timestamp for the marker.
  editedTs?: number
  // Aggregated m.annotation reactions, in first-seen key order. Absent when
  // the event has none, so the footer renders nothing.
  reactions?: ReactionTally[]
  // The event a NEW reaction is sent to, when that is not `id`. A gallery's
  // row is keyed by whichever of its images the window met first, which is
  // not a fixed thing to annotate; it reacts to its first image, the one that
  // carries the caption (launch-polish L27).
  reactTo?: string
  // A user-authored reply target (thread fallbacks are excluded). `event` is
  // null when the target is outside the loaded window.
  replyTo?: ReplyRef

  // --- W6 layout ---
  // False when this message continues a run from the same sender, so the Row
  // hides the pillbox. Every other decoration (action bar, reactions,
  // receipts, edited marker, reply pill) is unaffected -- grouping collapses
  // the HEADER, never the footer.
  showHeader?: boolean
  // False when a later message continues this run: the avatar "speaks" the
  // run's NEWEST line and moves down as the run grows, so only the last line
  // carries it and its bubble's arrow (launch-polish L12). Absent on day and
  // membership rows, which are not in runs.
  runTail?: boolean
  // The id of the run's first message, which carries the name. Lets the row
  // that takes the avatar over find the one that had it.
  runHead?: string
  // kind 'day' only: the timestamp the separator labels.
  dayTs?: number
}

// How long a gap breaks a same-sender run. Beyond this, two messages are
// separate thoughts even from one person, and collapsing them reads as one.
const GROUP_WINDOW_MS = 5 * 60 * 1000

function sameDay(a: number, b: number): boolean {
  const da = new Date(a)
  const db = new Date(b)
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  )
}

// Insert day separators and mark same-sender continuations.
//
// A SECOND pass over the folded items rather than logic inside the fold: the
// fold decides what exists, this decides how it is laid out, and keeping them
// apart is why every Wave 2 decoration survives grouping untouched.
export function applyLayout(items: TimelineItem[]): TimelineItem[] {
  const out: TimelineItem[] = []
  // The last item, for the day boundary.
  let prev: TimelineItem | null = null
  // The last item a run can continue FROM, which is not the same thing: a
  // membership row has no sender pill, so it can neither continue a run nor
  // anchor one. Were it allowed to anchor, a message following a join from the
  // same person would hide its pill and appear to belong to the join line.
  let anchor: TimelineItem | null = null

  for (const item of items) {
    const ts = item.event.getTs()

    if (!prev || !sameDay(prev.event.getTs(), ts)) {
      out.push({
        event: item.event,
        kind: 'day',
        // Distinct from any event id, and stable across rebuilds.
        id: `day-${new Date(ts).toDateString()}`,
        content: {},
        dayTs: ts,
      })
      // A day break always starts a new run, whoever sent it.
      out.push({ ...item, showHeader: true })
      prev = item
      anchor = item.kind === 'member' ? null : item
      continue
    }

    if (item.kind === 'member') {
      out.push({ ...item, showHeader: true })
      prev = item
      anchor = null
      continue
    }

    const continues =
      !!anchor &&
      anchor.event.getSender() === item.event.getSender() &&
      ts - anchor.event.getTs() < GROUP_WINDOW_MS &&
      // A reply opens a new thought: hiding the sender above a reply pill
      // reads as the pill belonging to the message before it.
      !item.replyTo &&
      anchor.kind !== 'day'

    out.push({ ...item, showHeader: !continues })
    prev = item
    anchor = item
  }

  // Which line of each run the avatar sits on: the newest. A run only ever
  // continues from the item directly before it (a day break or a membership
  // row ends it), so a line is the tail unless the very next item continues.
  let head: string | undefined
  for (let i = 0; i < out.length; i++) {
    const it = out[i]
    if (it.kind === 'day' || it.kind === 'member') continue
    if (it.showHeader !== false) head = it.id
    const next = out[i + 1]
    it.runTail = !(next && next.kind !== 'day' && next.kind !== 'member' && next.showHeader === false)
    it.runHead = head
  }

  return out
}

export interface ToItemsOptions {
  // Needed to mark own reactions and to find the annotation to redact when
  // toggling one off.
  myUserId?: string | null
  // W4.4 -- senders whose events are hidden. The server stops sending an
  // ignored user's events, but NOT retroactively: anything already in a loaded
  // timeline stays, so the renderer has to filter too.
  ignoredUsers?: readonly string[]
  // Show the events that exist so the room works rather than to be read
  // (isSystemEvent). Off by default: they render as a literal `[type]` row that
  // costs height and splits a cluster, and nobody has ever wanted to see one.
  showSystemEvents?: boolean
  // room.relations. Without it a reaction or edit fetched by scrollback before
  // its target is lost from view for good (relations.ts, strandedRelations).
  relations?: RelationSource | null
  // Media ids of the pictures this reader is not shown (hiddenMedia.ts): the
  // booru withholds the post and its pop has finished, or the person's own
  // booru blocklist hides it. Their messages leave the room as an ignored
  // sender's do.
  withheld?: ReadonlySet<string>
}

function classify(ev: MatrixEvent): TimelineItemKind {
  if (ev.isRedacted()) return 'redacted'
  // ONLY events we could not decrypt render as the padlock.
  //
  // The obvious test is wrong, and was wrong here until E5. `isEncrypted()`
  // reads the WIRE type, so it stays true forever after a SUCCESSFUL
  // decryption -- meaning every decrypted message would have kept rendering as
  // "Encrypted", with the SDK insisting decryption worked. `getType()` is the
  // opposite: it returns the CLEAR type once decrypted, so it stops saying
  // `m.room.encrypted` at exactly the right moment.
  //
  // So: a decryption failure is a padlock; an event still in flight is a
  // padlock; a decrypted event is simply its own kind.
  if (ev.isDecryptionFailure() || ev.isBeingDecrypted()) return 'encrypted'
  if (ev.getType() === 'm.room.encrypted') return 'encrypted'
  if (ev.getType() === 'm.room.message') return 'message'
  // Without this these fall through to the unknown-type branch and render as
  // the literal string `[m.room.member]`.
  if (ev.getType() === 'm.room.member') return 'member'
  return 'other'
}

interface GalleryTag {
  id: string
  index?: number
  count?: number
  layout?: GalleryLayout
}

// Parse the composer's batch hint off a gallery-tagged m.image, or null.
function galleryTag(ev: MatrixEvent): GalleryTag | null {
  if (ev.isRedacted()) return null
  if (ev.getType() !== 'm.room.message') return null
  const c = ev.getContent()
  if (c.msgtype !== 'm.image') return null
  const g = c['net.41chan.gallery']
  if (!g || typeof g !== 'object') return null
  const id = (g as { id?: unknown }).id
  if (typeof id !== 'string') return null
  const index = (g as { index?: unknown }).index
  const count = (g as { count?: unknown }).count
  const layout = (g as { layout?: unknown }).layout
  return {
    id,
    index: typeof index === 'number' ? index : undefined,
    count: typeof count === 'number' ? count : undefined,
    layout:
      layout === 'grid' || layout === 'stack' || layout === 'strip' ? layout : undefined,
  }
}

// A picture this reader is not shown: withheld or blocked (hiddenMedia.ts).
function isWithheld(ev: MatrixEvent, opts: ToItemsOptions): boolean {
  if (!opts.withheld?.size) return false
  // An m.image by its mxc; a booru-referenced picture by its address (booruRef.ts).
  const mxc = pictureMxcOf(ev.getContent())
  const mediaId = mxc ? parseMxc(mxc)?.mediaId : undefined
  return !!mediaId && opts.withheld.has(mediaId)
}

/**
 * Would this event, on its own, produce a row?
 *
 * ONE RULE, TWO CALLERS. toItems uses it to decide what to draw, and
 * scrollback uses it to decide whether a page it just fetched put anything on
 * screen. Scrollback used to answer that by rebuilding the whole item list once
 * per page, which is O(n) inside an O(pages) loop -- around half a million
 * event visits per click at a 10000-event budget. Asking per event instead
 * makes the walk linear in what it actually fetched.
 *
 * WHAT IT DOES NOT KNOW: gallery folding. toItems can absorb an image into a
 * gallery that is already on screen, producing no new row; this returns true
 * for it. That makes the predicate OPTIMISTIC -- scrollback may stop one page
 * early in that case, never late -- and the authoritative list is still
 * whatever toItems builds afterwards.
 */
export function rendersAsItem(ev: MatrixEvent, opts: ToItemsOptions = {}): boolean {
  if (!ev.getId()) return false
  // Dropped before anything else looks at it, so a hidden system event cannot
  // break a sender cluster in two or strand a day separator above nothing.
  if (!opts.showSystemEvents && isSystemEvent(ev.getType())) return false
  // The SDK keeps every redaction in the live timeline. What it removed shows
  // as its own "(message deleted)" row; the redaction itself is never one, or
  // it draws as a literal `[m.room.redaction]` beside it -- and position-prune
  // (synapse-deploy) redacts about 90 old positions per room on its first run.
  // Not a system event: showing those must not bring these back.
  if (ev.getType() === 'm.room.redaction') return false
  // Edits and reactions modify another event; they are never rows of their
  // own. Without this they render as duplicate messages and `[m.reaction]`
  // junk -- which is exactly what the client does today.
  if (isRelationOnlyEvent(ev)) return false
  // Filtered here rather than in the renderer so an ignored sender leaves no
  // gap, no "message hidden" row, and no reaction or receipt behind.
  if (opts.ignoredUsers?.length && opts.ignoredUsers.includes(ev.getSender() ?? '')) return false
  if (isWithheld(ev, opts)) return false
  // Spatial-mode presence/position events ride the timeline (so they work at
  // PL0) but are never chat -- keep them out of every message log.
  if (ev.getType().startsWith('net.41chan.spatial.')) return false
  // Chat interactions (a slap, a wave) are ephemeral animations played by the
  // overlay, not things anyone said. Without this they render as
  // `[net.41chan.interaction]` rows, and a lively room's history becomes
  // unreadable as conversation (D-in04).
  if (ev.getType() === INTERACTION_EVENT) return false
  // Bridge tag writes are STATE events, but state events also travel down the
  // timeline -- without this they render as `[net.41chan.media.tags]` junk
  // rows between messages. The tag store reads them from the same stream.
  if (ev.getType() === MEDIA_TAGS_EVENT) return false
  // A background is POSTED so the media gate can authorize it (the gate
  // authorizes media with a message behind it), but it is wallpaper, not
  // something someone said -- so it stays out of the chat log.
  if (isBackgroundPost(ev.getOriginalContent())) return false
  return true
}

export function toItems(events: MatrixEvent[], opts: ToItemsOptions = {}): TimelineItem[] {
  const out: TimelineItem[] = []
  const consumed = new Set<string>()
  const rel = buildRelationIndex(events, opts.myUserId, opts.relations)

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    const evId = ev.getId() ?? ''
    if (!evId || consumed.has(evId)) continue
    if (!rendersAsItem(ev, opts)) continue

    const tag = galleryTag(ev)
    if (tag) {
      // Gather every member of this batch across the whole window (not just the
      // consecutive run), so interleaved/out-of-order images still land in-grid.
      // A withheld picture leaves its gallery and takes its slot with it, so
      // the batch closes up rather than keeping a hole where it was.
      //
      // Same SENDER too: the id is whatever the sender wrote, so without this
      // anyone could fold a picture into someone else's gallery, and Delete
      // takes exactly what is shown as one (client/galleryDelete.ts).
      const batch = events.filter((e) => galleryTag(e)?.id === tag.id && e.getSender() === ev.getSender())
      const members = batch.filter((e) => !isWithheld(e, opts))
      // Each member's index moves down by the withheld pictures before it.
      const dropped = batch.filter((e) => isWithheld(e, opts)).map((e) => galleryTag(e)?.index)
      const slotOf = (m: MatrixEvent): number | undefined => {
        const mi = galleryTag(m)?.index
        return typeof mi === 'number' ? mi - dropped.filter((d) => typeof d === 'number' && d < mi).length : undefined
      }

      // Grid size = declared count less the withheld, expanded to fit any
      // present index / overflow.
      let size = tag.count && tag.count >= 1 ? tag.count - dropped.length : 0
      for (const m of members) {
        const mi = slotOf(m)
        if (typeof mi === 'number' && mi + 1 > size) size = mi + 1
      }
      if (members.length > size) size = members.length

      if (size >= 2) {
        for (const m of members) {
          const mid = m.getId()
          if (mid) consumed.add(mid)
        }
        const cells: (MatrixEvent | null)[] = new Array(size).fill(null)
        for (const m of members) {
          const mi = slotOf(m)
          let slot = typeof mi === 'number' ? mi : -1
          if (slot < 0 || slot >= size || cells[slot] !== null) {
            slot = cells.findIndex((c) => c === null) // fallback: first free slot
          }
          if (slot >= 0) cells[slot] = m
        }
        const gallery: TimelineItem = {
          event: ev,
          kind: 'gallery',
          id: evId,
          cells,
          layout: tag.layout ?? 'grid',
          content: ev.getOriginalContent(),
        }
        // A gallery is one post on screen and several events on the server,
        // each of which can be reacted to on its own -- this client used to
        // send to whichever the row was keyed by, other clients send to the
        // image they clicked. Its tallies are all of those together, and it
        // had none at all until L27 (operator, 2026-10-08: "emojis aren't
        // attaching to the correct post on a gallery, so they don't ever get
        // shown").
        const reactions = mergeReactions(cells.map((c) => rel.reactions.get(c?.getId() ?? '')))
        if (reactions.length > 0) gallery.reactions = reactions
        const anchor = cells.find((c) => c !== null)?.getId()
        if (anchor && anchor !== evId) gallery.reactTo = anchor
        out.push(gallery)
        continue
      }
    }

    const kind = classify(ev)
    const edit = rel.edits.get(evId)
    const item: TimelineItem = {
      event: ev,
      kind,
      id: evId,
      content: effectiveContent(ev, edit),
    }
    // A redacted event has no content left to decorate, and its reactions are
    // gone with it.
    if (kind !== 'redacted') {
      if (edit) item.editedTs = edit.ts
      const reactions = rel.reactions.get(evId)
      if (reactions && reactions.length > 0) item.reactions = reactions
      const replyTo = resolveReply(ev, rel.byId)
      if (replyTo) item.replyTo = replyTo
    }
    out.push(item)
  }

  return out
}

// Depth a freshly-opened room back-fills to (sync alone delivers ~20).
const INITIAL_SCROLLBACK = 60

// One "Load older" click asks for PAGE_SIZE events at a time and will spend up
// to MAX_PAGES requests while nothing RENDERS.
//
// SIZED AGAINST A MEASUREMENT, not a guess. In the room this was reported
// from, runs of consecutive never-drawn events average 14.7 and the longest is
// 727 -- 718 consecutive media-tag events written by the bridge in one 61
// minute batch. A 400-event budget could not cross that block, which is why
// the first sizing still stalled. 10 x 100 crosses it with room to spare.
//
// It is still a budget, and a bigger batch will still beat it. That is why
// running out is REPORTED rather than silent: the token has advanced, so
// clicking again resumes where this left off, and `skipped` lets the button
// say so instead of flicking to Loading and back with nothing to show.
const PAGE_SIZE = 100
const MAX_PAGES = 10

// Live timeline for a room: current events, live appends, and scrollback.
export function useTimeline(client: MatrixClient | null, room: Room | null) {
  const [items, setItems] = useState<TimelineItem[]>([])
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [atStart, setAtStart] = useState(false)
  // How many events the last click walked past without rendering anything.
  // Zero whenever the click produced something, so the UI only mentions it
  // when it is the reason the screen did not change.
  const [skipped, setSkipped] = useState(0)
  const roomRef = useRef<Room | null>(null)
  // The oldest event the last rebuild put on screen: how far back a refill
  // after a gap must reach for every row the reader could see to return.
  // Written in refresh and by a refill that lands (callbacks), never read
  // during render (G-tc01).
  const anchorRef = useRef<string | null>(null)
  // The room's refill after a gap, for loadOlder and Try again to reach.
  const runnerRef = useRef<RefillRunner | null>(null)
  // A refill failed: the view on screen is the one from before the gap.
  const [refillFailed, setRefillFailed] = useState(false)
  // Read here rather than inside refresh: it is the reason to rebuild, so it
  // belongs in the dependency list and not in a closure that never sees it
  // change.
  const showSystemEvents = useShowSystemEvents()

  // What the timeline would render right now, before layout.
  //
  // Extracted from refresh so scrollback can ask "did that page actually put
  // anything on screen?" -- a question the timeline's event count cannot
  // answer, because most of what this room stores is never rendered.
  const itemOpts = useCallback(
    (): ToItemsOptions => ({
      showSystemEvents,
      myUserId: client?.getUserId() ?? null,
      ignoredUsers: client ? getIgnoredUsers(client) : undefined,
      withheld: hiddenMedia(),
    }),
    [client, showSystemEvents],
  )

  const itemsOf = useCallback(
    (events: MatrixEvent[]) => (room ? toItems(events, { ...itemOpts(), relations: room.relations }) : []),
    [room, itemOpts],
  )
  const buildItems = useCallback(() => (room ? itemsOf(room.getLiveTimeline().getEvents()) : []), [room, itemsOf])

  // Rebuild the item list from the room's current live timeline.
  const refresh = useCallback(() => {
    anchorRef.current = room ? oldestSent(room.getLiveTimeline().getEvents()) : null
    setItems(applyLayout(buildItems()))
  }, [room, buildItems])

  useEffect(() => {
    roomRef.current = room
    let cancelled = false
    // Relation traffic is bursty -- a single message can draw a dozen
    // reactions inside one sync. Coalesce a burst into ONE rebuild on the next
    // macrotask instead of rebuilding the whole window per event. Driven from
    // handlers and timeouts only, so no setState lands in an effect body
    // (G-tc01).
    let pending: ReturnType<typeof setTimeout> | null = null
    // While a refill after a gap runs, the live timeline is the fresh, short
    // one; rebuilding from it would collapse the view to the last message and
    // lose the reader's place. The view on screen stays until the refill
    // lands, then is rebuilt from the timeline that run refilled, which in a
    // flood is often no longer the live one (timelineGap.refillPinned): every
    // run that lands rebuilds, so a flood cannot hold the view. A refill that
    // fails keeps it too, says
    // so, and is tried again (Try again, the next live event, the browser
    // coming back online): an empty room is never shown as the whole room.
    //
    // What is deleted while the old view is held is marked on it directly:
    // the deleted event is no longer in any timeline the room keeps, so the
    // SDK's Redaction event does not fire for it (timelineGap.markDeleted),
    // and on a rebuild from a timeline the room has dropped
    // (timelineGap.settledView).
    const gone = new Set<string>()
    const runner = createRefillRunner({
      run: () => {
        if (!client || !room) return Promise.reject(new Error('timeline: refill with no room'))
        const main = room.getUnfilteredTimelineSet()
        return refillPinned({
          live: () => room.getLiveTimeline(),
          page: pagerFor(main, (tl, limit) => client.paginateEventTimeline(tl, { backwards: true, limit })),
          // Refetched events are new objects, still ciphertext. While this
          // waits the runner is busy, so no refresh rebuilds from them and
          // the decrypted view stays on screen.
          decrypt: (ev) => client.decryptEventIfNeeded(ev),
          anchor: anchorRef.current,
          floor: INITIAL_SCROLLBACK,
          cap: REFILL_CAP,
          pageSize: PAGE_SIZE,
          maxPages: REFILL_MAX_PAGES,
          decryptMs: REFILL_DECRYPT_MS,
        })
      },
      onSettled: (out) => {
        if (cancelled || !room) return
        if (out.ok) {
          const view = settledView({
            timeline: out.result.timeline,
            live: room.getLiveTimeline(),
            gone,
            build: (events) => applyLayout(itemsOf(events)),
            cellId: (cell: MatrixEvent) => cell.getId(),
          })
          anchorRef.current = view.anchor
          setItems(view.items)
          setRefillFailed(false)
          if (out.result.reachedStart) setAtStart(true)
        } else {
          reportIgnored('timeline: refill after a gap', out.error)
          setRefillFailed(true)
        }
      },
    })
    const scheduleRefresh = () => {
      if (pending !== null) return
      pending = setTimeout(() => {
        pending = null
        if (!cancelled && !runner.busy()) refresh()
      }, 0)
    }
    // Reset the view for the new room off the effect body (a microtask, so it's
    // not a synchronous setState-in-effect but still lands the same frame).
    queueMicrotask(() => {
      if (cancelled) return
      refresh()
      setAtStart(false)
      setRefillFailed(false)
    })
    if (!client || !room) return
    runnerRef.current = runner

    // Deepen a shallow initial view once per room open, so a fresh room
    // shows real history without the user clicking for it.
    //
    // NOT client.scrollback(). See loadOlder: under sliding sync that call
    // returns without fetching anything, so this deepening has been silently
    // doing nothing and every room has shown only its sync window.
    if (room.getLiveTimeline().getEvents().length < INITIAL_SCROLLBACK) {
      client
        .paginateEventTimeline(room.getLiveTimeline(), {
          backwards: true,
          limit: INITIAL_SCROLLBACK,
        })
        .then(() => {
          if (!cancelled && !runner.busy()) refresh()
        })
        .catch((err) => reportIgnored('timeline: initial scrollback', err))
    }

    // Fire on any timeline change in THIS room (new messages, etc.).
    const onTimeline = (ev: MatrixEvent, evRoom: Room | undefined) => {
      if (evRoom?.roomId !== roomRef.current?.roomId) return
      if (runner.busy() && ev.isRedaction()) {
        const target = ev.event.redacts ?? ev.getContent().redacts
        if (typeof target === 'string') {
          gone.add(target)
          setItems((prev) => markDeleted(prev, gone, (cell: MatrixEvent) => cell.getId()))
        }
      }
      if (runner.failed()) runner.retry()
      scheduleRefresh()
    }
    // A redaction removes a message OR takes back a reaction. Both change what
    // toItems produces, and neither necessarily emits a Timeline event.
    const onRedaction = (_ev: MatrixEvent, evRoom: Room | undefined) => {
      if (evRoom?.roomId === roomRef.current?.roomId) scheduleRefresh()
    }
    // Local echo -> real event: the event id changes, which is exactly the id
    // our own-reaction toggle needs to redact by.
    const onLocalEcho = (_ev: MatrixEvent, evRoom: Room | undefined) => {
      if (evRoom?.roomId === roomRef.current?.roomId) scheduleRefresh()
    }
    // A gappy sync swaps the live timeline object out from under us; without
    // this the view keeps rendering a timeline the room no longer owns.
    //
    // It also invalidates any conclusion we had reached about reaching the
    // start: atStart was decided against a timeline this room no longer has,
    // and the replacement carries its own pagination token. Keeping the old
    // verdict would leave scrollback switched off over history that is once
    // again reachable. setState from a handler is fine; only an effect body
    // is not (G-tc01).
    //
    // A reset of the room's main timeline is usually a burst that joined
    // nothing loaded (timelineGap.ts): the fresh timeline holds the newest
    // event or two. It is refilled back to the oldest event the reader had,
    // up to a cap, before the view is rebuilt; bursts during a refill share it.
    const onReset = (evRoom: Room | undefined, set?: EventTimelineSet) => {
      if (!evRoom || evRoom.roomId !== roomRef.current?.roomId) return
      setAtStart(false)
      if (set && set !== evRoom.getUnfilteredTimelineSet()) {
        scheduleRefresh()
        return
      }
      runner.gap()
    }
    // DECRYPTION FINISHING IS A TIMELINE CHANGE, and it is the only one that
    // arrives without a Timeline event.
    //
    // An encrypted message enters the timeline as ciphertext and is decrypted
    // asynchronously afterwards. RoomEvent.Timeline fired for the ciphertext,
    // if it fired at all; nothing fires again when the plaintext lands. Without
    // this listener the view keeps whatever it built at ciphertext time --
    // which is how a room could hold the other party's messages and show
    // nothing at all, with no padlock either, measured on production
    // 2026-09-09. It is also why a reload "fixed" it: a fresh load builds the
    // list from events that are already decrypted.
    //
    // Nothing in this codebase listened for it, which for a client whose whole
    // campaign is encrypted DMs is the gap that mattered most.
    const onDecrypted = (ev: MatrixEvent) => {
      if (ev.getRoomId() === roomRef.current?.roomId) scheduleRefresh()
    }
    // The ignore list is account data; changing it must repaint immediately
    // rather than waiting for the next message.
    const onAccountData = () => scheduleRefresh()
    client.on(MatrixEventEvent.Decrypted, onDecrypted)
    client.on(ClientEvent.AccountData, onAccountData)
    client.on(RoomEvent.Timeline, onTimeline)
    client.on(RoomEvent.Redaction, onRedaction)
    client.on(RoomEvent.LocalEchoUpdated, onLocalEcho)
    client.on(RoomEvent.TimelineReset, onReset)
    // A picture's pop finished, or the person's blocklist now hides or shows
    // one: its message leaves or returns (hiddenMedia.ts).
    const offWithheld = onHiddenChanged(scheduleRefresh)
    const onOnline = () => {
      if (runner.failed()) runner.retry()
    }
    window.addEventListener('online', onOnline)
    return () => {
      cancelled = true
      runner.dispose()
      runnerRef.current = null
      window.removeEventListener('online', onOnline)
      if (pending !== null) clearTimeout(pending)
      offWithheld()
      client.off(MatrixEventEvent.Decrypted, onDecrypted)
      client.off(ClientEvent.AccountData, onAccountData)
      client.off(RoomEvent.Timeline, onTimeline)
      client.off(RoomEvent.Redaction, onRedaction)
      client.off(RoomEvent.LocalEchoUpdated, onLocalEcho)
      client.off(RoomEvent.TimelineReset, onReset)
    }
  }, [client, room, refresh, itemsOf])

  // Load a page of older events (scrollback). Resolves when done.
  const loadOlder = useCallback(async () => {
    if (!client || !room || loadingOlder || atStart) return
    // The view on screen is held for a refill: paging now would rebuild it
    // from the short fresh timeline. A failed refill is what to try instead.
    const held = runnerRef.current
    if (held?.busy()) {
      if (held.failed()) held.retry()
      return
    }
    setLoadingOlder(true)
    try {
      // NOT client.scrollback(). It reads room.oldState.paginationToken, which
      // is a field on RoomState that only the legacy /sync path maintains.
      // This client runs SLIDING SYNC, which sets the backward token on the
      // TIMELINE instead:
      //
      //   room.getLiveTimeline().setPaginationToken(prev_batch, BACKWARDS)
      //
      // RoomState.paginationToken therefore stays at its initial null, and
      // scrollback()'s first guard -- `if (paginationToken === null) return
      // Promise.resolve(room) // already at the start` -- returned without
      // ever issuing a request. Scrollback has never fetched a page in this
      // client, for any room.
      //
      // paginateEventTimeline reads the token off the timeline, which is the
      // one sliding sync actually sets, and resolves false only when the
      // server says the timeline has ended.
      const timeline = room.getLiveTimeline()
      // COUNT WHAT WOULD BE RENDERED, not what arrived.
      //
      // A page can grow the timeline and put nothing on screen, and in these
      // rooms that is the normal case rather than the exception. Most of what
      // a busy room stores is never rendered: media tags, spatial positions
      // and the rest of the net.41chan.* family are all system events, and one
      // measured room is 69% of them -- 1342 media tags and 589 positions
      // against 785 messages. They also arrive in bursts, so a whole page of
      // 30 routinely contains not one visible item.
      //
      // Counting timeline events therefore exits after a page that changed
      // nothing the user can see: the button flicks to Loading and back, which
      // is exactly the reported symptom. Thread replies do the same thing for
      // a different reason -- the SDK partitions them into their own timelines
      // -- so both faults have the same correct answer: keep paging until
      // something RENDERS.
      //
      // Bounded, so one click can never walk the whole room.
      const opts = itemOpts()
      const eventsBefore = timeline.getEvents().length
      let seen = eventsBefore
      let landed = 0
      let more = true
      let pages = 0
      while (more && pages < MAX_PAGES && landed === 0) {
        more = await client.paginateEventTimeline(timeline, { backwards: true, limit: PAGE_SIZE })
        pages += 1
        // Backwards pagination PREPENDS, so whatever is new sits at the front.
        // Only the new slice is examined, which is what keeps this linear in
        // what was fetched rather than quadratic in the whole timeline.
        const events = timeline.getEvents()
        for (let i = 0; i < events.length - seen; i++) {
          if (rendersAsItem(events[i], opts)) landed += 1
        }
        seen = events.length
      }
      refresh()
      // Nothing rendered and the room has not ended: the budget ran out inside
      // a long run of never-drawn events. Say how far it got, so a click that
      // changed nothing on screen still shows it did something.
      setSkipped(landed === 0 && more ? seen - eventsBefore : 0)
      if (!more) setAtStart(true)
    } finally {
      setLoadingOlder(false)
    }
  }, [client, room, loadingOlder, atStart, refresh, itemOpts])

  const retryRefill = useCallback(() => {
    runnerRef.current?.retry()
  }, [])

  return { items, loadOlder, loadingOlder, atStart, skipped, refillFailed, retryRefill }
}
