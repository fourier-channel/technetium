import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { threadsTabBand } from './threadStrip'
import { ThreadEvent, type IContent, type Room, type MatrixEvent } from 'matrix-js-sdk'
import { useClient } from '../client/clientContextValue'
import { explainUnreadable } from '../client/decryptionState'
import { useTimeline, type TimelineItem, type GalleryLayout } from '../client/useTimeline'
import type { ReplyRef } from '../client/relations'
import { eventPreview } from '../client/eventPreview'
import { renderMessageBody } from '../client/messageBody'
import { hasCaption } from '../client/mediaCaption'
import { mentionsMe, roomMentionPermission } from '../client/roomMention'
import { roomCreators } from '../client/roomFacts'
import { bubbleTone } from '../client/bubbleTone'
import { parseMxc } from '../client/media'
import { AuthedImage } from './AuthedImage'
import { encryptedFileOf, encryptedThumbnailOf } from '../client/encryptedFile'
import { AvatarDisc } from './AvatarDisc'
import { Drench } from './Drench'
import { FaceFlash } from './FaceFlash'
import { detectFace } from '../client/faces'
import { SenderIdentity } from './SenderIdentity'
import { UserLine } from './UserLine'
import { decoratedName, displayDecoration } from './displayDecoration'
import { shownHonorific } from '../client/members'
import { useLevelElsewhere } from './useLevelElsewhere'
import type { PresenceState } from '../client/presence'
import { MemberEvent } from './MemberEvent'
import { useLightbox, type LightboxItem, type LightboxThread } from './lightboxContext'
import { buildMediaSequence, imageMeta, isGif, lightboxItem, type MediaSequence } from './mediaSequence'
import { GifBadge } from './GifBadge'
import { useInterfacePrefs } from '../client/interfaceStore'
import { shownTone, type InterfacePrefs } from '../client/interfacePrefs'
import { seedBooruRef, useMediaTagLine } from '../client/useMediaTags'
import { parseBooruRef, pictureMxcOf, type BooruRef } from '../client/booruRef'
import { JAILED_TEXT, usePopPhase, type PopPhase } from '../client/withheldMedia'
import { booruPostUrl } from '../client/booruUrl'
import { linkify } from './linkify'
import { useChatBackground } from './chatBackground'
import { ChatBackdrop, ChatBackgroundMenu } from './ChatBackground'
import { MediaTags } from './MediaTags'
import { useMediaTagPrefs } from './mediaTagSettings'
import { useMessageActions } from './messageActions'
import { MessageActionBar } from './MessageActionBar'
import { MessageVerbsProvider } from './MessageVerbs'
import { JumpContext, scrollToEventInDom, useJump, type JumpApi } from './jumpToEvent'
import { ReactionAdd, ReactionPills, ReactionRail } from './Reactions'
import { ReceiptCluster } from './ReceiptCluster'
import { usePinnedEvents } from '../client/usePinnedEvents'
import { PinnedPanel } from './PinnedPanel'
import { SearchPanel } from './SearchPanel'
import { LinkPreview } from './LinkPreview'
import { firstLink } from '../client/urlPreview'
import { isPollStart } from '../client/polls'
import { burPointer } from '../client/booruBur'
import { BurCard } from './BurCard'
import { replacementPointer } from '../client/booruReplacement'
import { ReplacementCard } from './ReplacementCard'
import { PollBody } from './PollBody'
import { useLinkPreviewPref } from './linkPreviewPref'
import { RoomHeaderInfo } from './RoomHeaderInfo'
import { DmEncryptionNotice } from './DmEncryptionNotice'
import { ProfileOpenerContext, useProfileOpener } from './profileOpener'
import { PersonCard } from './PersonCard'
import { personGestures } from './personGesture'
import { usePersonRouter } from './personRouter'
import { usePresence } from '../client/usePresence'
import { useRoomReceipts } from '../client/useReceipts'
import { ReceiptsContext, useReceipts } from './receiptsContext'
import { useChatInteractions } from '../client/useChatInteractions'
import { InteractionLayer } from './InteractionLayer'
import { InteractionMenu } from './InteractionMenu'
import { InteractionTargetContext, useInteractionTarget } from './interactionTarget'
import { useBubbleFx } from './useBubbleFx'
import { BubbleFx } from './BubbleFx'
import { useReducedMotion } from './reducedMotion'
import { useLook } from './lookContext'
import { messageBodyHandlers } from './messageLinks'
import { ANIM_MS, playsFor, type LinePlays, type LookAnim } from '../client/look'
import { useRoomListSettings } from './roomListSettings'
import { ClipPlayer } from './ClipPlayer'
import { clipOf, type ClipView } from '../waveboard/clipPost'

// How many pages of history a click-to-jump will paginate before giving up.
const MAX_JUMP_PAGES = 8

// Stable empty array: a fresh [] per render would re-render every footer.
const EMPTY_SEEN: string[] = []

// Which line of each run the avatar is speaking, keyed by the run's first
// message: what a row taking the avatar over reads to find where it came from.
const speakerByRun = new Map<string, string>()

// Distance from the bottom, in px, within which the view counts as "at the
// bottom" for follow mode.
const FOLLOW_SLACK_PX = 120

// Pin the scroller to its true bottom, container padding included.
//
// Assigning scrollTop rather than scrollIntoView on a sentinel div, for two
// reasons: scrollIntoView aligns the SENTINEL's box, which leaves the
// container's bottom padding unscrolled and reads as "not quite at the
// bottom"; and it is allowed to scroll ancestor scrollers as well, which is
// never what a chat log wants. Module-level so it is not a new closure per
// render (which would churn the effects' dependency arrays).
function pinBottom(el: HTMLElement | null): void {
  if (el) el.scrollTop = el.scrollHeight
}

// Does this message carry words to show under its picture?
function hasWords(content: IContent): boolean {
  return typeof content.body === 'string' && content.body.trim().length > 0
}

// A booru reference's box: its w/h fitted exactly as an m.image's info.w/h
// (reserveBox below). The "being tagged" slot takes the same box, so the row
// does not move when the post arrives; a square when the event does not say.
function booruBox(ref: BooruRef): { width: number; height: number } | undefined {
  return reserveBox({ info: { w: ref.w, h: ref.h } } as IContent)
}
function taggingBox(ref: BooruRef): { width: number; height: number; maxWidth: string } {
  return { ...(booruBox(ref) ?? { width: INLINE_IMAGE_MAX_W, height: INLINE_IMAGE_MAX_W }), maxWidth: '100%' }
}

// The box an inline image will occupy, computed from the event's OWN info.w /
// info.h before anything is fetched, fitted to the inline thumbnail's limits.
//
// This is the other half of the follow-the-bottom fix, and the better half: a
// row whose height is known at first paint never shifts the timeline at all,
// so there is nothing for follow mode to chase. The scroll-intent logic above
// covers the images that arrive without dimensions.
const INLINE_IMAGE_MAX_W = 320
const INLINE_IMAGE_MAX_H = 320
function reserveBox(content: IContent): { width: number; height: number } | undefined {
  const info = content.info as { w?: unknown; h?: unknown } | undefined
  const w = info && typeof info.w === 'number' ? info.w : 0
  const h = info && typeof info.h === 'number' ? info.h : 0
  // Sender-supplied and therefore not to be trusted blindly: a missing,
  // zero or negative dimension means reserve nothing rather than reserve
  // nonsense.
  if (!(w > 0) || !(h > 0)) return undefined
  // Never upscale -- a small image keeps its own size, as it does today.
  const scale = Math.min(INLINE_IMAGE_MAX_W / w, INLINE_IMAGE_MAX_H / h, 1)
  return { width: Math.round(w * scale), height: Math.round(h * scale) }
}

// Each line's look plays, keyed by the event OBJECT, which survives a local
// echo being confirmed under a new id (look.ts playsFor). Weak, so a line
// that leaves memory takes its record with it.
const linePlays = new WeakMap<object, LinePlays>()

// Read-only timeline. Message bodies render sanitized rich HTML (via DOMPurify)
// when present, else plaintext. Events we could not decrypt render the REASON
// they are unreadable, not a bare padlock (see client/decryptionState).
// headLead / headTrail: what a host puts in the ONE title bar rather than
// stacking a second bar over it -- the DM dock's "Direct message" and its
// edit-mode chrome (launch-polish L9).
export function Timeline({ room, onOpenThread, onOpenRoom, threadListOpen, onToggleThreadList, headLead, headTrail }: { room: Room; onOpenThread?: (roomId: string, rootId: string) => void; onOpenRoom?: (roomId: string) => void; threadListOpen?: boolean; onToggleThreadList?: () => void; headLead?: ReactNode; headTrail?: ReactNode }) {
  const { client } = useClient()
  const { items, loadOlder, loadingOlder, atStart, skipped } = useTimeline(client, room)
  // The lightbox's vertical axis for this room: every image in the loaded
  // window, in order, so up/down in the viewer walks the conversation.
  const sequence = useMemo(() => buildMediaSequence(items), [items])
  const receipts = useRoomReceipts(client, room)
  const pins = usePinnedEvents(client, room)
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  // W4.2 -- one card for the whole timeline, owned here so two rows cannot
  // each open their own.
  const [profile, setProfile] = useState<{ userId: string; x: number; y: number } | null>(null)
  const profilePresence = usePresence(client, profile ? [profile.userId] : [])
  const interactions = useChatInteractions(client, room)
  // One menu for the whole timeline, owned here so two rows cannot each open
  // their own -- the same reason the profile card is owned here (W4.2).
  const [ixMenu, setIxMenu] = useState<{ userId: string; x: number; y: number } | null>(null)
  // Both openers, offered to the other panels drawing this room's people (the
  // member list, the thread panel) so a click there opens THIS menu and card
  // rather than a second of each (L23, personRouter.ts). State setters are
  // stable, so this registers once per room.
  const personRouter = usePersonRouter()
  useEffect(() => {
    if (!personRouter) return
    return personRouter.register(room.roomId, {
      act: (userId, x, y) => setIxMenu({ userId, x, y }),
      look: (userId, x, y) => setProfile({ userId, x, y }),
    })
  }, [personRouter, room.roomId])
  const chatBg = useChatBackground()
  const tagPrefs = useMediaTagPrefs()
  const [bgMenuOpen, setBgMenuOpen] = useState(false)
  const bg = chatBg.get(room.roomId)
  useEffect(() => {
    followRef.current = true
  }, [room])
  const scrollRef = useRef<HTMLDivElement | null>(null)
  // Non-null while a load-older is in flight: the scrollHeight captured
  // just before the prepend, used to restore the viewport afterward.
  const prependHeightRef = useRef<number | null>(null)
  // Follow mode: while true, every content/layout change re-pins the view
  // to the bottom (initial load, back-fill landing, images painting, new
  // messages). Starts true on room open; disengages when the user scrolls
  // up; re-engages when they return near the bottom. This makes late
  // layout shifts (async images) harmless instead of each needing a fix.
  const followRef = useRef(true)

  // Click-to-jump. A target already on screen is a DOM lookup; otherwise
  // paginate backwards a BOUNDED number of pages, retrying after each. The
  // bound is what stops a jump to an id that is not in this room from walking
  // a busy room back to its creation.
  const jumpApi = useMemo<JumpApi>(
    () => ({
      canPaginate: !atStart,
      jump: async (eventId: string) => {
        if (scrollToEventInDom(eventId)) return true
        for (let page = 0; page < MAX_JUMP_PAGES; page++) {
          if (atStartRef.current) break
          prependHeightRef.current = scrollRef.current?.scrollHeight ?? null
          await loadOlder()
          // Let the prepend paint before searching for the row.
          await new Promise((r) => requestAnimationFrame(() => r(null)))
          if (scrollToEventInDom(eventId)) return true
        }
        return false
      },
    }),
    [loadOlder, atStart],
  )

  // Read inside the jump loop, where a stale `atStart` closure would keep
  // paginating past the start of the room.
  const atStartRef = useRef(atStart)
  useEffect(() => {
    atStartRef.current = atStart
  }, [atStart])

  // Scroll behavior on item-count change:
  //  - after a load-older PREPEND: keep the viewport pinned to the same
  //    message (offset scrollTop by the height the prepend added).
  //  - otherwise (initial load / new message APPEND): follow the bottom,
  //    but only if the user was already near it -- don't yank someone
  //    who is reading history.
  useEffect(() => {
    const el = scrollRef.current
    if (el && prependHeightRef.current !== null) {
      el.scrollTop += el.scrollHeight - prependHeightRef.current
      prependHeightRef.current = null
      return
    }
    if (!followRef.current) return
    pinBottom(el)
  }, [items.length])

  // Track user intent: scrolling away from the bottom disengages follow mode;
  // returning near it re-engages. Prepend restores land away from the bottom,
  // so they naturally leave follow off (correct: the user is reading history).
  //
  // The height check is what makes this trustworthy. A scroll event says the
  // viewport moved relative to the content; it does NOT say the user moved it.
  // When an inline image finishes loading, the row grows, the distance from the
  // bottom jumps by the image's height, and a scroll event fires -- with the
  // pointer untouched. Reading that as "the user scrolled up" is what stranded
  // the timeline part-way up a conversation: follow disengaged, and the
  // ResizeObserver below then had nothing left to re-pin, because it checks the
  // very flag the growth had just cleared.
  //
  // So: if the content's height changed since the last sample, this event is
  // content-driven and carries no intent. Re-pin (if following) and wait for a
  // scroll that happens at a STABLE height before believing anything about what
  // the user wants.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let lastHeight = el.scrollHeight
    const onScroll = () => {
      const height = el.scrollHeight
      if (height !== lastHeight) {
        lastHeight = height
        if (followRef.current) pinBottom(el)
        return
      }
      followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_SLACK_PX
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  // While following, re-pin on ANY content growth (async image paints shift
  // layout well after the items effect has run). Belt and braces with the
  // height check above: this fires when the growth produces no scroll event at
  // all, that one fires when it does.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (followRef.current) pinBottom(el)
    })
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)
    return () => ro.disconnect()
  }, [items.length])

  // The closed Threads tab hangs over this bar (App.tsx). Where the bar's
  // controls would sit under it, the bar gives the tab a band of its own
  // above them (threadStrip.ts threadsTabBand). Only the room column has the
  // tab: the dock's timeline is never passed threadListOpen.
  const headRef = useRef<HTMLElement | null>(null)
  const toolsRef = useRef<HTMLDivElement | null>(null)
  const [measuredBand, setMeasuredBand] = useState(0)
  const tabOver = threadListOpen === false
  useEffect(() => {
    const head = headRef.current
    const tools = toolsRef.current
    if (!tabOver || !head || !tools) return
    const measure = () => {
      const h = head.getBoundingClientRect()
      const t = tools.getBoundingClientRect()
      setMeasuredBand(threadsTabBand(h.width, t.left - h.left, window.matchMedia('(pointer: coarse)').matches))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(head)
    ro.observe(tools)
    return () => ro.disconnect()
  }, [tabOver])
  const tabBand = tabOver ? measuredBand : 0
  const bandAttrs = tabBand === 0 ? {} : { 'data-tab-band': 'on', style: { '--tc-tab-band': `${tabBand}px` } as CSSProperties }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <header ref={headRef} className="tc-panel-head tc-titlebar" {...bandAttrs}>
        {headLead}
        <RoomHeaderInfo key={room.roomId} client={client} room={room} />
        <div className="tc-titlebar-tools" ref={toolsRef}>
          {!atStart && (
            <button
              type="button"
              className="tc-head-pill"
              onClick={() => {
                prependHeightRef.current = scrollRef.current?.scrollHeight ?? null
                void loadOlder()
              }}
              disabled={loadingOlder}
            >
              {loadingOlder
                ? 'Loading...'
                : skipped > 0
                  // The click worked and moved the token; there was simply
                  // nothing drawable in what it crossed. Saying so beats a
                  // button that appears to do nothing.
                  ? `Load older (skipped ${skipped})`
                  : 'Load older'}
            </button>
          )}
          <button
            type="button"
            className="tc-head-pill"
            data-icon="true"
            onClick={() => setSearchOpen((o) => !o)}
            title="Search messages"
            aria-label="Search messages"
            aria-expanded={searchOpen}
            aria-pressed={searchOpen}
          >
            {'\u{1F50D}'}
          </button>
          {pins.pinned.length > 0 && (
            <button
              type="button"
              className="tc-head-pill"
              onClick={() => setPinnedOpen((o) => !o)}
              title="Pinned messages"
              aria-expanded={pinnedOpen}
              aria-pressed={pinnedOpen}
            >
              {'\u{1F4CC}'} {pins.pinned.length}
            </button>
          )}
          {onToggleThreadList && (
            <button
              type="button"
              className="tc-head-pill"
              onClick={onToggleThreadList}
              aria-pressed={!!threadListOpen}
            >
              Threads
            </button>
          )}
          <button
            type="button"
            className="tc-head-pill"
            data-icon="true"
            onClick={tagPrefs.toggleGlobal}
            title={
              tagPrefs.enabled
                ? 'Image tags on — click to hide everywhere' // ascii-ok: display glyph or label
                : 'Image tags off — click to show everywhere' // ascii-ok: display glyph or label
            }
            aria-label="Toggle image tags"
            aria-pressed={tagPrefs.enabled}
          >
            {'\u{1F3F7}'}
          </button>
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="tc-head-pill"
              data-icon="true"
              onClick={() => setBgMenuOpen((o) => !o)}
              title="Chat background"
              aria-label="Chat background"
              aria-expanded={bgMenuOpen}
              aria-pressed={bgMenuOpen}
            >
              🖼{/* ascii-ok: display glyph or label */}
            </button>
            {bgMenuOpen && client && (
              <ChatBackgroundMenu
                client={client}
                roomId={room.roomId}
                current={bg}
                onApply={(next) => {
                  chatBg.set(room.roomId, next)
                  setBgMenuOpen(false)
                }}
                onClear={() => {
                  chatBg.clear(room.roomId)
                  setBgMenuOpen(false)
                }}
                onClose={() => setBgMenuOpen(false)}
              />
            )}
          </div>
        </div>
        {headTrail}
      </header>
      {/* Under the header and above the timeline, because it is about the whole
          conversation rather than any message in it. Renders null unless this
          room was just created by this session -- see client/dmNotice.ts. */}
      <DmEncryptionNotice roomId={room.roomId} />
      <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {bg && client && <ChatBackdrop bg={bg} roomId={room.roomId} />}
        <div
          ref={scrollRef}
          className="tc-log-scroll"
          style={{
            position: 'relative',
            zIndex: 1,
            flex: 1,
            overflowY: 'auto',
            // A chat log never scrolls sideways. overflow-y auto implies
            // overflow-x auto, so anything a pixel too wide -- a long unbroken
            // word in a narrow thread view -- would otherwise grow a
            // horizontal scrollbar under the whole log.
            overflowX: 'hidden',
            padding: '12px 16px',
            color: 'var(--cpd-color-text-primary)',
          }}
        >
          {atStart && (
            <div style={{ fontSize: 12, color: 'var(--cpd-color-text-secondary)', padding: '4px 0', marginBottom: 8 }}>
              Beginning of the room.
            </div>
          )}

          <ProfileOpenerContext.Provider
            value={(userId, x, y) => setProfile({ userId, x, y })}
          >
          <InteractionTargetContext.Provider
            value={(userId, x, y) => setIxMenu({ userId, x, y })}
          >
          <JumpContext.Provider value={jumpApi}>
            {searchOpen && client && (
              <SearchPanel client={client} room={room} onClose={() => setSearchOpen(false)} />
            )}
            {pinnedOpen && (
              <PinnedPanel
                client={client}
                room={room}
                pinned={pins.pinned}
                canPin={pins.canPin}
                onUnpin={(id) => void pins.toggle(id)}
                onClose={() => setPinnedOpen(false)}
              />
            )}
            <ReceiptsContext.Provider value={receipts}>
            <MessageVerbsProvider room={room} onStartThread={onOpenThread}>
              {/* Branched at the CALL SITE, not inside Row: an early return
                  above Row's hooks breaks rules-of-hooks (G-tp17), and neither
                  a separator nor a membership change is a message -- no
                  pillbox, no action bar, no footer, no target for any verb. */}
              {items.map((item) =>
                item.kind === 'day' ? (
                  <DaySeparator key={item.id} item={item} />
                ) : item.kind === 'member' ? (
                  <MemberEvent key={item.id} event={item.event} />
                ) : (
                  <Row key={item.id} item={item} onOpenThread={onOpenThread} sequence={sequence} />
                ),
              )}
            </MessageVerbsProvider>
            </ReceiptsContext.Provider>
          </JumpContext.Provider>
          </InteractionTargetContext.Provider>
          </ProfileOpenerContext.Provider>
          {ixMenu && client && (
            <InteractionMenu
              x={ixMenu.x}
              y={ixMenu.y}
              targetUserId={ixMenu.userId}
              targetName={room.getMember(ixMenu.userId)?.name || ixMenu.userId}
              isSelf={ixMenu.userId === client.getUserId()}
              disabled={!interactions.canTrigger()}
              onPick={(def, userId) =>
                interactions.trigger(def.id, def.shape === 'targeted' ? userId : undefined)
              }
              onProfile={() => setProfile({ userId: ixMenu.userId, x: ixMenu.x, y: ixMenu.y })}
              onClose={() => setIxMenu(null)}
            />
          )}
          {profile && client && (
            <PersonCard
              client={client}
              target={profile}
              room={room}
              presence={profilePresence.get(profile.userId)}
              onOpenRoom={onOpenRoom}
              onClose={() => setProfile(null)}
            />
          )}
        </div>
        {/* Above the log and OUTSIDE the scroller, deliberately: an absolutely
            positioned child of a scrolling element is pinned to the top of its
            content, not to the visible box, so mounting this one step deeper
            drew every play scrollTop pixels off screen. */}
        <InteractionLayer
          plays={interactions.plays}
          containerRef={scrollRef}
          nameFor={(userId) => room.getMember(userId)?.name || userId}
          avatarFor={(userId) => room.getMember(userId)?.getMxcAvatarUrl() ?? null}
        />
      </div>
    </div>
  )
}

// The row as the person chose to see the conversation (Settings -> Interface
// Options): the client as designed, or IRC style. Branched HERE, above every
// hook, so each shape keeps its own hooks in a fixed order; switching modes
// remounts the rows, which is what a different drawing is.
export function Row(props: RowProps) {
  const { client } = useClient()
  const { prefs } = useInterfacePrefs(client)
  if (prefs.mode === 'irc') return <IrcRow item={props.item} onOpenThread={props.onOpenThread} sequence={props.sequence} />
  return <BubbleRow {...props} prefs={prefs} />
}

interface RowProps {
  item: TimelineItem
  onOpenThread?: (roomId: string, rootId: string) => void
  sequence?: MediaSequence
  narrow?: boolean
  presence?: PresenceState
}

function BubbleRow({
  item,
  onOpenThread,
  sequence,
  narrow = false,
  presence,
  prefs,
}: {
  // Styled off: every line is the plain bubble (INTERFACE_OPTIONS IO8). The
  // tone is still read; only the drawing changes.
  prefs: InterfacePrefs
  item: TimelineItem
  onOpenThread?: (roomId: string, rootId: string) => void
  sequence?: MediaSequence
  // NARROW: draw the sender as one user line and give the avatar gutter back
  // to the body. Explicit rather than measured -- a panel knows whether it is
  // a side panel, and a width threshold would make the main timeline change
  // shape at some browser size nobody chose.
  narrow?: boolean
  // Supplied by the caller because presence is a SUBSCRIPTION: usePresence per
  // row would be one effect and one listener set per message. The panel asks
  // once for everyone in the thread and hands each row its answer.
  presence?: PresenceState
}) {
  const { event, kind, cells, layout } = item
  const { open } = useLightbox()
  const { client } = useClient()
  const actions = useMessageActions(item)
  const openProfile = useProfileOpener()
  const openInteractions = useInteractionTarget()
  // One preview per message: a wall of cards under a link-heavy message is its
  // own problem. Opt-in, because a preview makes the SERVER fetch a third-party
  // URL on the reader's behalf.
  const linkPreviewsEnabled = useLinkPreviewPref()
  const previewUrl =
    item.kind === 'message' && typeof item.content.body === 'string'
      ? firstLink(item.content.body)
      : null
  const time = new Date(event.getTs()).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })

  const roomId = event.getRoomId() ?? ''
  // Read once and shared by the identity block and the avatar column, which
  // are now two elements describing the same person rather than one pill.
  const senderId = event.getSender() ?? '(unknown)'
  const senderMember = client?.getRoom(roomId)?.getMember(senderId) ?? null
  const senderName = senderMember?.name || senderId
  const senderAvatar = senderMember?.getMxcAvatarUrl() ?? null
  // This row's place in the conversation's image sequence, handed to the
  // lightbox as its vertical axis. Undefined for a row with no images, and for
  // any surface that did not build a sequence -- then the viewer simply has no
  // up/down, which is the honest state rather than a dead key.
  const stop = sequence?.stopOf.get(item.id)
  const thread: LightboxThread | undefined =
    sequence && stop !== undefined ? { stops: sequence.stops, stop } : undefined

  const canReact = kind === 'message' || kind === 'gallery'
  // Where this row's reaction affordance goes. A MEDIA body takes the rail
  // beside the picture; a text body takes the reserved slot trailing the text.
  // Either way the slot is occupied at all times -- the row's height must be
  // identical hovered and not, because the timeline re-pins to the bottom while
  // following and any hover-driven growth slides the whole conversation.
  // An ENCRYPTED image has no `url` -- it carries `file` instead -- so a gate
  // that only looks at url dropped every encrypted picture through to being
  // rendered as its own text body, silently (H3).
  const encFile = kind === 'message' ? encryptedFileOf(item.content) : null
  // A picture the message references on the booru (lens L0b, booruRef.ts):
  // drawn as a picture row, with the message's words as its caption.
  const booruRef = kind === 'message' ? parseBooruRef(item.content) : null
  const isMediaRow =
    kind === 'gallery' ||
    (kind === 'message' && !!booruRef) ||
    (kind === 'message' &&
      item.content.msgtype === 'm.image' &&
      (!!encFile || !!parseMxc(typeof item.content.url === 'string' ? item.content.url : '')))
  // The words that came with the picture (L26). A gallery's ride on its FIRST
  // image, where the composer puts them; a single picture's on itself, with
  // any edit applied.
  const captionSource = kind === 'gallery' ? (cells?.[0]?.getContent() ?? null) : isMediaRow ? item.content : null
  // A booru reference is an m.text: its body is the words, never a file name.
  const captionContent = booruRef
    ? hasWords(item.content) ? item.content : null
    : hasCaption(captionSource) ? captionSource : null
  const callsOnMe = rowCallsOnMe(item, client, senderId, roomId)
  const popping = useRowPop(item)

  // A face typed into the message flashes over the sender's avatar. Text
  // messages only -- there is nothing to read a face out of a picture.
  const face =
    kind === 'message' && !isMediaRow
      ? detectFace(typeof item.content.body === 'string' ? item.content.body : '')
      : null

  // Bubbles are for words. A picture in a speech bubble is not a speech bubble,
  // and a gallery's geometry is its own.
  const detected =
    kind === 'message' && !isMediaRow
      ? bubbleTone(typeof item.content.body === 'string' ? item.content.body : '')
      : null
  const bubble = shownTone(detected, prefs)

  // U5. Every toned bubble opens as the ordinary pill and then becomes
  // something -- the burst, the cloud, or a pill with question marks rising off
  // it. Gated on BOTH the OS preference and the app's own animation switch, so
  // "turn the animations off" means all of them and not most of them.
  const reducedMotion = useReducedMotion()
  const { animationsEnabled } = useRoomListSettings()
  const fx = useBubbleFx(bubble, animationsEnabled && !reducedMotion)
  // The avatar SPEAKS the run's newest line (launch-polish L12, operator
  // 2026-09-26: "the avatar moves down each time to 'speak' the new line").
  // When a line takes it over, it travels down from the line that had it --
  // measured, both boxes in the same frame, so scrolling cannot skew it --
  // rather than blinking out of one row and into another.
  const speaks = item.runTail !== false
  const avRef = useRef<HTMLSpanElement | null>(null)
  useLayoutEffect(() => {
    const runHead = item.runHead
    if (!speaks || !runHead || narrow) return
    const was = speakerByRun.get(runHead)
    speakerByRun.set(runHead, item.id)
    if (!was || was === item.id || reducedMotion) return
    const el = avRef.current
    const list = el?.closest('.tc-row')?.parentElement
    const from = list?.querySelector(`[data-event-id="${CSS.escape(was)}"] .tc-row-av`)
    if (!el || !from) return
    const dy = from.getBoundingClientRect().top - el.getBoundingClientRect().top
    if (dy === 0) return
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
      duration: 280,
      easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
    })
  }, [speaks, item.id, item.runHead, narrow, reducedMotion])

  // The speaker's own animation, if they chose one (L24): on a line just said,
  // then at the seeded moments after it (look.ts playsAhead), then never again
  // -- "not persisting forever". Each play is started and ended by a timer
  // (G-tc06). Nothing plays in a hidden tab, under reduced motion, or with
  // animations switched off.
  const senderLook = useLook(senderId)
  const [playing, setPlaying] = useState<LookAnim | null>(null)
  useEffect(() => {
    const anim = senderLook.anim
    if (!speaks || narrow || anim === 'none' || reducedMotion || !animationsEnabled) return
    const timers: ReturnType<typeof setTimeout>[] = []
    const { record, delays } = playsFor(linePlays.get(event), item.id, Date.now() - event.localTimestamp)
    linePlays.set(event, record)
    const play = (isArrival: boolean) => {
      // Marked when it PLAYS, not when it is scheduled: a schedule cleared
      // before it fired (a remount, StrictMode's double effect) owes it still.
      if (isArrival) record.arrived = true
      if (document.visibilityState !== 'visible') return
      setPlaying(anim)
      timers.push(setTimeout(() => setPlaying(null), ANIM_MS[anim]))
    }
    for (const delay of delays) timers.push(setTimeout(() => play(delay === 0), delay))
    return () => {
      for (const t of timers) clearTimeout(t)
    }
  }, [speaks, narrow, senderLook.anim, reducedMotion, animationsEnabled, item.id, event])

  const body = rowBody(item, client, openProfile, {
    gallery: (cells) => <GalleryBody cells={cells} layout={layout ?? 'grid'} thread={thread} />,
    clip: (view) => <ClipPlayer view={view} roomId={roomId} />,
    encrypted: (content, encFile) => {
      // Encrypted picture. No thumbnail exists on this server for encrypted
      // media and none can (H3), so this is the full-size download, decrypted
      // here. No MediaTags either: the tag hub is keyed on a public mxc, and an
      // encrypted DM's contents are not the booru's business.
      const mimetype = typeof (content.info as { mimetype?: unknown } | undefined)?.mimetype === 'string'
        ? (content.info as { mimetype: string }).mimetype
        : undefined
      // The sender's thumbnail when there is one: kilobytes instead of the
      // whole picture. Falls back to the full image, which is what an older
      // message or another client without thumbnails will give us.
      const thumb = encryptedThumbnailOf(content)
      return (
        <div>
          <AuthedImage
            file={thumb ? thumb.file : encFile}
            mimetype={thumb ? thumb.mimetype : mimetype}
            mxc={(thumb ? thumb.file.url : encFile.url) ?? ''}
            roomId={roomId}
            lazy
            reserve={reserveBox(content)}
            alt={typeof content.body === 'string' ? content.body : undefined}
            // The viewer fetches the FULL picture and decrypts it, so it opens
            // and saves like any other (operator 2026-11-09).
            onClick={() => open([{ mxc: encFile.url ?? '', roomId, file: encFile, ...imageMeta(event) }], 0, thread)}
          />
        </div>
      )
  },
  image: (mxc, content) => {
      // Image message: render the picture inline via the gateway as a thumbnail
      // (320 snaps to the gateway's allowed sizes). Click opens the full-res
      // image in the lightbox via an authed full fetch.
      return (
        // The picture and its line of tags are one column: the line's
        // top-left sits on the picture's bottom-left and it is never wider
        // than the picture, so the reactions beside it stay on the picture's
        // edge (launch-polish L5, L6). The full list unfurls as a popup over
        // the page, which no scroller here can clip.
        <Jailable mxc={mxc} box={reserveBox(content)}>
          <div className="mtags-stack">
            <div className="mtags-media">
              <AuthedImage
                mxc={mxc}
                width={320}
                roomId={roomId}
                lazy
                reserve={reserveBox(content)}
                alt={typeof content.body === 'string' ? content.body : undefined}
                onClick={() => open([{ mxc, roomId, ...imageMeta(event) }], 0, thread)}
              />
              {isGif(imageMeta(event)) && <GifBadge />}
            </div>
            <MediaTags mxc={mxc} roomId={event.getRoomId()} />
          </div>
        </Jailable>
      )
    },
  booru: (ref, content) =>
      // Before the booru has a post there is nothing the reader may be shown
      // (ruling 1), so nothing is fetched: the slot says so, at the picture's
      // own proportions, so the row does not jump when @sample's edit brings
      // the post and the picture arrives.
      ref.postId === undefined ? (
        <div className="mtags-stack">
          <div className="mtags-media tc-booru-tagging" style={taggingBox(ref)} data-testid="booru-tagging">
            being tagged
          </div>
        </div>
      ) : (
        <Jailable mxc={ref.mxc} box={booruBox(ref)}>
          <div className="mtags-stack">
            <div className="mtags-media">
              <AuthedImage
                mxc={ref.mxc}
                width={320}
                roomId={roomId}
                lazy
                reserve={booruBox(ref)}
                alt={typeof content.body === 'string' ? content.body : undefined}
                onClick={() => open([{ mxc: ref.mxc, roomId, name: `${ref.md5}.${ref.ext}` }], 0, thread)}
              />
              {ref.ext === 'gif' && <GifBadge />}
            </div>
            <MediaTags mxc={ref.mxc} roomId={event.getRoomId()} />
          </div>
        </Jailable>
      ),
  })

  // The first message of a run: the one that carries the avatar and the name.
  const head = item.showHeader !== false

  return (
    // data-event-id is what click-to-jump searches for; keeping it on the row
    // means no separate index has to stay in sync with the timeline.
    <div
      className={'tc-row' + popping}
      data-event-id={item.id}
      data-grouped={head ? undefined : 'true'}
      data-speaker={speaks && !narrow ? 'true' : undefined}
      data-narrow={narrow ? 'true' : undefined}
      data-mentions-me={callsOnMe ? 'true' : undefined}
      // The space between messages is the person's (IO10): half of it above
      // the row and half below, so it is the same between every two rows.
      style={{ padding: 'calc(var(--tc-row-gap, 8px) / 2) 0' }}
    >
      {/* Water left by a squirt. Renders null when dry, which is nearly always
          -- it sits on every row, so the empty path is the cheap one. */}
      <Drench rowId={item.id} />
      {/* Overlays the row's top-right; revealed by CSS on hover/focus-within so
          no React state churns per pointer crossing. */}
      <MessageActionBar actions={actions} />
      {/* THE DISCORD SHAPE (launch-polish L11, operator 2026-09-25), with the
          avatar SPEAKING (L12, 2026-09-26): the name stays on the first line
          of a run, the avatar sits beside the run's NEWEST line and travels
          down as the run grows, and only that line's bubble points at it.
          Every other decoration (reply pill, body, edited marker, reactions,
          receipts, thread chip, the bubble's tone and effects) is the same on
          every line. */}
      {head && narrow && (
        // The whole identity on ONE line, which is the point: a 34px avatar
        // gutter on every message of a 380px panel is a tenth of its width,
        // repeated down the thread, to repeat what the header already said.
        // Said once, as a user line, the pictures get the rest.
        <SenderUserLine
          userId={senderId}
          name={senderName}
          avatarMxc={senderAvatar}
          presence={presence}
          powerLevel={senderMember?.powerLevel}
          roomId={roomId}
          onOpenProfile={openProfile}
          onOpenInteractions={openInteractions}
        />
      )}
      <div className="tc-row-line">
        {/* A face flash still has to land somewhere when the avatar column is
            gone, or a squirt aimed at a thread would silently do nothing. */}
        {narrow && face && <FaceFlash face={face} seed={item.id} />}
        <div
          className="tc-row-col"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            flex: 1,
          }}
        >
        {head && !narrow && (
          <SenderIdentity
            userId={senderId}
            name={senderName}
            onOpenProfile={openProfile}
            onOpenInteractions={openInteractions}
          />
        )}
        {item.replyTo && <ReplyPill replyTo={item.replyTo} />}
        {/* The avatar rides the BUBBLE, not the row (L12, operator
            2026-09-26: "even with the bubble"). On a run's first line the
            name and any reply pill sit above the bubble, so an avatar pinned
            to the row's top stood level with the name instead.

            The avatar box is out of flow, in the gutter, so its width is
            fixed whether or not the image has loaded and nothing shifts when
            it does. EVERY message row keeps one as its interaction anchor,
            picture or not: resolveAnchor takes the LAST match on screen, and a
            person's most recent line is where you think of them as being.
            Only the speaking line's box is a control. */}
        <div
          className="tc-row-speak"
          // A shape that reaches past its box keeps that much room around it
          // (IO4; index.css --tc-clear).
          data-clear={bubble === 'yelling' || bubble === 'thinking' ? bubble : undefined}
        >
          {!narrow && (
          <span
            ref={avRef}
            className="tc-row-av"
            data-user-anchor={senderId}
            aria-hidden={speaks ? undefined : true}
            title={speaks ? senderName : undefined}
            {...(speaks ? personGestures(senderId, openInteractions, openProfile) : {})}
          >
            {speaks && <AvatarDisc userId={senderId} name={senderName} avatarMxc={senderAvatar} size={34} playing={playing} />}
            {face && <FaceFlash face={face} seed={item.id} />}
          </span>
          )}
          <div
            ref={bubble ? fx.ref : undefined}
            className={bubble ? 'tc-bubble' : 'tc-row-body'}
            data-bubble={bubble ?? undefined}
            // Only the line the avatar is speaking points at it; the lines above
            // keep their tone and effects and lose the arrow (L12), so the tail
            // leaves a line the moment the avatar moves down to a newer one
            // (IO6). A narrow panel draws no avatar, so nothing has a tail.
            data-tail={bubble && (!speaks || narrow) ? 'off' : undefined}
            data-phase={bubble ? fx.phase : undefined}
            style={{ fontSize: 14, wordBreak: 'break-word', minWidth: 0 }}
          >
            {/* The shape layer and the question marks. Nothing at all for a
                plain pill, and nothing for a row with no bubble. */}
            {bubble && <BubbleFx tone={bubble} phase={fx.phase} seed={item.id} tail={speaks && !narrow} />}
            {/* Everything the reader actually reads, one positioned block above
                the shape layer. Without it the layer paints over the words. */}
            <span className={bubble ? 'tc-bubble-ink' : undefined}>
            {isMediaRow && roomId ? (
              // The picture and its rail sit side by side. The picture is FIRST,
              // so the rail appearing on hover cannot shift it.
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                <div style={{ minWidth: 0 }}>{body}</div>
                <ReactionRail item={item} client={client} roomId={roomId} />
                {/* Bottom-aligned beside the picture rather than under it: a
                    trailing line of its own would give every image row 12px of
                    height that the text rows just got back. */}
                <span className="tc-row-time tc-row-time-rail">{time}</span>
              </div>
            ) : (
              <>
                {body}
                {item.editedTs !== undefined && (
                  <span
                    className="tc-edited-marker"
                    title={`Edited ${new Date(item.editedTs).toLocaleString()}`}
                  >
                    (edited)
                  </span>
                )}
                {canReact && roomId && (
                  <ReactionAdd item={item} client={client} roomId={roomId} inline />
                )}
                {/* TRAILING the words, not stacked above them. It used to be its
                    own 14px line at the top of the body column, which pushed
                    every bubble down by a full line to say something nobody
                    reads first. Inline-block, so a line with room keeps it and a
                    full line wraps it -- the shape every chat client has. */}
                <span className="tc-row-time">{time}</span>
              </>
            )}
            {captionContent && <MediaCaption content={captionContent} />}
            {previewUrl && (
              <LinkPreview client={client} url={previewUrl} enabled={linkPreviewsEnabled} />
            )}
            {isMediaRow && item.editedTs !== undefined && (
              <span
                className="tc-edited-marker"
                title={`Edited ${new Date(item.editedTs).toLocaleString()}`}
              >
                (edited)
              </span>
            )}
            </span>
          </div>
        </div>
          <RowFooter item={item} onOpenThread={onOpenThread} pillsInRail={isMediaRow} />
        </div>
      </div>
    </div>
  )
}

// IRC style (INTERFACE_OPTIONS IO11, operator 2026-11-07: "just the person's
// username in < > with their honorific attached to the front. No avatars, no
// fancy bubbles, just chat in the box, even, close spacing. Image posts would
// render as links to the booru post(s). Very, very minimalistic.").
//
// One line per message, every line: a dim time, <~name>, the words. What a
// message SAYS is the same rowBody the bubbles use; only the drawing differs.
// Kept, as text on the line, because they cost no height and dropping them
// would lose meaning: the reply it answers, (edited), reactions, a thread's
// reply count. The hover actions stay (they overlay, never take room). Gone:
// avatars, bubbles, tails, effects, receipts, link previews, the tag line.
// A picture whose booru post is withheld from this reader pops out of the
// room (withheldMedia.ts): its row plays the pop, then useTimeline drops it.
// Shown again, it comes back playing the pop in reverse. The row's extra
// class, or '' for a row doing neither.
function useRowPop(item: TimelineItem): string {
  const c = item.kind === 'message' ? item.content : null
  const mxc = pictureMxcOf(c)
  const mediaId = mxc ? parseMxc(mxc)?.mediaId : undefined
  return popClass(usePopPhase(mediaId))
}
function popClass(phase: PopPhase | undefined): string {
  return phase === 'popping' ? ' tc-pop' : phase === 'returning' ? ' tc-unpop' : ''
}

// A picture whose booru post is JAILED keeps its row and is drawn as
// JAILED_TEXT in the picture's own box (withheldMedia.ts, operator
// 2026-11-23), so nothing around it moves. The picture, its tag line and its
// lightbox are never mounted while it is jailed: the placeholder replaces the
// image, it does not cover it, so nothing of the image is fetched.
function Jailable({
  mxc,
  box,
  children,
}: {
  mxc: string
  box: { width: number; height: number } | undefined
  children: ReactNode
}) {
  if (usePopPhase(parseMxc(mxc)?.mediaId) !== 'jailed') return <>{children}</>
  return (
    <div className="mtags-stack">
      <div
        className="mtags-media tc-booru-tagging tc-jailed"
        style={{ ...(box ?? { width: INLINE_IMAGE_MAX_W, height: INLINE_IMAGE_MAX_H }), maxWidth: '100%' }}
        data-testid="jailed-picture"
      >
        {JAILED_TEXT}
      </div>
    </div>
  )
}

function IrcRow({
  item,
  onOpenThread,
  sequence,
}: {
  item: TimelineItem
  onOpenThread?: (roomId: string, rootId: string) => void
  sequence?: MediaSequence
}) {
  const { event, kind, cells } = item
  const { open } = useLightbox()
  const { client } = useClient()
  const actions = useMessageActions(item)
  const openProfile = useProfileOpener()
  const openInteractions = useInteractionTarget()
  const roomId = event.getRoomId() ?? ''
  const senderId = event.getSender() ?? '(unknown)'
  const senderMember = client?.getRoom(roomId)?.getMember(senderId) ?? null
  const senderName = decoratedName(senderMember?.name || senderId, displayDecoration(senderId))
  // The member list's rank rule (members.ts shownHonorific): this room's rank
  // at full strength, else the highest held elsewhere in the space, dimmed.
  const elsewhere = useLevelElsewhere(senderId, roomId)
  const rank = shownHonorific(senderMember?.powerLevel ?? null, [elsewhere])
  const time = new Date(event.getTs()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const stop = sequence?.stopOf.get(item.id)
  const thread: LightboxThread | undefined =
    sequence && stop !== undefined ? { stops: sequence.stops, stop } : undefined
  const callsOnMe = rowCallsOnMe(item, client, senderId, roomId)
  const popping = useRowPop(item)
  const isMedia = kind === 'gallery' || (kind === 'message' && item.content.msgtype === 'm.image')
  const captionSource = kind === 'gallery' ? (cells?.[0]?.getContent() ?? null) : isMedia ? item.content : null
  const caption = hasCaption(captionSource) ? renderMessageBody(captionSource) : null

  const body = rowBody(item, client, openProfile, {
    clip: (view) => <ClipPlayer view={view} roomId={roomId} compact />,
    gallery: (gcells) => {
      const present = gcells.map(lightboxItem)
      const items = present.filter((x): x is LightboxItem => x !== null)
      return (
        <span className="tc-irc-pictures">
          {present.map((li, idx) =>
            li ? (
              <IrcPicture
                key={gcells[idx]?.getId() ?? idx}
                mxc={li.mxc}
                roomId={roomId}
                onOpen={() => open(items, items.indexOf(li), thread)}
              />
            ) : null,
          )}
        </span>
      )
    },
    encrypted: (_content, encFile) => (
      // An encrypted picture is never on the booru (a direct message's
      // contents are not its business), so the word opens the viewer, which
      // decrypts it, rather than a post.
      <button
        type="button"
        className="tc-irc-link"
        onClick={() => open([{ mxc: encFile.url ?? '', roomId, file: encFile, ...imageMeta(event) }], 0, thread)}
        title="Open the picture"
      >
        [encrypted picture]
      </button>
    ),
    image: (mxc) => (
      <IrcPicture mxc={mxc} roomId={roomId} onOpen={() => open([{ mxc, roomId, ...imageMeta(event) }], 0, thread)} />
    ),
    booru: (ref, _content, words) => (
      <>
        {ref.postId === undefined ? (
          <span className="tc-irc-link">[picture: being tagged]</span>
        ) : (
          <IrcPicture
            mxc={ref.mxc}
            roomId={roomId}
            onOpen={() => open([{ mxc: ref.mxc, roomId, name: `${ref.md5}.${ref.ext}` }], 0, thread)}
          />
        )}{' '}
        {words}
      </>
    ),
  })

  return (
    <div
      className={'tc-row tc-irc-row' + popping}
      data-event-id={item.id}
      data-mentions-me={callsOnMe ? 'true' : undefined}
    >
      <MessageActionBar actions={actions} />
      <span className="tc-irc-time">{time}</span>{' '}
      <span
        className="tc-irc-nick"
        data-user-anchor={senderId}
        {...personGestures(senderId, openInteractions, openProfile)}
      >
        {'<'}
        {rank.glyph && (
          <span className="tc-irc-rank" data-elsewhere={rank.here ? undefined : 'true'}>
            {rank.glyph}
          </span>
        )}
        {senderName}
        {'>'}
      </span>{' '}
      {item.replyTo && <ReplyPill replyTo={item.replyTo} />}
      <span className="tc-irc-text">{body}</span>
      {caption && (
        <>
          {' '}
          {caption.html !== undefined ? (
            // Sanitized by DOMPurify in renderMessageBody -- safe to inject.
            <span
              className="tc-message-html tc-irc-caption"
              {...messageBodyHandlers(openProfile)}
              dangerouslySetInnerHTML={{ __html: caption.html }}
            />
          ) : (
            <span className="tc-irc-caption" style={{ whiteSpace: 'pre-wrap' }}>
              {linkify(caption.text ?? '')}
            </span>
          )}
        </>
      )}
      {item.editedTs !== undefined && (
        <>
          {' '}
          <span className="tc-edited-marker" title={`Edited ${new Date(item.editedTs).toLocaleString()}`}>
            (edited)
          </span>
        </>
      )}
      {(item.reactions?.length ?? 0) > 0 && roomId && (
        <>
          {' '}
          <ReactionPills item={item} client={client} roomId={roomId} />
        </>
      )}
      {event.isThreadRoot && (
        <>
          {' '}
          <ThreadChip event={event} onOpen={onOpenThread} plain />
        </>
      )}
    </div>
  )
}

// A picture, in IRC style: a link to its booru post once the booru names one,
// read through the same tag hub as the tag line under a picture. Until then,
// or when it never will, the line says which, and opens the picture itself.
function IrcPicture({ mxc, roomId, onOpen }: { mxc: string; roomId: string; onOpen: () => void }) {
  const line = useMediaTagLine(mxc, roomId)
  const jailed = usePopPhase(parseMxc(mxc)?.mediaId) === 'jailed'
  // Jailed: the words, and nothing that opens the picture or its post.
  if (jailed) return <span className="tc-irc-link tc-jailed" data-testid="jailed-picture">{JAILED_TEXT}</span>
  const postId = line.set?.postId
  if (typeof postId === 'number' && Number.isInteger(postId) && postId > 0) {
    return (
      <a
        className="tc-irc-link"
        href={booruPostUrl(postId)}
        target="_blank"
        rel="noreferrer noopener"
        title="Open this post on the booru"
      >
        booru post #{postId}
      </a>
    )
  }
  const why =
    line.view === 'loading'
      ? 'finding its booru post'
      : line.view === 'failed'
        ? 'the booru did not answer'
        : line.view === 'tags' || line.view === 'none'
          ? 'no booru post yet'
          : null
  return (
    <button type="button" className="tc-irc-link" onClick={onOpen} title="Open the picture">
      [picture{why ? `: ${why}` : ''}]
    </button>
  )
}

// Does this line call on ME (L28)? Your name in its m.mentions, or an @room
// from someone the room lets notify everyone -- the questions the server's
// push rules ask, so the row is marked exactly when the room list's "@" lit
// for it. A gallery is asked through its first image, like its caption. One
// answer for both drawings of a row.
function rowCallsOnMe(
  item: TimelineItem,
  client: ReturnType<typeof useClient>['client'],
  senderId: string,
  roomId: string,
): boolean {
  const myId = client?.getUserId() ?? ''
  const { kind, cells } = item
  const mentionSource = kind === 'gallery' ? (cells?.[0]?.getContent() ?? null) : kind === 'message' ? item.content : null
  return (
    !!myId &&
    senderId !== myId &&
    mentionsMe(mentionSource, myId, () => {
      const r = client?.getRoom(roomId)
      if (!r) return false
      const pl = r.currentState.getStateEvents('m.room.power_levels', '')?.getContent()
      return roomMentionPermission(pl, senderId, roomCreators(r)).allowed
    })
  )
}

// What a row SAYS, for both drawings of it (D-tc01): the words, the cards a
// bot's reply carries, a poll, why an event cannot be read. Only a picture is
// drawn differently by each, so the caller hands in how.
interface RowMedia {
  gallery: (cells: (MatrixEvent | null)[]) => ReactNode
  encrypted: (content: IContent, file: NonNullable<ReturnType<typeof encryptedFileOf>>) => ReactNode
  image: (mxc: string, content: IContent) => ReactNode
  /** A picture referenced on the booru (lens L0b). `words` is the message's
   *  text, drawn as the plain branch would draw it, for a row that has no
   *  caption slot of its own. */
  booru: (ref: BooruRef, content: IContent, words: ReactNode) => ReactNode
  /** A sound or video message (m.audio / m.video), a Waveboard clip or anyone's. */
  clip: (view: ClipView) => ReactNode
}

function rowBody(
  item: TimelineItem,
  client: ReturnType<typeof useClient>['client'],
  openProfile: ReturnType<typeof useProfileOpener>,
  media: RowMedia,
): ReactNode {
  const { event, kind, cells } = item
  let body: ReactNode
  if (kind === 'gallery' && cells) {
    body = media.gallery(cells)
  } else if (kind === 'message') {
    const content = item.content
    const mxc = typeof content.url === 'string' ? content.url : ''
    const encFile = encryptedFileOf(content)
    const ref = parseBooruRef(content)
    const clip = clipOf(content as Record<string, unknown>)
    // item.content, not event.getContent(): the effective content with the
    // winning edit applied (S1) -- which is how @sample's edit adding the
    // post_id reaches a booru reference. isReply strips the spec's "> "
    // fallback quote.
    const words = (): ReactNode => {
      const rendered = renderMessageBody(item.content, { isReply: !!item.replyTo })
      return (
        rendered.html !== undefined ? (
          // Sanitized by DOMPurify in renderMessageBody -- safe to inject.
          // The click/key handlers are DELEGATED: an innerHTML subtree cannot
          // carry React handlers, so spoiler reveal is resolved by walking up
          // from the event target (W2.L2).
          // A hidden spoiler reveals on the first click; a mention opens the
          // person's preview; any other link a new tab (messageLinks.ts).
          <span
            className="tc-message-html"
            {...messageBodyHandlers(openProfile)}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
        ) : (
          <span style={{ whiteSpace: 'pre-wrap' }}>{linkify(rendered.text ?? '')}</span>
        )
      )
    }
    if (content.msgtype === 'm.image' && encFile) {
      body = media.encrypted(content, encFile)
    } else if (content.msgtype === 'm.image' && parseMxc(mxc)) {
      body = media.image(mxc, content)
    } else if (clip) {
      // Before the booru reference: a clip is played, never drawn as a picture.
      body = media.clip(clip)
    } else if (ref) {
      // Hand the tag store the post this picture names, so the live read,
      // the blocklist and the withheld pop apply to it (seedBooruRef).
      if (ref.postId !== undefined) seedBooruRef(ref.mxc, ref.postId)
      body = media.booru(ref, content, words())
    } else {
      body = words()
    }
    // A filing reply from Neru-chan points at a BUR; the card under it reads
    // the BUR live and is where an admin decides it (client/booruBur.ts).
    const burId = burPointer(content, event.getSender())
    if (burId !== null) {
      body = (
        <>
          {body}
          <BurCard id={burId} />
        </>
      )
    }
    // Her reply to a creator's replacement: what happens to the old version,
    // and the creator's chance to change their mind (client/booruReplacement.ts).
    const replacementId = replacementPointer(content, event.getSender())
    if (replacementId !== null) {
      body = (
        <>
          {body}
          <ReplacementCard id={replacementId} />
        </>
      )
    }
  } else if (isPollStart(event)) {
    // A poll arrives as its own event type, so it is classified 'other' by
    // toItems and would otherwise render as `[m.poll.start]`.
    body = <PollBody client={client} room={client?.getRoom(event.getRoomId() ?? '') ?? null} event={event} />
  } else if (kind === 'encrypted') {
    // Not "Encrypted" -- WHY it is unreadable, and whether the user can do
    // anything about it (D-tp16). An unreadable message and a lost message look
    // identical from where the reader sits, so the difference between "verify
    // this device" and "this can never be recovered" has to be on the row.
    // Whether anything could have decrypted this. With the engine absent the
    // row must say so, not report a failure that never happened (E10).
    const why = explainUnreadable(event.decryptionFailureReason, !!client?.getCrypto())
    body = (
      <span
        style={{
          fontStyle: 'italic',
          opacity: why.outlook === 'pending' ? 0.55 : 0.75,
          color:
            why.outlook === 'actionable'
              ? 'var(--cpd-color-text-critical-primary, #d6483b)'
              : undefined,
        }}
      >
        {why.outlook === 'pending' ? '🔓' : '🔒'} {why.text}{/* ascii-ok: display glyph or label */}
      </span>
    )
  } else if (kind === 'redacted') {
    body = <span style={{ fontStyle: 'italic', opacity: 0.6 }}>(message deleted)</span>
  } else {
    body = (
      <span style={{ fontStyle: 'italic', opacity: 0.5 }}>
        [{event.getType()}]
      </span>
    )
  }

  return body
}

// W2.4's designed footer region: one wrapping flex row under the body, holding
// the reaction pills, the thread chip, and (W2.6) the receipts cluster.
//
// It renders NOTHING unless it has real content. It no longer carries the "+"
// affordance at all: a footer that existed only to hold a hover-revealed button
// had to grow from zero height on hover, which moved the row (and, because the
// timeline re-pins to the bottom while following, every row above it). The
// affordance now lives beside the body, where revealing it costs no height.
//
// A MEDIA row's pills live in its rail, so the footer skips them there.
function RowFooter({
  item,
  onOpenThread,
  pillsInRail = false,
}: {
  item: TimelineItem
  onOpenThread?: (roomId: string, rootId: string) => void
  pillsInRail?: boolean
}) {
  const { client } = useClient()
  const receipts = useReceipts()
  const roomId = item.event.getRoomId() ?? ''
  const isThreadRoot = item.event.isThreadRoot
  const hasReactions = (item.reactions?.length ?? 0) > 0
  const seenBy = receipts.get(item.id) ?? EMPTY_SEEN
  const showPills = hasReactions && !pillsInRail

  if (!showPills && !isThreadRoot && seenBy.length === 0) return null

  return (
    <div className="tc-row-footer">
      {showPills && roomId && <ReactionPills item={item} client={client} roomId={roomId} />}
      {isThreadRoot && <ThreadChip event={item.event} onOpen={onOpenThread} />}
      {seenBy.length > 0 && (
        <span style={{ marginLeft: 'auto', display: 'inline-flex' }}>
          <ReceiptCluster room={client?.getRoom(roomId) ?? null} userIds={seenBy} />
        </span>
      )}
    </div>
  )
}

// One grid cell: a static "pending upload" graphic as the background, with the
// thumbnail layered over it (transparentLoading, so the graphic shows through
// until the real image paints). A null / loading / failed slot shows the graphic.
function GalleryCell({ ev, onOpen }: { ev: MatrixEvent | null; onOpen?: () => void }) {
  const c = ev?.getContent()
  // An encrypted cell (a gallery sent in a direct message) carries `file`, not
  // `url`: shown by its sender's thumbnail when there is one, else whole.
  const encFile = c ? encryptedFileOf(c) : null
  const thumb = encFile ? encryptedThumbnailOf(c) : null
  const mxc = encFile ? ((thumb ? thumb.file.url : encFile.url) ?? '') : c && typeof c.url === 'string' ? c.url : ''
  // Popped out of its gallery when its booru post is withheld, and back in
  // when it is shown again (withheldMedia.ts). Jailed, it keeps its cell and
  // shows JAILED_TEXT there instead of the picture, which is never mounted.
  const phase = usePopPhase(encFile ? undefined : parseMxc(mxc)?.mediaId)
  const jailed = phase === 'jailed'
  const showImg = !!ev && !!parseMxc(mxc) && !jailed
  const popping = popClass(phase).trim()
  return (
    <div
      className={popping || undefined}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: 'var(--cpd-color-bg-subtle-secondary)',
      }}
    >
      {jailed ? (
        <div className="tc-jailed-cell" data-testid="jailed-picture">
          {JAILED_TEXT}
        </div>
      ) : (
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--cpd-color-text-secondary)',
          opacity: 0.4,
        }}
      >
        <svg
          width="34"
          height="34"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
      </div>
      )}
      {showImg && (
        <div style={{ position: 'absolute', inset: 0 }}>
          <AuthedImage
            mxc={mxc}
            file={encFile ? (thumb ? thumb.file : encFile) : undefined}
            mimetype={thumb ? thumb.mimetype : (imageMeta(ev!).mimetype ?? undefined)}
            width={360}
            roomId={ev?.getRoomId()}
            alt={typeof c?.body === 'string' ? c.body : undefined}
            fill
            lazy
            transparentLoading
            onClick={onOpen}
          />
          {ev && isGif(imageMeta(ev)) && <GifBadge />}
          {/* Gallery cells are small and tile tightly -- a count chip, not a
              strip, so the batch's geometry is untouched. */}
          {!encFile && <MediaTags mxc={mxc} roomId={ev?.getRoomId()} variant="chip" />}
        </div>
      )}
    </div>
  )
}

// Coalesced image batch (net.41chan.gallery). Three sender-chosen layouts:
//  - grid:  fixed-size square cells arranged by count (2/3 in a row, 4 as 2x2,
//           5 as a double-height cell on the left + a 2x2 on the right).
//  - stack: constant total height; N full-width rows split it (fewer = taller).
//  - strip: constant total width+height; N columns split it (fewer = wider).
// Cells fill their grid track; all geometry lives here. Caption (index-0) below.
const GALLERY_CELL = 118 // px square; 3 cols + 2 gaps = 360, matching stack/strip width
const GALLERY_GAP = 3

function GalleryBody({ cells, layout, thread }: { cells: (MatrixEvent | null)[]; layout: GalleryLayout; thread?: LightboxThread }) {
  const n = cells.length
  const { open } = useLightbox()
  // Present (non-null, valid) images in cell order, plus a map from cell index
  // to its position in that list, so clicking a cell opens the lightbox at the
  // right spot and prev/next steps through the batch's real images only.
  const present: LightboxItem[] = []
  const presentIndexByCell = new Map<number, number>()
  cells.forEach((ev, idx) => {
    // Built through the shared helper, which carries roomId -- without it the
    // gateway cannot resolve an mxc from an ENCRYPTED room, so those cells
    // opened to a broken viewer.
    const li = lightboxItem(ev)
    if (!li) return
    presentIndexByCell.set(idx, present.length)
    present.push(li)
  })
  let gridStyle: React.CSSProperties
  let cellPlacement: (idx: number) => React.CSSProperties = () => ({})

  if (layout === 'stack') {
    gridStyle = {
      display: 'grid',
      gridTemplateColumns: '1fr',
      gridTemplateRows: `repeat(${n}, 1fr)`,
      gap: GALLERY_GAP,
      width: 360,
      height: 300,
    }
  } else if (layout === 'strip') {
    gridStyle = {
      display: 'grid',
      gridTemplateColumns: `repeat(${n}, 1fr)`,
      gridTemplateRows: '1fr',
      gap: GALLERY_GAP,
      width: 360,
      height: 280,
    }
  } else if (n === 5) {
    gridStyle = {
      display: 'grid',
      gridTemplateColumns: `repeat(3, ${GALLERY_CELL}px)`,
      gridTemplateRows: `repeat(2, ${GALLERY_CELL}px)`,
      gap: GALLERY_GAP,
      width: 'max-content',
    }
    cellPlacement = (idx) => (idx === 0 ? { gridColumn: '1', gridRow: '1 / span 2' } : {})
  } else {
    const cols = n <= 3 ? n : 2
    gridStyle = {
      display: 'grid',
      gridTemplateColumns: `repeat(${cols}, ${GALLERY_CELL}px)`,
      gridAutoRows: `${GALLERY_CELL}px`,
      gap: GALLERY_GAP,
      width: 'max-content',
    }
  }

  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ ...gridStyle, borderRadius: 8, overflow: 'hidden' }}>
        {cells.map((ev, idx) => (
          <div
            key={ev?.getId() ?? `empty-${idx}`}
            style={{ position: 'relative', minWidth: 0, ...cellPlacement(idx) }}
          >
            <GalleryCell
              ev={ev}
              onOpen={
                presentIndexByCell.has(idx)
                  ? () => open(present, presentIndexByCell.get(idx)!, thread)
                  : undefined
              }
            />
          </div>
        ))}
      </div>
    </div>
  )
}

// The words that came with a picture (launch-polish L26). Drawn by the ROW,
// under the picture and its rail together, for a single picture, an encrypted
// one and a gallery alike -- one place, so the three cannot drift again. Inside
// the body column it would widen that column and push the reactions off the
// picture's edge (L6); under the whole line it costs them nothing.
function MediaCaption({ content }: { content: IContent }) {
  const openProfile = useProfileOpener()
  const caption = renderMessageBody(content)
  return (
    <div className="tc-media-caption">
      {caption.html !== undefined ? (
        // Sanitized by DOMPurify in renderMessageBody -- safe to inject.
        <span
          className="tc-message-html"
          {...messageBodyHandlers(openProfile)}
          dangerouslySetInnerHTML={{ __html: caption.html }}
        />
      ) : (
        <span style={{ whiteSpace: 'pre-wrap' }}>{linkify(caption.text ?? '')}</span>
      )}
    </div>
  )
}

// "N replies" chip under a thread-root message. Reads the live reply count from
// the event's Thread and re-renders on thread updates. Click-to-open wiring lands
// in Phase 2 (an onOpen prop threaded from App to open the thread panel).
function ThreadChip({ event, onOpen, plain = false }: { event: MatrixEvent; onOpen?: (roomId: string, rootId: string) => void; plain?: boolean }) {
  const thread = event.getThread()
  const [count, setCount] = useState(thread?.length ?? 0)

  useEffect(() => {
    if (!thread) return
    const update = () => setCount(thread.length)
    update()
    thread.on(ThreadEvent.Update, update)
    thread.on(ThreadEvent.NewReply, update)
    return () => {
      thread.off(ThreadEvent.Update, update)
      thread.off(ThreadEvent.NewReply, update)
    }
  }, [thread])

  if (!thread || count < 1) return null
  const openIt = () => {
    const rootId = event.getId()
    const roomId = event.getRoomId()
    if (rootId && roomId && onOpen) onOpen(roomId, rootId)
  }
  // IRC style: the count as words on the line, nothing drawn round it.
  if (plain) {
    return (
      <button type="button" className="tc-irc-link" onClick={openIt}>
        [{count} {count === 1 ? 'reply' : 'replies'}]
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={openIt}
      style={{
        alignSelf: 'flex-start',
        fontSize: 12,
        padding: '2px 8px',
        borderRadius: 12,
        border: '1px solid var(--cpd-color-border-interactive-secondary, #444)',
        background: 'var(--cpd-color-bg-subtle-secondary)',
        color: 'var(--cpd-color-text-secondary)',
        cursor: 'pointer',
      }}
    >
      💬 {count} {count === 1 ? 'reply' : 'replies'}{/* ascii-ok: display glyph or label */}
    </button>
  )
}

// W6.1 -- a date marker. A separate component branched at the CALL SITE, not a
// branch inside Row: an early return above Row's hooks would break the
// rules-of-hooks order, and a separator is not a message anyway -- it has no
// pillbox, no action bar, no footer, and is not a target for any verb.
export function DaySeparator({ item }: { item: TimelineItem }) {
  const ts = item.dayTs ?? item.event.getTs()
  return (
    <div className="tc-day-separator" role="separator">
      <span>
        {new Date(ts).toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}
      </span>
    </div>
  )
}

// W2.1 -- the reply pill above a reply's body: who was answered, a one-line
// preview, and click-to-jump to the original.
//
// The preview is deliberately plain text (eventPreview), never the rendered
// HTML -- a pill is chrome, and injecting message markup into chrome is how a
// formatted body escapes the message area.
function ReplyPill({ replyTo }: { replyTo: ReplyRef }) {
  const { client } = useClient()
  const { jump, canPaginate } = useJump()
  const [jumping, setJumping] = useState(false)

  const target = replyTo.event
  // Unresolved: the original is outside the loaded window. Say so honestly
  // rather than rendering a pill that looks like a real quote.
  const senderId = target?.getSender() ?? null
  const member = senderId
    ? client?.getRoom(target?.getRoomId() ?? '')?.getMember(senderId) ?? null
    : null
  const name = member?.name || senderId || 'a message'
  const preview = target ? eventPreview(target, 80) : 'Original not loaded'

  // Nothing to jump to and no way to find it -> render inert, not a dead link.
  const jumpable = !!target || canPaginate

  const onClick = () => {
    if (!jumpable || jumping) return
    setJumping(true)
    void jump(replyTo.eventId).finally(() => setJumping(false))
  }

  return (
    <button
      type="button"
      className="tc-reply-pill"
      onClick={onClick}
      disabled={!jumpable}
      title={jumpable ? 'Jump to the message being replied to' : 'Original message not loaded'}
      aria-label={`Replying to ${name}: ${preview}`}
    >
      <span className="tc-reply-pill-arrow" aria-hidden="true">
        {'↱'}{/* ascii-ok: display glyph or label */}
      </span>
      <span className="tc-reply-pill-name">{name}</span>
      <span className="tc-reply-pill-text">{jumping ? 'Searching...' : preview}</span>
    </button>
  )
}

// The sender drawn as ONE user line, for a narrow panel.
//
// Same four slots as the member list, from the same template, so a person is
// recognisably the same person in the list and in a thread. The room-specific
// parts are decided here because only a row knows them: the guild decoration,
// and the honorific from this room's power level.
//
// THE SAME RANK RULE AS THE MEMBER LIST (members.ts shownHonorific, operator
// 2026-10-19): the rank held in this room at full strength; with none here,
// the highest rank held in another space room, dimmed -- so a + given in
// #botsbotsbots is seen, faintly, wherever its holder speaks.
function SenderUserLine({
  userId,
  name,
  avatarMxc,
  presence,
  powerLevel,
  roomId,
  onOpenProfile,
  onOpenInteractions,
}: {
  userId: string
  name: string
  avatarMxc: string | null
  presence?: PresenceState
  powerLevel?: number
  roomId: string
  onOpenProfile?: (userId: string, x: number, y: number) => void
  onOpenInteractions?: (userId: string, x: number, y: number) => void
}) {
  const dec = displayDecoration(userId)
  const elsewhere = useLevelElsewhere(userId, roomId)
  const shown = shownHonorific(powerLevel ?? null, [elsewhere])
  const honorific = shown.glyph
  return (
    <div
      className="tc-ident-row tc-ident-row-narrow"
      data-user-anchor={userId}
      {...personGestures(userId, onOpenInteractions, onOpenProfile)}
    >
      <UserLine
        userId={userId}
        // The decoration is part of the NAME, concatenated with no separator
        // of its own -- see displayDecoration.ts.
        name={decoratedName(name, dec)}
        avatarMxc={avatarMxc}
        presence={presence}
        honorific={honorific}
        honorificColor={honorific && !shown.here ? 'var(--cpd-color-text-secondary)' : undefined}
        size="md"
      >
        {dec.guild !== null && <span className="tc-ident-guild">{dec.guild}</span>}
      </UserLine>
    </div>
  )
}
