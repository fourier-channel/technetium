import { useMemo, useState, useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { readRoomFacts } from '../client/roomFacts'
import { bulkRunFor, subscribeBulkRun } from '../client/bulkRun'
import {
  DEFAULT_RANGE,
  auditRooms,
  findingsFor,
  normaliseRange,
  structure,
  usersInRange,
  type Finding,
  type RoomFacts,
} from '../client/serverPermissions'
import { describePowerError, powerEdit, requiredToSetPower, TIERS } from '../client/powerLevels'
import { PowerRefused, powerIO, setUserLevel } from '../client/powerWrite'
import { standingLabel, splitUserId } from '../client/members'
import { BulkLevels } from './BulkLevels'
import { PasswordReset } from './PasswordReset'
import { CreateRoomDialog } from './CreateRoomDialog'

// ---------------------------------------------------------------------------
// The Server Permissions panel (ui-depth-v1 U8).
//
// Every space and room the account is in, nested as the server has them and
// alphabetised at every level; each one's settings at a glance; everyone
// holding power inside a window the operator sets; and a way to move somebody
// between the ranks without going and finding them in a member list first.
//
// The audit beside it answers "is everything holding the right settings", and
// it answers it in two registers that are never mixed: FAULTS, which are true
// of any Matrix room regardless of taste, and DIFFERENCES from the rest of this
// server, which are information and are never called faults. The rules are in
// client/serverPermissions.ts with 60 checks on them; this file renders what
// they return.
//
// Nothing here is fetched. It is the state the client already syncs, which is
// also why this is a VIEW and not a privilege: see client/serverAdmin.ts.
//
// The one thing it DOES is create rooms and spaces, because this is the only
// surface an admin reaches and an admin is the only account the homeserver
// lets create one (room_creation_policy.py, operator ruling 2026-09-07). The
// panel being admin-only is not what stops anybody else; the server is.
//
// And it sets levels: one person in one room from that room's row, or one
// person in many rooms at once from the second view (BulkLevels, L19).
// DMs are not shown at all (serverRooms).
// ---------------------------------------------------------------------------

export function ServerPermissions({ client }: { client: MatrixClient }) {
  const [low, setLow] = useState(DEFAULT_RANGE.low)
  const [high, setHigh] = useState(DEFAULT_RANGE.high)
  const [open, setOpen] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [onlyFindings, setOnlyFindings] = useState(false)
  const [creating, setCreating] = useState(false)
  const [view, setView] = useState<'rooms' | 'bulk' | 'reset'>('rooms')
  // Each room a bulk run writes is a reason to read the facts again, whether
  // or not the bulk view is the one showing (the run outlives it).
  const me = client.getUserId() ?? ''
  const bulkWritten = useSyncExternalStore(subscribeBulkRun, () => bulkRunFor(me)?.written ?? 0)

  // Re-read on demand rather than subscribing to every room's state: this is a
  // settings panel somebody opens to look at, not a live surface, and a
  // subscription across every room in the account would repaint it on every
  // message anyone sends.
  // `reload` is the whole point of the dependency and the linter cannot see it:
  // readRoomFacts reads mutable SDK state, so nothing in the argument list
  // changes when the answer does. Bumping the counter IS the re-read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const facts = useMemo(() => readRoomFacts(client), [client, reload, bulkWritten])
  const audit = useMemo(() => auditRooms(facts), [facts])
  const rows = useMemo(() => structure(facts), [facts])
  const range = normaliseRange(low, high)

  const withFindings = new Set(audit.findings.map((f) => f.roomId))
  const shown = onlyFindings ? rows.filter((r) => withFindings.has(r.room.roomId)) : rows

  const hardCount = audit.findings.filter((f) => f.kind === 'hard').length
  const outlierCount = audit.findings.length - hardCount

  return (
    <div className="tc-perm">
      <div className="tc-perm-views" role="group" aria-label="Server permissions view">
        <button type="button" className="tc-pill" aria-pressed={view === 'rooms'} onClick={() => setView('rooms')}>
          Rooms
        </button>
        <button type="button" className="tc-pill" aria-pressed={view === 'bulk'} onClick={() => setView('bulk')}>
          Set a level in many rooms
        </button>
        <button type="button" className="tc-pill" aria-pressed={view === 'reset'} onClick={() => setView('reset')}>
          Reset a password
        </button>
      </div>

      {view === 'reset' ? (
        <PasswordReset client={client} />
      ) : view === 'bulk' ? (
        <BulkLevels client={client} rows={rows} onWritten={() => setReload((n) => n + 1)} />
      ) : (
      <>
      <div className="tc-perm-bar">
        <label className="tc-perm-range">
          Power from
          <input
            type="number"
            className="tc-input"
            value={low}
            min={0}
            max={100}
            aria-label="Lowest power level to list"
            onChange={(e) => setLow(Number(e.target.value))}
          />
          to
          <input
            type="number"
            className="tc-input"
            value={high}
            min={0}
            max={100}
            aria-label="Highest power level to list"
            onChange={(e) => setHigh(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className="tc-pill"
          aria-pressed={onlyFindings}
          onClick={() => setOnlyFindings((o) => !o)}
        >
          {onlyFindings ? 'Showing only flagged' : 'Show only flagged'}
        </button>
        <button type="button" className="tc-pill" onClick={() => setReload((n) => n + 1)}>
          Re-read
        </button>
        <button type="button" className="tc-pill" onClick={() => setCreating(true)}>
          + New room or space
        </button>
      </div>
      {creating && (
        <CreateRoomDialog
          client={client}
          onClose={() => setCreating(false)}
          onCreated={(_roomId, name) => {
            setCreating(false)
            // The request has returned; the room reaches this list when the
            // next sync delivers it, which is not yet. Said, not hidden.
            setNotice(`Created ${name}. It appears here once the server sends it -- press Re-read in a moment.`)
            setReload((n) => n + 1)
          }}
        />
      )}

      <div className="tc-perm-summary">
        {/* Both numbers, always, and the denominator with them. "0 faults" on
            its own is the shape of answer that hides a pass that never ran. */}
        <span className={hardCount > 0 ? 'tc-tone-bad' : 'tc-tone-ok'}>
          {hardCount} fault{hardCount === 1 ? '' : 's'}
        </span>
        <span className="tc-perm-dim">
          {outlierCount} difference{outlierCount === 1 ? '' : 's'} from the rest of the server
        </span>
        <span className="tc-perm-dim">
          across {audit.auditedRooms} room{audit.auditedRooms === 1 ? '' : 's'} and space{audit.auditedRooms === 1 ? '' : 's'}
        </span>
        {audit.consensusSkipped && (
          <span className="tc-tone-warn">
            Too few rooms to say what the rest of the server does, so nothing is compared. This is
            not a clean bill.
          </span>
        )}
      </div>

      {notice && <div className="tc-perm-notice" role="status">{notice}</div>}

      <div className="tc-perm-list">
        {shown.length === 0 && (
          <div className="tc-perm-dim" style={{ padding: 10 }}>
            {onlyFindings ? 'Nothing is flagged.' : 'No rooms.'}
          </div>
        )}
        {shown.map((row) => (
          <RoomRow
            key={`${row.underSpaceId ?? 'root'}:${row.room.roomId}`}
            client={client}
            room={row.room}
            depth={row.depth}
            findings={findingsFor(audit, row.room.roomId)}
            range={range}
            open={open === `${row.underSpaceId ?? 'root'}:${row.room.roomId}`}
            onToggle={() =>
              setOpen((cur) => {
                const key = `${row.underSpaceId ?? 'root'}:${row.room.roomId}`
                return cur === key ? null : key
              })
            }
            onChanged={(msg) => {
              setNotice(msg)
              setReload((n) => n + 1)
            }}
          />
        ))}
      </div>
      </>
      )}
    </div>
  )
}

function RoomRow({
  client,
  room,
  depth,
  findings,
  range,
  open,
  onToggle,
  onChanged,
}: {
  client: MatrixClient
  room: RoomFacts
  depth: number
  findings: Finding[]
  range: { low: number; high: number }
  open: boolean
  onToggle: () => void
  onChanged: (msg: string) => void
}) {
  const holders = usersInRange(room, range.low, range.high)
  const faults = findings.filter((f) => f.kind === 'hard').length

  return (
    <div className="tc-perm-room" data-open={open ? 'true' : 'false'}>
      <button
        type="button"
        className="tc-perm-head"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="tc-perm-kind">{room.isSpace ? 'SPACE' : 'ROOM'}</span>
        <span className="tc-perm-name" title={room.roomId}>{room.name}</span>
        <span className="tc-perm-dim">{room.memberCount}</span>
        <span className="tc-perm-dim">{holders.length} with power</span>
        {faults > 0 && <span className="tc-perm-flag tc-tone-bad">{faults}</span>}
        {findings.length > faults && (
          <span className="tc-perm-flag tc-tone-warn">{findings.length - faults}</span>
        )}
        <span aria-hidden="true" className="tc-perm-caret">{open ? '-' : '+'}</span>
      </button>

      {open && (
        <div className="tc-perm-body">
          <RoomId roomId={room.roomId} />
          {/* Room version 12 onward: a creator holds unlimited power and has no
              entry in the levels list, so without this line the room's most
              powerful account would be missing from its own permissions. */}
          {room.creators.length > 0 && (
            <div className="tc-perm-dim">
              Created by {room.creators.map((c) => splitUserId(c).uname).join(', ')}: unlimited power in this
              room&apos;s version, which no one can change.
            </div>
          )}
          <dl className="tc-perm-settings">
            <Setting label="join" value={room.joinRule} />
            <Setting label="history" value={room.historyVisibility} />
            <Setting label="guests" value={room.guestAccess} />
            <Setting label="encrypted" value={room.encrypted ? 'yes' : 'no'} />
            <Setting label="default level" value={String(room.usersDefault)} />
            <Setting label="post" value={String(room.eventsDefault)} />
            <Setting label="settings" value={String(room.stateDefault)} />
            <Setting label="invite" value={String(room.invite)} />
            <Setting label="remove" value={String(room.kick)} />
            <Setting label="ban" value={String(room.ban)} />
            <Setting label="delete" value={String(room.redact)} />
            <Setting label="power levels" value={String(room.powerLevelsRequired)} />
          </dl>

          {findings.length > 0 && (
            <ul className="tc-perm-findings">
              {findings.map((f, i) => (
                <li key={i} className={f.kind === 'hard' ? 'tc-tone-bad' : 'tc-tone-warn'}>
                  <strong>{f.kind === 'hard' ? 'Fault' : 'Differs'}:</strong> {f.what}{' '}
                  <span className="tc-perm-dim">{f.why}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="tc-perm-holders">
            {holders.length === 0 ? (
              <div className="tc-perm-dim">
                Nobody between {range.low} and {range.high} here.
              </div>
            ) : (
              holders.map((u) => (
                <HolderRow
                  key={u.userId}
                  client={client}
                  room={room}
                  userId={u.userId}
                  level={u.level}
                  onChanged={onChanged}
                />
              ))
            )}
          </div>

          {/* Promoting somebody who holds NO power yet. Without this the panel
              could only re-rank people who were already ranked: an ordinary
              member has no entry in the room's power-levels event at all, so
              they are not in the list above at any window, including one that
              starts at 0. "Easily setting moderators and voices in any given
              room" is mostly this half. */}
          <Promote client={client} room={room} holders={room.users} onChanged={onChanged} />
        </div>
      )}
    </div>
  )
}

// One label/value pair, wrapped. A bare <dt>/<dd> pair inside a grid becomes
// TWO grid items -- each blockified into its own cell -- so the labels and the
// values flowed across the columns independently of each other. A div is legal
// inside a <dl> and keeps the pair together.
// The room's id, which Matrix needs wherever a room is named to a machine (a
// bot's config, an allow-list, a hub grant) and which Technetium showed only
// as a hover tooltip -- unreachable on a touch screen and uncopyable anywhere.
// Asked for 2026-09-30, the first time an admin made a room here and then had
// to wire a bot to it. Selectable text AND a button, because the clipboard API
// can be refused and a selectable id is the fallback that always works.
function RoomId({ roomId }: { roomId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(roomId)
      setState('copied')
    } catch {
      setState('refused')
    }
  }
  return (
    <div className="tc-perm-id">
      <span className="tc-perm-dim">id</span>
      <code className="tc-perm-idtext">{roomId}</code>
      <button type="button" className="tc-pill" onClick={() => void copy()}>
        {state === 'copied' ? 'Copied' : 'Copy'}
      </button>
      {state === 'refused' && (
        <span className="tc-perm-dim">The browser refused the clipboard -- select the id and copy it.</span>
      )}
    </div>
  )
}

function Setting({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="tc-perm-setting">
      <dt>{label}</dt>
      <dd>{value ?? 'not set'}</dd>
    </div>
  )
}

// Somebody in this room who is at the default and therefore appears in no
// power-levels list. Searchable, because a busy room's roster is long, and
// capped, because a list longer than the panel is not a picker.
const PROMOTE_SHOWN = 8

function Promote({
  client,
  room,
  holders,
  onChanged,
}: {
  client: MatrixClient
  room: RoomFacts
  holders: { userId: string; level: number }[]
  onChanged: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')

  const live = client.getRoom(room.roomId)
  const ranked = new Set(holders.map((h) => h.userId))
  const query = q.trim().toLowerCase()
  const candidates = (live?.getJoinedMembers() ?? [])
    // A creator holds no entry in the levels list and needs none: their power
    // is unlimited and cannot be set, so they are not somebody to promote.
    .filter((m) => !ranked.has(m.userId) && !room.creators.includes(m.userId))
    .filter((m) => query.length === 0
      || m.userId.toLowerCase().includes(query)
      || (m.name ?? '').toLowerCase().includes(query))
    .sort((a, b) => (a.name || a.userId).localeCompare(b.name || b.userId))

  if (!live) return null

  return (
    <div className="tc-perm-promote">
      <button type="button" className="tc-pill" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Done promoting' : 'Give someone a rank'}
      </button>
      {open && (
        <>
          <input
            type="text"
            className="tc-input"
            value={q}
            placeholder={`Search the ${room.isSpace ? 'space' : 'room'}`}
            aria-label="Search members"
            onChange={(e) => setQ(e.target.value)}
          />
          {candidates.length === 0 ? (
            <div className="tc-perm-dim">
              {query ? 'Nobody here matches that.' : 'Everybody here already holds a rank.'}
            </div>
          ) : (
            <>
              {candidates.slice(0, PROMOTE_SHOWN).map((m) => (
                <HolderRow
                  key={m.userId}
                  client={client}
                  room={room}
                  userId={m.userId}
                  level={m.powerLevel}
                  onChanged={onChanged}
                />
              ))}
              {/* The count is shown rather than the list being silently cut:
                  a picker that hides its own truncation looks like a roster. */}
              {candidates.length > PROMOTE_SHOWN && (
                <div className="tc-perm-dim">
                  {candidates.length - PROMOTE_SHOWN} more -- narrow the search.
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

// One person's rank in one room, with the ranks they can be moved to. The same
// rules as the profile card's editor, from the same module -- a second copy
// here would be two things that agree today (D-tc01).
function HolderRow({
  client,
  room,
  userId,
  level,
  onChanged,
}: {
  client: MatrixClient
  room: RoomFacts
  userId: string
  level: number
  onChanged: (msg: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState<number | null>(null)
  const live = client.getRoom(room.roomId)
  const myId = client.getUserId() ?? ''
  const me = live?.getMember(myId) ?? null
  const target = live?.getMember(userId) ?? null
  const facts = powerEdit({
    isSelf: userId === myId,
    haveRoom: !!live,
    inRoom: target?.membership === 'join',
    myLevel: me?.powerLevel ?? 0,
    targetLevel: level,
    requiredToSet: requiredToSetPower(live?.currentState.getStateEvents('m.room.power_levels', '')?.getContent()),
    isSpace: room.isSpace,
    targetIsCreator: room.creators.includes(userId),
  })
  const { uname } = splitUserId(userId)

  const apply = async (to: number) => {
    setBusy(true)
    try {
      await setUserLevel(powerIO(client), room, myId, userId, to)
      onChanged(`${uname} is now ${standingLabel(to)} in ${room.name}.`)
    } catch (err) {
      onChanged(err instanceof PowerRefused ? err.message : describePowerError(err, room.isSpace))
    } finally {
      setBusy(false)
      setArmed(null)
    }
  }

  return (
    <div className="tc-perm-holder">
      <span className="tc-perm-holder-name" title={userId}>{uname}</span>
      <span className="tc-perm-holder-rank">{standingLabel(level)} {level}</span>
      {facts.blocked ? (
        <span className="tc-perm-dim tc-perm-holder-why">{facts.blocked}</span>
      ) : (
        <span className="tc-perm-holder-set">
          {TIERS.filter((t) => facts.options.some((o) => o.level === t.level)).map((t) => (
            <button
              key={t.level}
              type="button"
              className="tc-pill"
              disabled={busy || t.level === level}
              data-armed={armed === t.level ? 'true' : 'false'}
              onClick={() => (armed === t.level ? void apply(t.level) : setArmed(t.level))}
              title={`Power level ${t.level}`}
            >
              {armed === t.level ? 'Confirm' : t.label}
            </button>
          ))}
        </span>
      )}
    </div>
  )
}
