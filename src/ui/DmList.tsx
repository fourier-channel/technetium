import { useState, type ComponentProps } from 'react'
import type { Room } from 'matrix-js-sdk'
import { useClient } from '../client/clientContextValue'
import { isDirect } from '../client/roomClass'
import { adoptDm, pendingDmInviter } from '../client/dm'
import { configureRoomEncryptionNow } from '../client/roomEncryptionConfig'
import { reportAlways } from '../client/report'
import { describeRoomInviteError, inviteOffered } from '../client/dmInvite'
import type { TreeNode } from '../client/spaces'
import { useRoomListSettings, nextDmFilter } from './roomListSettings'
import { useReducedMotion } from './reducedMotion'
import { useNavShared } from './navShared'
import { useInterfacePrefs } from '../client/interfaceStore'
import { DM_AVATAR, dmAlert, dmFaceBadge, dmFaceBadgeStyle, dmFaceStyle, dmSectionOpen, dmStripRooms, dmTitle, dmWaitingRooms, type DmFold } from './dmStrip'
import { EpicycleReveal, RoomIcon } from './RoomIcon'
import { RoomContextMenu } from './RoomContextMenu'
import { UserPicker } from './UserPicker'
import { PullTab } from './PullTab'

// ---------------------------------------------------------------------------
// The Direct Messages section, in the USER list (launch-polish L30, operator
// 2026-10-08): "We're also going to take a radical step and move DMs from the
// room list and put them in the user list. You're only going to be having
// conversations with people in the server, so kinda silly for them to be with
// the rooms, even though yes technically they are rooms."
//
// Moved whole from NavTree.tsx, not redrawn: the stadium that opens into a
// rounded rectangle (2026-10-05), the faces and their waiting glow, the
// Recent / Favorites Only / All filter, a closed section still showing every
// conversation with something waiting, an invited face accepting on click, and
// right click opening the CONVERSATION's menu -- the only home of close, mute
// and favourite (L23: these faces stand for a conversation, not a person).
//
// The rows are the tree's orphan rooms -- every joined or invited room in no
// space -- read from the one shared tree (navShared.ts), never a second copy.
// ---------------------------------------------------------------------------

// The Members tab, glowing while a conversation is waiting and the user list
// is put away. The room list's closed section kept a waiting face visible; a
// closed PANEL shows nothing at all, so without this a new message would reach
// nobody who had tucked the list away -- the pulse the section exists for.
export function MembersPullTab(props: Omit<ComponentProps<typeof PullTab>, 'waiting'>) {
  const { nav, notifs } = useNavShared()
  const { isMutedNow } = useRoomListSettings()
  const waiting = !props.open && dmWaitingRooms(nav.tree?.orphanRooms ?? [], notifs, isMutedNow).length > 0
  return <PullTab {...props} waiting={waiting} label={waiting ? `${props.label} -- a message is waiting` : props.label} />
}

// Stable empty set for the no-client case, so the identity does not churn.
const EMPTY_ROOM_IDS: ReadonlySet<string> = new Set()

// `openRoomId` is the conversation the DM window holds, or null when it is
// closed (tc.111). A prop, not a read of the layout here, so the L30 harness
// can mount the list without a SpaceProvider.
export function DmList({ onSelectRoom, openRoomId = null }: {
  onSelectRoom: (room: Room) => void
  openRoomId?: string | null
}) {
  const { client } = useClient()
  const { nav, notifs } = useNavShared()
  const { animationsEnabled, isMutedNow, isFavorite, dmFilter, setDmFilter } = useRoomListSettings()
  const reduced = useReducedMotion()
  const animate = animationsEnabled && !reduced
  const [dmFold, setDmFold] = useState<DmFold | null>(null)
  const [dmRevealKey, setDmRevealKey] = useState(0)
  const [menu, setMenu] = useState<{ node: TreeNode; x: number; y: number; conversation: boolean } | null>(null)
  const [inviteNode, setInviteNode] = useState<TreeNode | null>(null)
  const [inviteNotice, setInviteNotice] = useState<string | null>(null)
  const rooms = nav.tree?.orphanRooms ?? []
  const waitingIds = dmWaitingRooms(rooms, notifs, isMutedNow).map((n) => n.roomId)
  // The person's alert choices (board #1373), in Interface Options' account
  // data so they follow them to every device.
  const { prefs: io, update: updateIo } = useInterfacePrefs(client)
  const dmOpen = dmSectionOpen(dmFold, waitingIds, io.dmExpand)
  const alert = dmAlert(waitingIds.length, io, animate)
  // Which rooms are DMs, asked of the server's own verdict first (isDirect:
  // the create event's stamp, then m.direct). Recomputed each render: a memo
  // keyed on the client would never see a new DM.
  const dmIds = client
    ? new Set(client.getRooms().filter((r) => isDirect(client, r)).map((r) => r.roomId))
    : EMPTY_ROOM_IDS
  // A row right-clicked here is one of the conversation windows whatever the
  // room classifier makes of it -- see RoomContextMenu for the two kinds the
  // classifier correctly refuses to call DMs that still need closing.
  const onContext = (node: TreeNode, e: React.MouseEvent, conversation: boolean) => {
    e.preventDefault()
    setMenu({ node, x: e.clientX, y: e.clientY, conversation })
  }

  return (
    <>
    {/* Direct Messages: a top pill; expanded, DMs are icon-only, wrapping
        horizontally, and pushing the member rows down (intended reflow). */}
    {rooms.length > 0 && (
      <div
        data-prov="dm-strip"
        data-dm-drop=""
        style={{
          margin: '2px 4px 6px',
          // The whole section is ONE container that grows downwards, on the
          // grid-row transition below; what sits under it (the + DM button,
          // MemberList.tsx) travels down with its edge, never a jump. Its
          // corner is the pill's, the tag tile's (Developer 2026-12-13, board
          // #1373, the pill makeover; it replaces the 2026-10-05 stadium).
          border: '1px solid var(--tc-pill-line)',
          borderRadius: 'var(--tc-pill-radius)',
          // Deliberately NOT overflow:hidden. The waiting glow reaches ~16px
          // past a face, and a face near the pill's edge would have had its
          // glow sliced off by the corner -- clipping the one thing the strip
          // exists to show. Nothing inside paints its own background, so the
          // rounded corners stay clean without it. The body's own collapse
          // clip lives on the grid row below.
          background: dmOpen ? 'var(--cpd-color-bg-subtle-secondary)' : 'transparent',
          transition: animate ? 'background-color 240ms ease' : undefined,
        }}
      >
        <button
          type="button"
          className="tc-dm-head"
          data-jiggle={alert.jiggle || undefined}
          data-light={alert.light || undefined}
          data-beat={alert.beat || undefined}
          aria-expanded={dmOpen}
          onClick={() => {
            if (!dmOpen) setDmRevealKey((k) => k + 1) // replay icon reveals on open
            setDmFold({ open: !dmOpen, waitingAtClick: waitingIds })
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            width: '100%',
            // One fixed height, border-box: the collapsed pill's.
            boxSizing: 'border-box',
            height: 'var(--tc-dm-head-h)',
            padding: '0 10px',
            // The section is the CONTAINER; this is its header face.
            borderRadius: 0,
            cursor: 'pointer',
            border: 'none',
            background: 'transparent',
            color: 'var(--cpd-color-text-secondary)',
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: 0.4,
            textTransform: 'lowercase',
          }}
        >
          <span style={{ fontSize: 9, opacity: 0.7 }}>{dmOpen ? '▾' : '▸'}</span>{/* ascii-ok: display glyph or label */}
          Direct Messages
          {alert.light && <span className="tc-dm-lamp" aria-hidden="true" />}
          <span style={{ marginLeft: 'auto', opacity: 0.7 }}>{rooms.length}</span>
        </button>
        <div
          style={{
            display: 'grid',
            gridTemplateRows: dmOpen || dmWaitingRooms(rooms, notifs, isMutedNow).length > 0 ? '1fr' : '0fr',
            transition: animate ? 'grid-template-rows 240ms ease' : undefined,
          }}
        >
          <div style={{ overflow: 'hidden', minHeight: 0 }}>
            {dmOpen && (
              <button
                type="button"
                className="tc-head-pill tc-dm-filter"
                onClick={() => setDmFilter(nextDmFilter(dmFilter))}
                title={'Cycle which conversations show: Recent -> Favorites Only -> All'}
              >
                {dmFilter === 'recent' ? 'Recent' : dmFilter === 'favorites' ? 'Favorites Only' : 'All'}
              </button>
            )}
            {dmOpen && (
              <div className="tc-dm-alerts" role="group" aria-label="On a new message">
                <span className="tc-dm-alerts-label">On a new message</span>
                {([
                  ['dmExpand', 'Expand', 'Open this section by itself when a message arrives'],
                  ['dmAnimate', 'Animate', 'Jiggle the Direct Messages button until you read it'],
                  ['dmLight', 'Light', 'Light an orange lamp on the button, and glow, until you read it'],
                ] as const).map(([key, label, title]) => (
                  <button
                    key={key}
                    type="button"
                    className="tc-head-pill"
                    aria-pressed={io[key]}
                    title={title}
                    onClick={() => updateIo((p) => ({ ...p, [key]: !p[key] }))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {/* gap widened from 7 (operator: too tightly packed). */}
            {/* Padding is set by the GLOW, not the face: it reaches ~16px,
                so a tighter inset would let it touch the pill's border. */}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 13, padding: '10px 12px 12px' }}>
              {(dmOpen
                ? dmStripRooms(rooms, dmFilter, isFavorite, notifs, isMutedNow)
                : dmWaitingRooms(rooms, notifs, isMutedNow)
              ).map((node) => {
                // A DM is drawn as the PERSON on the other end. Reduced to
                // icons, a DM has nothing else to identify it: DM rooms
                // almost never carry an avatar of their own, so the room
                // avatar path left every one of them as a generic initial.
                const isDm = dmIds.has(node.roomId)
                const counts = isMutedNow(node.roomId) ? undefined : notifs.get(node.roomId)
                const invited = node.membership === 'invite'
                // A DM invite is a personal summons: ping-grade, not merely
                // unread. It carries no server-side count, so membership is
                // the whole signal.
                const unread = invited || (counts?.total ?? 0) > 0
                const ping = invited || (counts?.highlight ?? 0) > 0
                // The count, drawn: the title alone never reached a phone.
                const badge = dmFaceBadge(counts, node.membership)
                return (
                  <button
                    key={`${node.roomId}:${dmRevealKey}`}
                    type="button"
                    onClick={async () => {
                      // Cache-revived nodes carry room: null until the live
                      // refresh lands; resolve by id at click time so the
                      // click is never a silent no-op (seen live 2026-09-05).
                      // Opening an invited conversation means accepting it:
                      // the invite was personal, and the click is the answer.
                      if (node.membership === 'invite' && client) {
                        // Read the is_direct flag BEFORE the join replaces
                        // our member event, then mirror the inviter's
                        // m.direct entry -- without this the accepted DM is
                        // a DM for one side only (seen live 2026-09-05:
                        // ticker and room-chrome on the acceptor's side).
                        const inviter = pendingDmInviter(client, node.roomId)
                        try {
                          await client.joinRoom(node.roomId)
                        } catch (err) {
                          reportAlways('dm: accept invite', err)
                          return
                        }
                        if (inviter) await adoptDm(client, inviter, node.roomId)
                        // Joining an already-encrypted room does not build
                        // the outbound encryptor on its own; do it so the
                        // first reply does not fail (roomEncryptionConfig.ts).
                        // NOT awaited: opening the conversation must never
                        // wait on key setup, and the SDK re-resolves members
                        // on send anyway.
                        void configureRoomEncryptionNow(client, node.roomId, { waitForUserId: inviter })
                      }
                      const live = client?.getRoom(node.roomId) ?? node.room ?? null
                      if (live) onSelectRoom(live)
                    }}
                    onContextMenu={(e) => onContext(node, e, true)}
                    title={dmTitle(node, isDm, counts)}
                    style={dmFaceStyle({ ping, unread, open: node.roomId === openRoomId })}
                    aria-current={node.roomId === openRoomId ? 'true' : undefined}
                    className={ping ? 'tc-dm-waiting tc-dm-waiting--ping' : unread ? 'tc-dm-waiting' : undefined}
                  >
                    <EpicycleReveal seed={node.roomId} size={DM_AVATAR} play={animate}>
                      <RoomIcon node={node} size={DM_AVATAR} isDm={isDm} />
                    </EpicycleReveal>
                    {badge && (
                      <span aria-hidden="true" className="tc-dm-badge" style={dmFaceBadgeStyle(ping)}>
                        {badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    )}
      {menu && (
        <RoomContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          conversation={menu.conversation}
          onClose={() => setMenu(null)}
          onInvite={
            // Offered only where the room itself says this viewer may invite
            // -- the power question answered by room state, not by role --
            // and never into a direct message that already holds two.
            menu.node.membership === 'join' && menu.node.room && client && inviteOffered(menu.node.room, client.getUserId() ?? '')
              ? () => setInviteNode(menu.node)
              : undefined
          }
        />
      )}
      {inviteNode && client && (
        <UserPicker
          client={client}
          title={`Invite to: ${inviteNode.name}`}
          actionLabel="Inviting"
          excludeFromRoom={inviteNode.room}
          onPick={(userId) => {
            const run = async () => {
              try {
                await client.invite(inviteNode.roomId, userId)
                setInviteNotice('Invite sent.')
              } catch (err) {
                setInviteNotice(describeRoomInviteError(err, inviteNode.room))
              }
              setInviteNode(null)
            }
            void run()
          }}
          onClose={() => setInviteNode(null)}
        />
      )}
      {inviteNotice && (
        <div className="tc-dm-notice" role="status" onClick={() => setInviteNotice(null)}>
          {inviteNotice}
        </div>
      )}
    </>
  )
}
