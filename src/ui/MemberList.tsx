import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Room } from 'matrix-js-sdk'
import { useClient } from '../client/clientContextValue'
import { startDm } from '../client/dm'
import { recordDmNotice } from '../client/dmNotice'
import { describeInviteError } from '../client/userDirectory'
import { describeRoomInviteError, dmIsFull, inviteOffered } from '../client/dmInvite'
import { UserPicker } from './UserPicker'
import { findExistingDm } from '../client/dm'
import { dropAction } from '../client/dragToDm'
import { useInterfacePrefs } from '../client/interfaceStore'
import { setDropHost } from './personDrag'
import { DmDropPrompt, PersonDragGhost, type DropPhase } from './DmDropPrompt'
import { PersonCard } from './PersonCard'
import { personGestures, type PersonOpener } from './personGesture'
import { usePersonOpeners } from './personRouter'
import { usePresence } from '../client/usePresence'
import type { PresenceState } from '../client/presence'
import { useMembers } from '../client/useMembers'
import { compareByStanding, honorificFor, maxPower, shownHonorific, type MergedMember } from '../client/members'
import { useFlipList } from './flip'
import { usePopEnter } from './pop'
import { playStaticBurst } from '../client/soundEffects'
import { happenedWhileLive, soundGate } from '../client/soundGate'
import { staticBurstPlan } from './soundCues'
import { UserLine } from './UserLine'
import { DmList } from './DmList'
import { useSpace } from './spaceContext'
import { MEMBER_SCALE_MAX, MEMBER_SCALE_MIN } from './space'
import { useReducedMotion } from './reducedMotion'
import { useRoomListSettings } from './roomListSettings'
import {
  densityOverridden,
  effectiveDensity,
  honorificPulses,
  presentIn,
  useMemberDensity,
  type MemberDensity,
} from './memberListDisplay'

type Mode = 'room' | 'all' | 'all-highlight'

// Color per honorific tier. Dimmed variant signals "authority elsewhere".
//
// Set from formant directly rather than from Compound's state tokens. These are
// PRIVILEGE TIERS, not states: an owner is not a "success", a moderator is not
// an "info", and a voiced user is certainly not a "warning". Borrowing those
// semantics is the inversion beatrender.py warns about -- "orange is not a
// warning ... mapping this onto --mod-warn-fg would have inverted it, which is
// very nearly what standardising this surface did" (operator ruling
// 2026-09-01). A descending ramp that claims nothing false instead: the brand
// accent, then the colour that means activity happens here, then plain meta.
const HONOR_COLOR: Record<string, string> = {
  '~': 'var(--mod-accent)', // owner
  '@': 'var(--mod-active-fg)', // op/mod
  '+': 'var(--mod-meta-fg)', // voice
}

export function MemberList({
  room,
  onOpenRoom,
  onSelectRoom,
  width = 220,
}: {
  room: Room | null
  // Navigates to a room by id -- how "start a DM" actually OPENS the DM.
  onOpenRoom?: (roomId: string) => void
  // Opens a conversation from the Direct Messages section (L30).
  onSelectRoom?: (room: Room) => void
  // From the layout; 220 is the preset.
  width?: number
}) {
  // The scale lives on Space, so it rides the UI-export number: a layout sent
  // to someone else arrives at the size it was set to.
  const { space, setMemberScale, dockRoom } = useSpace()
  const memberScale = space.memberScale

  const { client } = useClient()
  const members = useMembers(client)
  // Drag a person onto the DM panel (board #1373 item 4, client/dragToDm.ts).
  // This panel is the drop host: it holds the DM section and the way to
  // start a conversation, and the person's choice to be asked first.
  const { prefs: io } = useInterfacePrefs(client)
  const [dropAsk, setDropAsk] = useState<{ userId: string; x: number; y: number; phase: DropPhase } | null>(null)
  const createDropDm = (userId: string, x: number, y: number) => {
    if (!client) return
    setDropAsk({ userId, x, y, phase: { kind: 'busy' } })
    void (async () => {
      try {
        const result = await startDm(client, userId)
        recordDmNotice(result.roomId, result.encryption)
        setDropAsk(null)
        onOpenRoom?.(result.roomId)
      } catch (err) {
        // The server's own reason, left up until dismissed (G-tc05).
        console.error('[dm] drop could not start a conversation', err)
        setDropAsk({ userId, x, y, phase: { kind: 'error', message: describeInviteError(err) } })
      }
    })()
  }
  const onDrop = useRef<(userId: string, x: number, y: number) => void>(() => {})
  useEffect(() => {
    onDrop.current = (userId, x, y) => {
      if (!client) return
      const act = dropAction({
        userId,
        me: client.getUserId(),
        existingRoomId: findExistingDm(client, userId),
        confirm: io.dmDropConfirm,
      })
      if (act.kind === 'open') onOpenRoom?.(act.roomId)
      else if (act.kind === 'ask') setDropAsk({ userId, x, y, phase: { kind: 'ask' } })
      else if (act.kind === 'create') createDropDm(userId, x, y)
    }
  })
  useEffect(() => {
    if (!client || !onOpenRoom) return
    return setDropHost({ me: client.getUserId(), drop: (u, x, y) => onDrop.current(u, x, y) })
  }, [client, onOpenRoom])
  // U9. The panel's own display switch, and the low-animation state that
  // overrides it. Both are read here and handed down, so a row never has to
  // ask twice and the two cannot disagree between rows.
  const { pref: densityPref, toggle: toggleDensity } = useMemberDensity()
  const reduced = useReducedMotion()
  const { animationsEnabled, soundEnabled, soundVolume } = useRoomListSettings()
  const lowAnimation = reduced || !animationsEnabled
  const density = effectiveDensity(densityPref, lowAnimation)
  const overridden = densityOverridden(densityPref, lowAnimation)
  const [mode, setMode] = useState<Mode>('all-highlight')
  const [picker, setPicker] = useState<'dm' | 'invite' | null>(null)
  // One-line result of the last invite/DM. Errors here are the server's own
  // words -- a 403 means insufficient power level and should say so.
  const [notice, setNotice] = useState<string | null>(null)
  // W4.2 -- the open profile card, anchored where the row was clicked.
  const [profile, setProfile] = useState<{ x: number; y: number; userId: string } | null>(null)
  // The chat actions for the room being viewed live with its timeline; the
  // list borrows them rather than growing its own (L23, personRouter.ts).
  const roomOpeners = usePersonOpeners(room?.roomId)
  const listRef = useRef<HTMLDivElement>(null)

  // Rosters need no fetching here: sliding sync carries every room's members
  // and each change as it happens (ROSTERS in client/slidingSync.ts). That
  // replaced a background /members pass and a once-a-minute re-poll of every
  // room, which existed only because joins never reached room state.
  // Arrivals animate in via the FLIP + pop below.

  const inRoom = (m: MergedMember) =>
    room ? room.roomId in m.powerByRoom : false

  let shown: MergedMember[]
  if (mode === 'room') {
    shown = room ? members.filter(inRoom) : []
  } else {
    shown = members
  }

  // Honorific tier first, then alphabetical within a tier (W4.1). The FLIP +
  // pop machinery below animates the reorder for free.
  shown = [...shown].sort(compareByStanding)

  // Presence for exactly the rows on screen. Absent = the server said nothing,
  // which is NOT offline (W4.5).
  const presence = usePresence(client, shown.map((m) => m.id))

  // One animation system for every order/membership change: the rows that MOVED
  // slide to their new slot (useFlipList -- the "push"), and rows that just
  // ARRIVED pop into the opened gap (usePopEnter). orderKey changes only on a
  // real change, so stat-only re-renders don't animate.
  const orderKey = shown.map((m) => m.id).join('|')
  useFlipList(listRef, orderKey)
  // The pop's sound: a burst of radio static as the newcomers pop, silent
  // with sound off (Developer, 2026-12-03; soundCues.ts).
  const lastStatic = useRef(-Infinity)
  // Read in onPop, after the render that put the rows up (G-tc01). A LAYOUT
  // effect declared before usePopEnter's, so it is current when that one runs.
  const membersById = useRef(new Map<string, MergedMember>())
  useLayoutEffect(() => {
    membersById.current = new Map(members.map((m) => [m.id, m]))
  }, [members])
  //
  // Only for someone who JOINED while the sync was live: a roster arriving at
  // load, or the list switching to another room's people, pops rows too, and
  // that is nobody arriving (client/soundGate.ts).
  const onPop = useCallback(
    (_count: number, leadMs: number, spanMs: number, ids: readonly string[]) => {
      if (!soundEnabled || !(soundVolume > 0) || !client) return
      const now = Date.now()
      const gate = soundGate()
      const arrived = ids.some((id) => {
        const m = membersById.current.get(id)
        return !!m && Object.keys(m.powerByRoom).some((rid) =>
          happenedWhileLive(gate, client.getRoom(rid)?.getMember(id)?.events.member?.getTs(), now))
      })
      if (!arrived) return
      const plan = staticBurstPlan(leadMs, spanMs, now - lastStatic.current)
      if (!plan) return
      lastStatic.current = now
      playStaticBurst(plan, soundVolume)
    },
    [soundEnabled, soundVolume, client],
  )
  usePopEnter(listRef, orderKey, onPop)

  // Pending knocks, surfaced to anyone whose power can act on them. This is
  // the missing half of "request access": the knock itself always worked
  // server-side; nothing ever SHOWED it to someone who could answer. Approve
  // is an invite (a knocker with an invite may join); deny is the kick,
  // which is how Matrix rejects a knock.
  const myId = client?.getUserId() ?? ''
  const knockers = room ? room.getMembersWithMembership('knock') : []
  // Approving a knock is an invite, so a full direct message cannot.
  const canApprove = !!(room && client && inviteOffered(room, myId))
  const myPower = room?.getMember(myId)?.powerLevel ?? 0
  const canDeny = !!(room && room.currentState.hasSufficientPowerLevelFor('kick', myPower))
  const answerKnock = (userId: string, approve: boolean) => {
    if (!room || !client) return
    const run = async () => {
      try {
        if (approve) await client.invite(room.roomId, userId)
        else await client.kick(room.roomId, userId, 'Request declined')
        setNotice(approve ? 'Approved -- they can join now.' : 'Request declined.')
      } catch (err) {
        setNotice(approve ? describeRoomInviteError(err, room) : describeInviteError(err))
      }
    }
    void run()
  }

  return (
    <div
      style={{
        width,
        flexShrink: 0,
        // The border inside the width: on a phone, where the list is the
        // whole screen, it was 1px past the edge.
        boxSizing: 'border-box',
        borderLeft: '1px solid rgba(128,128,128,0.25)',
        display: 'flex',
        flexDirection: 'column',
        color: 'var(--cpd-color-text-primary)',
      }}
    >
      <div className="tc-panel-head" style={{ display: 'flex', gap: 2, padding: 6, alignItems: 'center' }}>
        <ModeBtn active={mode === 'room'} onClick={() => setMode('room')}>Room</ModeBtn>
        <ModeBtn active={mode === 'all'} onClick={() => setMode('all')}>All</ModeBtn>
        <ModeBtn active={mode === 'all-highlight'} onClick={() => setMode('all-highlight')}>Nearby</ModeBtn>
        {/* The display switch, ON the panel rather than buried in settings --
            it changes what this panel looks like and nothing else. */}
        <button
          type="button"
          className="tc-head-pill tc-density-btn"
          aria-pressed={density === 'rich'}
          title={
            overridden
              ? 'Low-animation mode is on, so the compact list is in force. Turn animations back on to use the full one.'
              : density === 'rich'
                ? 'Full list: avatars and spacing. Click for the compact one.'
                : 'Compact list. Click for avatars and spacing.'
          }
          onClick={toggleDensity}
        >
          {density === 'rich' ? 'Full' : 'Compact'}
        </button>
      </div>
      {/* SCALE. Moves the lamp, the honorific, the avatar and the name
          together -- one control rather than four, because they are read as
          one row and drifting apart makes the column ragged. It writes
          straight into Space, so the change is visible while dragging and is
          saved with everything else in the layout number. */}
      <label className="tc-member-scale" title="Size of the member row: lamp, rank, avatar and name together">
        <span aria-hidden="true">A</span>
        <input
          type="range"
          min={MEMBER_SCALE_MIN}
          max={MEMBER_SCALE_MAX}
          step={0.05}
          value={memberScale}
          aria-label="Member list scale"
          onChange={(e) => setMemberScale(Number(e.target.value))}
          onDoubleClick={() => setMemberScale(1)}
        />
        <span className="tc-member-scale-val">{Math.round(memberScale * 100)}%</span>
      </label>
      {/* A switch that silently does nothing is worse than no switch: with
          motion turned down, flipping to Full would otherwise look broken. */}
      {overridden && (
        <div
          style={{
            fontSize: 10,
            padding: '0 8px 4px',
            color: 'var(--cpd-color-text-secondary)',
            opacity: 0.8,
          }}
        >
          Compact, because animations are off.
        </div>
      )}

      {/* No invite into a direct message that already holds two. */}
      {room && !dmIsFull(room) && (
        <div style={{ display: 'flex', gap: 4, padding: '0 6px 6px' }}>
          <button
            type="button"
            onClick={() => setPicker('invite')}
            title="Invite someone to this room"
            style={miniBtn}
          >
            + Invite
          </button>
        </div>
      )}

      {/* Your conversations (L30): they moved here from the room list,
          because every one of them is with a person on this server. The
          button that starts one sits UNDER them (Developer 2026-12-13, board
          #1373) and rides down with the section's edge as it opens. */}
      {onSelectRoom && (
        <DmList
          onSelectRoom={onSelectRoom}
          // Marked only while the window is open: a closed dock still remembers
          // its room, and a face lit for a hidden window would be a lie.
          openRoomId={space.leaves.dock.open ? dockRoom?.roomId ?? null : null}
        />
      )}
      <div style={{ display: 'flex', gap: 4, padding: '0 6px 6px' }}>
        <button
          type="button"
          className="tc-head-pill tc-dm-start"
          // Also a drop zone: with no conversation yet there is no section to drop on.
          data-dm-drop=""
          onClick={() => setPicker('dm')}
          title="Start a direct message"
        >
          + DM
        </button>
      </div>

      {room && canApprove && knockers.length > 0 && (
        <div style={{ padding: '0 6px 6px' }}>
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: 0.4,
              textTransform: 'lowercase',
              color: 'var(--tc-unread, #ff9628)',
              padding: '2px 2px 4px',
            }}
          >
            Requesting access
          </div>
          {knockers.map((m) => (
            <div
              key={m.userId}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 2px', fontSize: 12 }}
            >
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.userId}>
                {m.name || m.userId}
              </span>
              <button type="button" style={miniBtn} onClick={() => answerKnock(m.userId, true)}>
                Approve
              </button>
              {canDeny && (
                <button type="button" style={miniBtn} onClick={() => answerKnock(m.userId, false)}>
                  Deny
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {profile && client && (
        <PersonCard
          client={client}
          target={profile}
          room={room}
          member={members.find((m) => m.id === profile.userId)}
          presence={presence.get(profile.userId)}
          onOpenRoom={onOpenRoom}
          onClose={() => setProfile(null)}
        />
      )}

      {picker && client && (
        <UserPicker
          client={client}
          title={picker === 'dm' ? 'Start a direct message' : 'Invite to this room'}
          actionLabel={picker === 'dm' ? 'Opening' : 'Inviting'}
          excludeFromRoom={picker === 'invite' ? room : null}
          // Only meaningful for the DM picker: W3.8 reuses an existing DM
          // rather than creating a second one, and the user could not tell
          // that was going to happen until after they clicked.
          existingDmWith={
            picker === 'dm' && client
              ? (userId) => findExistingDm(client, userId) !== null
              : undefined
          }
          onPick={(userId) => {
            const run = async () => {
              try {
                if (picker === 'dm') {
                  const result = await startDm(client, userId)
                  // The decision was being returned and dropped, which is exactly how a
                  // DM created in the clear ended up looking like one created encrypted.
                  recordDmNotice(result.roomId, result.encryption)
                  setNotice(
                    result.existing
                      ? 'You already have a direct message with them -- opening it.'
                      : 'Direct message created.',
                  )
                  // Both notices say "opening" -- this is the opening. Without
                  // it the DM existed but the pane stayed on select-a-room.
                  onOpenRoom?.(result.roomId)
                } else if (room) {
                  await client.invite(room.roomId, userId)
                  setNotice('Invite sent.')
                }
                setPicker(null)
              } catch (err) {
                // Surface the server's own reason rather than "it failed".
                setNotice(picker === 'dm' ? describeInviteError(err) : describeRoomInviteError(err, room))
                setPicker(null)
              }
            }
            void run()
          }}
          onClose={() => setPicker(null)}
        />
      )}

      <PersonDragGhost client={client} />
      {dropAsk && client && (() => {
        const u = client.getUser(dropAsk.userId)
        return (
          <DmDropPrompt
            userId={dropAsk.userId}
            name={u?.displayName || dropAsk.userId}
            avatarMxc={u?.avatarUrl ?? null}
            x={dropAsk.x}
            y={dropAsk.y}
            phase={dropAsk.phase}
            onYes={() => createDropDm(dropAsk.userId, dropAsk.x, dropAsk.y)}
            onNo={() => setDropAsk(null)}
          />
        )
      })()}

      {notice && (
        <div
          style={{
            fontSize: 11,
            padding: '4px 8px',
            margin: '0 6px 6px',
            borderRadius: 6,
            background: 'var(--cpd-color-bg-subtle-secondary)',
            color: 'var(--cpd-color-text-secondary)',
          }}
          role="status"
        >
          {notice}{' '}
          <button
            type="button"
            onClick={() => setNotice(null)}
            style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
            aria-label="Dismiss"
          >
            {'×'}{/* ascii-ok: display glyph or label */}
          </button>
        </div>
      )}

      <div ref={listRef} data-sound-slot="user-list" style={{ flex: 1, overflowY: 'auto', padding: '2px 4px' }}>
        <div style={{ fontSize: 11, color: 'var(--cpd-color-text-secondary)', padding: '2px 8px' }}>
          {shown.length} {shown.length === 1 ? 'member' : 'members'}
        </div>
        {shown.map((m) => (
          <MemberRow
            scale={memberScale}
            key={m.id}
            member={m}
            room={room}
            mode={mode}
            density={density}
            presence={presence.get(m.id)}
            onAct={roomOpeners?.act}
            onLook={(userId, x, y) => setProfile({ x, y, userId })}
          />
        ))}
      </div>
    </div>
  )
}

function MemberRow({
  member,
  presence,
  onAct,
  onLook,
  room,
  mode,
  density,
  scale,
}: {
  member: MergedMember
  presence: PresenceState | undefined
  // Left click: the chat actions -- only for someone in the room being
  // viewed, since that is where they are performed. Right click, and left
  // for anyone else: the profile preview (L23, personGesture.ts).
  onAct: PersonOpener
  onLook: PersonOpener
  room: Room | null
  mode: Mode
  density: MemberDensity
  scale: number
}) {
  const rich = density === 'rich'
  // Does this view honor the current room's context?
  //   'room' / 'all-highlight' -> yes (Server Defaults, honor room-specific).
  //   'all'                    -> no  (Server Defaults, override room-specific):
  //                               everyone full strength regardless of room.
  const honorsRoom = mode === 'room' || mode === 'all-highlight'

  // Two INDEPENDENT visual signals -- kept decoupled on purpose:
  //   presentHere   -> NAME strength: white when in the viewed room, grey when not.
  //   authorityHere -> BADGE color:   tier color when their rank is backed in THIS
  //                    room, grey when their rank lives in another room.
  // A member can be present here (white name) yet hold authority elsewhere (grey
  // badge). The prior single-flag version chained these together, so fixing the
  // badge dragged the name grey too -- that's the regression this undoes.
  //
  // WHICH glyph is members.ts shownHonorific, the same rule the timeline's
  // rows use: a rank held HERE wins and is backed; otherwise the highest rank
  // held elsewhere, unbacked. 'all' ignores the room: highest rank, full strength.
  const presentHere = presentIn(room, member.id)
  const shown = honorsRoom
    ? shownHonorific(
        room ? (member.powerByRoom[room.roomId] ?? null) : null,
        Object.entries(member.powerByRoom)
          .filter(([id]) => id !== room?.roomId)
          .map(([, pl]) => pl),
      )
    : { glyph: honorificFor(maxPower(member)), here: true }
  const identityHonor = shown.glyph
  const authorityHere = shown.here

  // NAME greys only when honoring the room AND the member isn't in it. Room mode
  // is filtered to present members, so its names are always full strength.
  const nameDimmed = honorsRoom && !presentHere

  // BADGE shows tier color when the room context is overridden ('all') or when
  // the member's authority is backed here; grey otherwise.
  const honorColor = !identityHonor
    ? undefined
    : !honorsRoom || authorityHere
    ? HONOR_COLOR[identityHonor]
    : 'var(--cpd-color-text-secondary)'

  // Whether this row's glyph pulses. The rule is in memberListDisplay.ts:
  // rich display, a rank to show, and the server saying they are online --
  // absent presence is NOT offline and must not be drawn as either (W4.5).
  const pulses = honorificPulses({ density, presence, honorific: identityHonor })

  return (
    <div
      data-flip-id={member.id}
      {...personGestures(member.id, presentHere ? onAct : undefined, onLook)}
      style={{
        display: 'flex',
        alignItems: 'center',
        height: (rich ? 34 : 26) * scale,
        margin: rich ? '1px 0' : 0,
        padding: rich ? '0 8px 0 6px' : '0 8px',
        borderRadius: 6,
        cursor: 'pointer',
        color: 'var(--cpd-color-text-primary)',
      }}
      title={member.id}
    >
      {/* THE TEMPLATE, not this panel's own layout any more. Order, sizes and
          the lamp's colours all come from formant (--mod-userline-*); what
          stays here is the part only this panel can know -- which room is
          being viewed, and therefore whether a rank is backed here and whether
          the person is present.

          One deliberate change: the row used to drop to 0.6 opacity for an
          absent member, greying the face and the rank along with the name.
          Canon's rule is that only the NAME dims, because rank is a fact about
          them and presence is a fact about here. */}
      <UserLine
        userId={member.id}
        name={member.displayName}
        avatarMxc={member.avatarMxc ?? null}
        presence={presence}
        honorific={identityHonor}
        honorificColor={honorColor}
        pulse={pulses}
        size={rich ? 'md' : 'sm'}
        scale={scale}
        dimmed={nameDimmed}
        showAvatar={rich}
      />
    </div>
  )
}

function ModeBtn({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  // The pill (board #1373): the header pills' shape and border, pressed when
  // it is the list's mode.
  return (
    <button type="button" className="tc-head-pill tc-mode-pill" aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  )
}

const miniBtn: CSSProperties = {
  flex: 1,
  fontSize: 11,
  padding: '3px 6px',
  borderRadius: 6,
  border: '1px solid rgba(128,128,128,0.3)',
  background: 'transparent',
  color: 'var(--cpd-color-text-secondary)',
  cursor: 'pointer',
}
