import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { parseMxc } from '../client/media'
import { booruPostUrl, booruTagUrl } from '../client/booruUrl'
import { isHypeTag } from '../client/hypeTags'
import { useTagDiff, tagKey, type TagPhase } from '../client/useTagDiff'
import { firstOrder, nextOrder, LIVE_WAIT_MS, type PanelOrder, type PanelSlot } from '../client/tagPanelOrder'
import { planTagPages } from './tagPages'
import '../mediatags.css'
import { editBooruTags, refreshBooruTags, useMediaTagLine } from '../client/useMediaTags'
import { lineOnScreen } from '../client/onScreenMedia'
import type { TagLineView } from '../client/tagAsks'
import { parseTagInput } from '../client/booruLive'
import { splitForBubble } from '../client/tagBubble'
import { useOnScreen } from './useOnScreen'
import { sortTags, type MediaRating, type MediaTag } from '../client/mediaTags'
import { useMediaTagPrefs } from './mediaTagSettings'
import { AnchoredPopup } from './AnchoredPopup'

// ---------------------------------------------------------------------------
// The tag display. ONE component attaches to every image surface; `variant`
// picks the density, because a 52px thread-card cover cannot carry what a
// chat image can:
//
//   'bubble'  a line UNDER the image, its top-left on the image's bottom-left:
//             the creator tag always, the character tag whenever there is
//             one, and an "expose tags" control that unfurls the rest to the
//             right as a popup over the page (launch-polish L5; the split is
//             client/tagBubble.ts). Chat images, the thread view, the DM
//             dock and the lightbox.
//   'chip'    a count badge only, overlaid bottom-left (gallery cells, thread
//             cards, canvas cards) -- click unfurls the same popup.
//
// WHY UNDER, AND WHY A POPUP. The tags used to stand BESIDE the picture as an
// out-of-flow column panel that reserved its width with a measured margin. In
// anything narrower than about 780px -- the thread view, a chat squeezed by
// the thread list -- the row shrank below the picture, `left: 100%` landed
// inside it, and the panel was painted over the image (measured: the panel
// started 8px inside the picture's left edge in a 380px thread view). In the
// lightbox the same rule put the panel entirely off-screen. A line under the
// picture cannot collide with it, and the full list lives in a popup that the
// panel's clipping cannot reach.
//
// Visibility is global-default + per-image pin (mediaTagSettings). Hiding an
// image's tags pins THAT image hidden; it does not change the global.
// ---------------------------------------------------------------------------

export interface MediaTagsProps {
  mxc: string | undefined
  // Enables the on-demand state fetch, so tags resolve for images whose tag
  // event is outside the loaded timeline. Pass it wherever it is known.
  roomId?: string
  variant?: 'bubble' | 'chip'
  onTagClick?: (tag: MediaTag) => void
}

export function MediaTags({ mxc, roomId, variant = 'bubble', onTagClick }: MediaTagsProps) {
  const line = useMediaTagLine(mxc, roomId)
  const set = line.set
  const prefs = useMediaTagPrefs()
  const mediaId = mxc ? parseMxc(mxc)?.mediaId : undefined
  const visible = prefs.visibleFor(mediaId)
  // SORTED ONCE PER SET, NOT ONCE PER RENDER. A bare `sortTags(set.tags)`
  // handed useTagDiff a brand-new array every render -- a new identity for the
  // same tags -- and its effect keys on that identity, which is what stopped
  // the hype pill bouncing (2026-09-20). Hoisted above the early returns
  // because a hook cannot run conditionally; `set.tags` is replaced only by a
  // real store write, so this recomputes exactly when the tags change.
  const tags = useMemo(() => sortTags(set?.tags ?? []), [set?.tags])

  // Nothing to show yet, or nothing at all. A chip says nothing (a "0" badge
  // on every picture is worse than silence). The bubble's line is ALWAYS
  // there -- the tagspace is pre-assigned (operator, 2026-10-05) -- so tags
  // arriving fill a line that already exists and move nothing, and the line
  // says which it is: loading, no tags, or could not load (tagAsks.ts).
  //
  // A set with NO TAGS BUT A POST ID is not nothing: it is the pointer, and the
  // bubble is what triggers the live read that fills it. Returning null there
  // would be a deadlock -- no bubble, so no read, so no tags, so no bubble.
  // A chip with a post id but no tags yet mounts too, as an empty slot that
  // asks for them when on screen and shows no badge until they come: a "0"
  // badge on every picture is worse than silence. It used to return nothing
  // here, which was the same deadlock for chips -- no chip, so no read -- and
  // a thread card whose picture had not been drawn in the chat never showed
  // its tags at all (Developer 2026-12-12, #1344: "the small count chips on
  // threads actually don't function").
  const empty = !set || (set.tags.length === 0 && set.postId === undefined)
  if (empty) {
    if (variant !== 'bubble') return null
    // A set that exists but holds nothing to show is an answer: no tags.
    return <TagLineNote view={set ? 'none' : line.view} reason={line.reason} retry={line.retry} />
  }

  // live: the booru's own answer has landed (only the live read sets
  // tagString); until then the panel shows Matrix's copy and says so.
  const meta: TagMeta = { rating: set.rating, postId: set.postId, updatedBy: set.updatedBy, live: set.tagString !== undefined }
  const hide = () => prefs.setOverride(mediaId ?? '', 'hide')
  const show = () => prefs.setOverride(mediaId ?? '', 'show')

  if (variant === 'chip') {
    return (
      <TagChip
        tags={tags}
        mediaId={mediaId}
        meta={meta}
        onTagClick={onTagClick}
        onReveal={visible ? undefined : show}
      />
    )
  }

  return (
    <TagBubble
      tags={tags}
      mediaId={mediaId}
      meta={meta}
      onTagClick={onTagClick}
      hidden={!visible}
      onHide={hide}
      onShow={show}
    />
  )
}

// The line under the picture before it has tags to show. Same box as the
// line with tags (.mtags-bubble's fixed height), so the change between them
// moves nothing. Words, not a spinner: an infinite animation costs a core at
// idle (cssAnimations.check.ts), and a word says which state it is.
function TagLineNote({ view, reason, retry }: { view: TagLineView; reason?: string; retry?: () => void }) {
  if (view === 'loading') {
    return (
      <div className="mtags-bubble" role="status">
        <span className="mtags-note mtags-note--loading">loading tags</span>
      </div>
    )
  }
  if (view === 'none') {
    return (
      <div className="mtags-bubble">
        <span className="mtags-note" title="No tags have been recorded for this image.">no tags</span>
      </div>
    )
  }
  if (view === 'failed') {
    return (
      <div className="mtags-bubble">
        <button
          type="button"
          className="mtags-note mtags-note--failed"
          onClick={retry}
          title={`The homeserver did not say whether this image has tags${reason ? ` (${reason})` : ''}. Click to ask again.`}
        >
          tags did not load {'\u00b7'} retry
        </button>
      </div>
    )
  }
  // 'blank': no room to ask in and no set -- no answer to give, so the line
  // holds its place and says nothing rather than claim to be loading forever.
  return <div className="mtags-bubble" aria-hidden="true" />
}

// The line under the picture.
//
// ONE LINE, RESERVED FROM THE MOMENT THE SET EXISTS. The live read is what
// turns Matrix's flat list into categories, so the creator and character pills
// usually arrive a moment after the line does; they fill a line that is
// already there instead of pushing the conversation down (no-forced-reflow).
// The line never wraps, and never makes the picture's column wider: pills
// shrink and ellipsize, and the control stays whole.
function TagBubble({
  tags,
  mediaId,
  meta,
  onTagClick,
  hidden,
  onHide,
  onShow,
}: {
  tags: MediaTag[]
  mediaId?: string
  meta: TagMeta
  onTagClick?: (tag: MediaTag) => void
  hidden: boolean
  onHide: () => void
  onShow: () => void
}) {
  // Diffed ONCE for the whole list and split after, so a tag the live read
  // recategorises from general to character pops out of the fold and into the
  // line as one change rather than two unrelated ones.
  const diffed = useTagDiff(tags)
  const { always, folded } = splitForBubble(diffed, (d) => d.tag.category)
  const foldedCount = folded.filter((d) => d.phase !== 'leaving').length

  // Scrolled into view -> read this image's CURRENT tags from the booru, which
  // is the only copy that is definitely right, and the only place the creator
  // and character categories come from. refreshBooruTags is idempotent -- it
  // refuses a duplicate read and a repeat inside its TTL.
  // Counted on screen while it is, so leaving the booru view or coming back
  // to the window asks about it again even though it never scrolled
  // (onScreenMedia.ts: a thread panel stays put while the post is jailed).
  const { ref: lineRef, onScreen } = useOnScreen<HTMLDivElement>()
  useEffect(() => {
    if (!onScreen || !mediaId) return
    refreshBooruTags(mediaId)
    return lineOnScreen(mediaId)
  }, [onScreen, mediaId])

  const [open, setOpen] = useState(false)
  const exposeRef = useRef<HTMLButtonElement>(null)
  const popId = useId()
  // The booru's refusal of an edit lives HERE, on the line, not in the popup:
  // the popup can close while an edit is still on its way, and a refusal that
  // lands on an unmounted panel is a failure nobody is told about (G-tc05).
  const [editError, setEditError] = useState<string | null>(null)

  // Hidden for this image (or globally): the line keeps its place and offers
  // the way back, so hiding is never a dead end and never moves the row.
  if (hidden) {
    return (
      <div className="mtags-bubble" ref={lineRef}>
        <button type="button" className="mtags-expose" onClick={onShow} title="Show tags for this image">
          <span className="mtags-chip-glyph" aria-hidden="true">{'\u{1F3F7}'}</span> {tags.length}
        </button>
      </div>
    )
  }

  return (
    <div className="mtags-bubble" ref={lineRef}>
      {/* FIRST in the line (board post 3841): the creator and character tags
          arrive with the booru's answer, and before them in the line they
          pushed the control about 260 px sideways under the pointer. Here
          nothing can come before it. */}
      <button
        ref={exposeRef}
        type="button"
        className="mtags-expose"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        data-error={editError ? 'true' : undefined}
        title={
          editError
            ? `The booru refused the last edit: ${editError}`
            : foldedCount > 0
              ? `Show all ${tags.length} tags`
              : 'Tag details'
        }
        onClick={() => setOpen((v) => !v)}
      >
        {/* Two parts, so under a narrow picture the words give way before the
            count does. */}
        <span className="mtags-expose-label">expose tags</span>
        {foldedCount > 0 && <span className="mtags-expose-n">({foldedCount})</span>}
      </button>
      {always.map((d) => (
        <TagPill key={tagKey(d.tag)} tag={d.tag} phase={d.phase} onTagClick={onTagClick} />
      ))}
      {open && (
        <AnchoredPopup anchorRef={exposeRef} onClose={() => setOpen(false)} label="Tags" id={popId} hold>
          <TagPanel
            tags={tags}
            mediaId={mediaId}
            meta={meta}
            onTagClick={onTagClick}
            error={editError}
            onError={setEditError}
            onCollapse={() => setOpen(false)}
            onHide={() => {
              setOpen(false)
              onHide()
            }}
          />
        </AnchoredPopup>
      )}
    </div>
  )
}

// The whole tag set, as the popup's contents.
//
// It opens ON the control that summoned it, so its first item is the control's
// counterpart -- "collapse" sits where "expose tags" was, and the popup reads
// as that button unfurling rightward into the list rather than as a second
// window. Then the controls (rating, edit), then who made it and who is in it,
// then everything else, then the post and "hide".
//
// A DRAWN TAG DOES NOT MOVE (board post 3841). What a person is about to press
// in this popup is a tag, so the popup draws ONE order per opening and keeps
// it (client/tagPanelOrder.ts): the booru's answer may colour a tag in place,
// mark one gone in place, or add tags after the last; sorting into the creator
// shelf waits for the next opening. Which order is drawn is decided once:
// opened while the booru's answer is still out, the popup waits for it up to
// LIVE_WAIT_MS with a reading line in the room, and only if it is later than
// that draws Matrix's copy. Never both orders in one opening.
function TagPanel({
  tags,
  mediaId,
  meta,
  onTagClick,
  error,
  onError,
  onCollapse,
  onHide,
}: {
  tags: MediaTag[]
  mediaId?: string
  meta: TagMeta
  onTagClick?: (tag: MediaTag) => void
  // Owned by the line or chip that opened this, which outlives it.
  error: string | null
  onError: (message: string | null) => void
  onCollapse: () => void
  onHide?: () => void
}) {
  // Editing is OFF by default. The x on every pill is a destructive control
  // one pixel from a link people click all day, so it appears only once
  // somebody has said they are tagging.
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  // The booru's answer replaces the guess, so nothing here waits on the round
  // trip -- `busy` only dims the input, it does not gate the pill.
  const [busy, setBusy] = useState(false)

  // Only where there is a post to write to. Without one the booru has nothing
  // to edit, and a control that always fails is worse than no control.
  const canEdit = meta.postId !== undefined && !!mediaId
  // The booru's answer is still to come for a picture that has a post. A
  // picture with no post has nothing coming, and waits for nothing.
  const reading = meta.postId !== undefined && !meta.live

  // The wait. `late` turns on from a timer, never during render (G-tc01).
  const [late, setLate] = useState(false)
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), LIVE_WAIT_MS)
    return () => window.clearTimeout(t)
  }, [])

  // The one order of this opening. Drawn on the first render that is not
  // waiting, then only carried forward (nextOrder keeps every slot).
  const [order, setOrder] = useState<PanelOrder | null>(null)
  const waiting = order === null && reading && !late
  const { always, folded } = splitForBubble(tags, (t) => t.category)
  // While waiting, this is what would be drawn now: laid out unseen, so the
  // popup opens at the size it needs, and on a late answer it is exactly
  // what appears, where it was laid out.
  const shown = order === null ? firstOrder(always, folded, !!meta.live) : nextOrder(order, tags)
  if (!waiting && shown !== order) setOrder(shown)

  // Paging (board post 3841, the standing rule for panels): the tags between
  // the fixed head and foot are cut into pages of whole rows, as on the
  // devices page, never a scrolling area. Laid out from observers, whose
  // callbacks run after layout and before paint, so a page is never drawn
  // wrong first: the rows a page does not own are hidden and inert, and the
  // list is lifted so the page's first row is at the top (tagPages.ts).
  const bodyRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(0)
  const [pager, setPager] = useState({ label: '', hasPrev: false, hasNext: false })
  // After your own add, the page that has your tag: set by submit, read by
  // the layout once a new tag has arrived (the item count grew).
  const followEnd = useRef<number | null>(null)
  useLayoutEffect(() => {
    const body = bodyRef.current
    const box = pagesRef.current
    if (!body || !box) return
    const layout = () => {
      const items = Array.from(box.querySelectorAll<HTMLElement>('[data-pg]'))
      const boxes = items.map((el) => ({ top: el.offsetTop, bottom: el.offsetTop + el.offsetHeight, tag: el.dataset.pg === 't' }))
      const plan = planTagPages(boxes, body.clientHeight, page)
      if (followEnd.current !== null && items.length > followEnd.current) {
        followEnd.current = null
        if (plan.pages - 1 !== page) { setPage(plan.pages - 1); return }
      }
      if (plan.page !== page) { setPage(plan.page); return }
      box.style.transform = plan.shift ? `translateY(${-plan.shift}px)` : ''
      items.forEach((el, i) => {
        const off = plan.pageOf[i] !== plan.page
        el.inert = off
        if (off) el.setAttribute('data-off', '')
        else el.removeAttribute('data-off')
      })
      setPager((cur) =>
        cur.label === plan.label && cur.hasPrev === plan.hasPrev && cur.hasNext === plan.hasNext
          ? cur
          : { label: plan.label, hasPrev: plan.hasPrev, hasNext: plan.hasNext },
      )
    }
    const ro = new ResizeObserver(layout)
    ro.observe(body)
    ro.observe(box)
    const mo = new MutationObserver(layout)
    mo.observe(box, { childList: true, subtree: true, characterData: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [page])

  const run = (edit: { add?: string[]; remove?: string[] }) => {
    if (!mediaId) return
    onError(null)
    setBusy(true)
    editBooruTags(mediaId, edit)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false))
  }

  const submit = () => {
    const names = parseTagInput(draft)
    if (names.length === 0) return
    setDraft('')
    followEnd.current = pagesRef.current?.querySelectorAll('[data-pg]').length ?? null
    run({ add: names })
  }

  const pill = (s: PanelSlot) => (
    <TagPill
      key={s.tag.name}
      tag={s.tag}
      phase={s.added ? 'entering' : 'steady'}
      gone={s.gone}
      paged
      onTagClick={onTagClick}
      onRemove={editing && !s.gone ? () => run({ remove: [s.tag.name] }) : undefined}
    />
  )

  // The shelf's line when it has no pills: what it waits for, or that the
  // answer came after this opening was drawn and is sorted at the next.
  const shelfNote = shown.shelf.length === 0 && (reading || !shown.live)
    ? reading ? 'reading from the booru' : 'sorted when next opened'
    : null

  return (
    <div className="mtags-pop">
      <div className="mtags-head">
        <button type="button" className="mtags-expose is-open" aria-expanded="true" onClick={onCollapse}>
          collapse
        </button>
        {(meta.rating || reading) && <RatingBadge rating={meta.rating} by={meta.updatedBy} />}
        {canEdit && (
          <button
            type="button"
            className={'mtags-edit' + (editing ? ' is-on' : '')}
            onClick={() => {
              setEditing((v) => !v)
              onError(null)
            }}
            title={editing ? 'Stop editing tags' : 'Add or remove tags on the booru'}
            aria-pressed={editing}
          >
            {editing ? 'done' : 'edit tags'}
          </button>
        )}
      </div>
      {canEdit && editing && (
        <input
          className="mtags-add"
          value={draft}
          autoFocus
          disabled={busy}
          placeholder="add tags"
          aria-label="Add tags to this post"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setDraft('')
              setEditing(false)
            }
            // The timeline binds single keys; a tag being typed is not a shortcut.
            e.stopPropagation()
          }}
          onBlur={submit}
        />
      )}
      {error && (
        <div className="mtags-error" role="alert">
          {error}
        </div>
      )}
      {/* The tags, between a head and a foot that never move: the popup is
          held at the size it opened at (board post 3708), and this is the
          part that pages. While the popup waits for the booru, Matrix's tags
          are laid out here unseen and inert, so the popup opens at the size
          they need and, if the answer is late, they appear where they were
          laid out. */}
      <div className="mtags-body" ref={bodyRef}>
        <div className="mtags-pages" ref={pagesRef} data-waiting={waiting || undefined} inert={waiting || undefined}>
          {shelfNote !== null ? (
            <div className="mtags-shelf is-reading">
              <span className="mtags-reading" data-pg="r" role="status">{shelfNote}</span>
            </div>
          ) : (
            shown.shelf.length > 0 && <div className="mtags-shelf">{shown.shelf.map(pill)}</div>
          )}
          {shown.flow.length > 0 && <div className="mtags-flow">{shown.flow.map(pill)}</div>}
        </div>
      </div>
      <div className="mtags-foot">
        {meta.postId !== undefined && (
          <a
            className="mtags-id"
            href={booruPostUrl(meta.postId)}
            target="_blank"
            rel="noreferrer noopener"
            title="Open this post on the booru"
          >
            #{meta.postId}
          </a>
        )}
        {onHide && (
          <button type="button" className="mtags-ghost" onClick={onHide} title="Hide tags for this image">
            hide
          </button>
        )}
        <div className="mtags-pager" data-idle={waiting || pager.label === '' || undefined}>
          <button type="button" className="mtags-ghost" disabled={!pager.hasPrev} onClick={() => setPage((p) => p - 1)} aria-label="Previous tags">
            {'\u2039'}
          </button>
          <span aria-live="polite">{pager.label}</span>
          <button type="button" className="mtags-ghost" disabled={!pager.hasNext} onClick={() => setPage((p) => p + 1)} aria-label="Next tags">
            {'\u203a'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Where the pointer is, for every hyped pill at once. One passive listener;
// the pills read it on their own clock. -1 means "not over the page".
const pointer = { x: -1, y: -1 }
if (typeof document !== 'undefined') {
  document.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY }, { passive: true })
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) { pointer.x = -1; pointer.y = -1 } })
}

// Is the pointer over the element's LAYOUT box -- where it sits on the page,
// which a transform does not move? getBoundingClientRect would follow the
// tumble and answer "no" twice a turn; offsetLeft/offsetTop do not.
//
// offsetLeft/Top are measured inside the offsetParent's padding box and do not
// move when it scrolls, so its border and scroll are folded in: inside the tag
// popup, which scrolls, a hovered pill was otherwise judged "away" and wound
// down under the pointer.
function overLayoutBox(el: HTMLElement): boolean {
  const op = (el.offsetParent as HTMLElement | null) ?? document.body
  const pr = op.getBoundingClientRect()
  const l = pr.left + op.clientLeft + el.offsetLeft - op.scrollLeft
  const t = pr.top + op.clientTop + el.offsetTop - op.scrollTop
  const pad = 6
  return pointer.x >= l - pad && pointer.x <= l + el.offsetWidth + pad && pointer.y >= t - pad && pointer.y <= t + el.offsetHeight + pad
}

function hypeGraceMs(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).getPropertyValue('--mod-hype-grace')) || 800
}

// One tag.
//
// An ANCHOR, not a button: a tag is a place on the booru, so it has to be
// middle-clickable, copyable and openable in a new tab like any other link.
// onTagClick still runs for callers that want to intercept (the lightbox
// filters in place rather than navigating), and only then is the navigation
// suppressed.
function TagPill({
  tag,
  phase = 'steady',
  gone = false,
  paged = false,
  onTagClick,
  onRemove,
}: {
  tag: MediaTag
  phase?: TagPhase
  // The booru no longer has it, but this opening drew it: it stays in its
  // place, struck through and inert, until the popup closes (board post 3841).
  gone?: boolean
  // One item of the popup's paged list (tagPages.ts reads data-pg).
  paged?: boolean
  onTagClick?: (t: MediaTag) => void
  // Present only while the panel is in edit mode. Its absence is what keeps a
  // destructive control away from a link people click all day.
  onRemove?: () => void
}) {
  const hype = isHypeTag(tag.name)
  // A hyped pill's states, all classes -- never :hover, which a tumbling pill
  // leaves twice a turn, restarting the animation on every flicker. Spinning
  // goes on at pointer-enter and stays on; while it is on, a 100ms poll asks
  // whether the pointer is still over the pill's layout box, and only after
  // it has been away for the grace period does the wind-down start. Same
  // contract as the booru's post page.
  const [spin, setSpin] = useState<'idle' | 'spinning' | 'winding'>('idle')
  const ref = useRef<HTMLAnchorElement>(null)
  const timer = useRef<number | null>(null)
  useEffect(() => {
    if (spin !== 'spinning') return
    let away: number | null = null
    const grace = ref.current ? hypeGraceMs(ref.current) : 800
    const tick = () => {
      const el = ref.current
      if (!el || !el.isConnected) { setSpin('idle'); return }
      if (overLayoutBox(el)) away = null
      else if (away === null) away = performance.now()
      if (away !== null && performance.now() - away >= grace) { setSpin('winding'); return }
      timer.current = window.setTimeout(tick, 100)
    }
    tick()
    return () => { if (timer.current !== null) window.clearTimeout(timer.current) }
  }, [spin])
  // A leaving pill is already gone from the data and is on screen only long
  // enough to be seen going, so it must not be clickable on the way out.
  const leaving = phase === 'leaving'
  const dead = leaving || gone
  const pill = (
    <a
      className={
        // TWO AXES, AND THEY MUST NOT BORROW EACH OTHER'S COLOURS. Provenance
        // paints the pill -- who put the tag there is the question a reader
        // asks of a tag list -- and the category keeps the dot. That is the
        // same split Modulation makes on the booru's own post page, inverted
        // only in which axis got the larger surface, and it is why a general
        // tag here is no longer a blue pill: on the booru it is orange
        // because the autotagger supplied it.
        //
        // No provenance yet (the sidecar has no row, or it has not been read)
        // falls back to the category colour, which is exactly what shipped
        // before provenance existed.
        // The PILL is the category; the DOT is the lamp. Provenance used to
        // paint the pill (mod-pill--src-*) for one evening; the operator's
        // ruling of 2026-09-20 moved it to the dot as WHICH MODEL, and the
        // tint went back to category so each axis has one surface.
        `mod-pill mod-pill--cat-${tag.category}` +
        (hype ? ' mod-pill--hype' : '') +
        (hype && spin === 'spinning' ? ' is-spinning' : '') +
        (hype && spin === 'winding' ? ' is-spinning-down' : '') +
        (phase === 'entering' ? ' mod-pill--in' : '') +
        (leaving ? ' mod-pill--out' : '') +
        (gone ? ' mtags-gone' : '')
      }
      ref={ref}
      data-pg={paged && !(onRemove && !dead) ? 't' : undefined}
      onPointerEnter={hype ? () => setSpin('spinning') : undefined}
      onAnimationEnd={hype ? (e) => { if (e.animationName === 'mod-hype-spin-down') setSpin('idle') } : undefined}
      aria-hidden={dead ? 'true' : undefined}
      tabIndex={dead ? -1 : undefined}
      href={tag.url ?? booruTagUrl(tag.name)}
      target="_blank"
      rel="noreferrer noopener"
      title={tag.score !== undefined ? `${tag.category} - ${Math.round(tag.score * 100)}%` : tag.category}
      onClick={
        dead
          ? (e) => e.preventDefault()
          : onTagClick
            ? (e) => {
                e.preventDefault()
                onTagClick(tag)
              }
            : undefined
      }
    >
      <i className={'mod-pill-dot' + (tag.lamp ? ` mod-pill-dot--${tag.lamp}` : '')} />
      {/* Its own box, so a pill squeezed by the bubble under a narrow picture
          ellipsizes instead of being cut mid-letter. */}
      <span className="mod-pill-name">{tag.name}</span>
    </a>
  )

  // Not in edit mode: the pill IS the flex item, exactly as it was. Wrapping it
  // unconditionally would change every panel's layout to buy a control almost
  // nobody has open.
  //
  // A leaving pill gets no x either: it is already gone from the data and is on
  // screen only long enough to be seen going, so removing it again is a write
  // that would either do nothing or undo somebody else's.
  if (!onRemove || dead) return pill

  return (
    <span className="mtags-tagrow" data-pg={paged ? 't' : undefined}>
      {pill}
      <button
        type="button"
        className="mtags-x"
        onClick={onRemove}
        title={`Remove ${tag.name} from this post`}
        aria-label={`Remove tag ${tag.name}`}
      >
        {'\u00d7'}
      </button>
    </span>
  )
}

// What the popup says about the post besides its tags.
export interface TagMeta {
  /** The booru's live read has landed for this picture. */
  live?: boolean
  rating?: MediaRating
  postId?: number
  updatedBy?: string
}

// Content rating. Leads the strip because it is the one field a user may want
// to act on before looking closely; explicit/questionable carry a warm accent,
// general/sensitive stay quiet.
const RATING_LABEL: Record<MediaRating, string> = {
  g: 'general',
  s: 'sensitive',
  q: 'questionable',
  e: 'explicit',
}

const RATING_COLOR: Record<MediaRating, string> = {
  g: '#64748b',
  s: '#0369a1',
  q: '#c2410c',
  e: '#be123c',
}

// One fixed-width slot, filled or not: without a rating yet it is an empty
// dashed box the same size, so the edit control beside it does not move when
// the booru's answer brings one (board post 3708).
function RatingBadge({ rating, by }: { rating?: MediaRating; by?: string }) {
  if (!rating) {
    return (
      <span className="mtags-rating is-reading" title="Rating not yet read from the booru">
        {'\u00a0'}
      </span>
    )
  }
  return (
    <span
      className="mtags-rating"
      title={by ? `Rated ${RATING_LABEL[rating]} · tagged by ${by}` : `Rated ${RATING_LABEL[rating]}`} /* ascii-ok: display glyph or label */
      style={{
        fontWeight: 700,
        textTransform: 'lowercase',
        letterSpacing: '0.04em',
        border: `1px solid ${RATING_COLOR[rating]}66`,
        background: `${RATING_COLOR[rating]}22`,
        color: RATING_COLOR[rating],
      }}
    >
      {rating}
    </span>
  )
}


// The count badge used on small surfaces, positioned by its container. Its
// list is the same popup the bubble opens, so a 52px thread-card cover no
// longer clips it -- and opening it is what reads the image's live tags, since
// a chip is never on screen long enough for anything else to.
function TagChip({
  tags,
  mediaId,
  meta,
  onTagClick,
  onReveal,
}: {
  tags: MediaTag[]
  mediaId?: string
  meta: TagMeta
  onTagClick?: (tag: MediaTag) => void
  // Present while this image's tags are hidden: opening shows them again.
  onReveal?: () => void
}) {
  const [open, setOpen] = useState(false)
  const chipRef = useRef<HTMLButtonElement>(null)
  const popId = useId()
  const [editError, setEditError] = useState<string | null>(null)
  useEffect(() => {
    if (open && mediaId) refreshBooruTags(mediaId)
  }, [open, mediaId])
  // On screen -> read the live tags, as the bubble's line does: the pointer
  // (post id) arrives with no tags, and nothing else on a thread card or a
  // gallery cell would ever ask for them.
  const { ref: slotRef, onScreen } = useOnScreen<HTMLDivElement>()
  useEffect(() => {
    if (!onScreen || !mediaId) return
    refreshBooruTags(mediaId)
    return lineOnScreen(mediaId)
  }, [onScreen, mediaId])
  if (tags.length === 0) return <div ref={slotRef} className="mtags-chip-slot" data-empty="true" />
  return (
    <div ref={slotRef} className="mtags-chip-slot">
      <button
        ref={chipRef}
        type="button"
        className="mtags-chip"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        onClick={(e) => {
          // The chip sits on a card that opens its thread on click.
          e.stopPropagation()
          onReveal?.()
          setOpen((v) => !v)
        }}
        onPointerDown={(e) => e.stopPropagation()}
        data-error={editError ? 'true' : undefined}
        title={editError ? `The booru refused the last edit: ${editError}` : `${tags.length} tag${tags.length === 1 ? '' : 's'}`}
      >
        <span className="mtags-chip-glyph" aria-hidden="true">{'\u{1F3F7}'}</span> {tags.length}
      </button>
      {open && (
        <AnchoredPopup anchorRef={chipRef} onClose={() => setOpen(false)} label="Tags" id={popId} hold>
          <TagPanel
            tags={tags}
            mediaId={mediaId}
            meta={meta}
            onTagClick={onTagClick}
            error={editError}
            onError={setEditError}
            onCollapse={() => setOpen(false)}
          />
        </AnchoredPopup>
      )}
    </div>
  )
}

// For the dev harness only (tools/visual/tags-harness.html, board post 3708),
// which mounts the real line, chip and popup with made-up tags and measures
// what moves while the live read lands. The app reaches them via MediaTags.
export { TagBubble, TagChip }
