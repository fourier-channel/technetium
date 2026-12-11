import { useEffect, useRef, useState } from 'react'
import { MenuItem, MenuPanel } from './MenuShell'
import type { TreeNode } from '../client/spaces'
import { useClient } from '../client/clientContextValue'
import { useRoomListSettings } from './roomListSettings'
import { markNodeRead } from '../client/markRead'
import { describeInviteError } from '../client/userDirectory'
import { reportAlways } from '../client/report'
import { isDirect } from '../client/roomClass'
import { closeDm, dmCloseWarning, leaveLabel, leaveConfirmLabel } from '../client/dmClose'
import { describeRenameError, renameEdit, renameRefusal, writeRoomName, type StateSend } from '../client/roomName'
import { hydraCreators } from '../client/powerLevels'

const PRESET_ICONS = ['💬', '📌', '🎮', '🎨', '🔥', '⭐', '🛠️', '📁', '🤖', '👾', '🧪', '📷'] // ascii-ok: display glyph or label

const HOUR = 3600 * 1000
const MENU_W = 224

// Right-click menu for a room/space row: favorite, notification mute/snooze,
// icon override, and leave. Rendered in a portal so the nav's overflow doesn't
// clip it. Closes on outside-click / Escape.
export function RoomContextMenu({
  node,
  x,
  y,
  onClose,
  onInvite,
  conversation = false,
}: {
  node: TreeNode
  x: number
  y: number
  onClose: () => void
  // Present only when the viewer has invite power here; opens the picker.
  onInvite?: () => void
  // The row was right-clicked in the DM strip, so it IS one of the
  // conversation windows whatever the classifier thinks. See below.
  conversation?: boolean
}) {
  const { client } = useClient()
  const settings = useRoomListSettings()
  const ref = useRef<HTMLDivElement>(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  // A destructive action that fails must say so; the row staying put is not an
  // explanation.
  const [leaveError, setLeaveError] = useState<string | null>(null)
  const [iconDraft, setIconDraft] = useState('')
  // Non-null while a space-wide mark-as-read is running, so the row can say
  // what it is doing instead of looking like a dead click.
  const [markingRead, setMarkingRead] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  // Renaming for everyone (m.room.name, client/roomName.ts): the draft, the
  // write in flight, and what went wrong. A failure keeps the text.
  const [naming, setNaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [nameSaving, setNameSaving] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)

  // A DM is not left, it is CLOSED: leave, forget, and drop it from m.direct,
  // so it stops being offered as the existing conversation with that person.
  // Saying "Leave room" for one would describe a third of what happens.
  //
  // isDirect, NOT a fresh m.direct lookup. Its own comment says it exists so
  // that "the question the room list actually asks" lives in one place, and
  // the first version of this asked a narrower one: classifyRoom trusts a
  // stamped create-event class BEFORE m.direct, so a DM stamped at creation
  // and missing from the map is drawn as a person in the strip and would have
  // been offered "Leave room" here. Two answers to one question, three days
  // from being a bug report.
  // WHETHER YOU MAY CLOSE A CONVERSATION IS NOT WHAT KIND OF ROOM IT IS, and
  // gating the affordance on the classifier meant two kinds of window could
  // not be closed at all (reported 2026-09-20): a conversation with three
  // people in it, which the server stamps `room` and the stamp beats
  // m.direct; and a DM whose other person left before you ever opened it,
  // which was never adopted into m.direct on your side and predates stamping.
  // Both are conversations. Both were offered "Leave room", which does a
  // third of what closing one means.
  //
  // classifyRoom is right to be strict -- it answers what a room IS, and
  // "absence from m.direct proves nothing" is its own comment. So the
  // affordance asks a different question, answered by the surface the click
  // came from: the DM strip's rooms are conversation windows by definition,
  // and that definition cannot drift because the strip's contents ARE it.
  const dmRoom = node.room ?? (client ? client.getRoom(node.roomId) : null)
  const isDm = !node.isSpace && (conversation || (!!client && !!dmRoom && isDirect(client, dmRoom)))
  const kind = node.isSpace ? 'space' : isDm ? 'dm' : 'room'
  const isRoom = !node.isSpace
  const joined = node.membership === 'join'
  const muted = settings.isMutedNow(node.roomId)
  const favorite = settings.isFavorite(node.roomId)
  const hasIcon = settings.getIcon(node.roomId) !== undefined

  // May this person rename the room for everyone? The SDK decides (the room's
  // power levels, a v12 creator's unlimited power); roomName.ts says why not.
  const me = client?.getUserId() ?? null
  const serverName = dmRoom?.currentState.getStateEvents('m.room.name', '')?.getContent()?.name
  const currentName = typeof serverName === 'string' ? serverName : ''
  const mayName = !!me && !!dmRoom && dmRoom.currentState.maySendStateEvent('m.room.name', me)
  let nameRefusal: string | null = null
  if (!mayName && me && dmRoom) {
    const create = dmRoom.currentState.getStateEvents('m.room.create', '')
    const creators = hydraCreators(dmRoom.getVersion(), create?.getSender(), create?.getContent())
    nameRefusal = renameRefusal(dmRoom.currentState.getStateEvents('m.room.power_levels', '')?.getContent(), me, creators) ??
      'This server does not let you rename this room.'
  }
  const saveName = async () => {
    if (!client || nameSaving) return
    const edit = renameEdit(nameDraft, currentName)
    if (!edit.ok) { setNameError(edit.why); return }
    setNameSaving(true)
    setNameError(null)
    try {
      await writeRoomName(client.sendStateEvent.bind(client) as unknown as StateSend, node.roomId, edit.next)
      onClose()
    } catch (err) {
      reportAlways('room: rename', err)
      setNameError(describeRenameError(err))
      setNameSaving(false)
    }
  }

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const left = Math.max(6, Math.min(x, window.innerWidth - MENU_W - 8))
  const top = Math.max(6, Math.min(y, window.innerHeight - 340))

  const setIcon = (icon: string) => {
    const trimmed = icon.trim()
    if (trimmed) settings.setIcon(node.roomId, trimmed)
    onClose()
  }
  const markRead = async () => {
    if (!client || markingRead) return
    setMarkingRead(true)
    try {
      const result = await markNodeRead(client, node)
      if (result.truncated) {
        console.warn(
          `Mark as read: stopped after ${result.attempted} rooms; this space has more.`,
        )
      }
    } finally {
      setMarkingRead(false)
      onClose()
    }
  }

  const snooze = (ms: number) => {
    settings.setMute(node.roomId, Date.now() + ms)
    onClose()
  }
  const leave = async () => {
    if (!client) return
    if (isDm) {
      // The bookkeeping half can fail on its own, and then the room IS left
      // and something else is not done. That is a different sentence from
      // "leaving failed", and the menu says whichever one happened.
      const result = await closeDm(client, node.roomId)
      if (!result.left) {
        reportAlways('dm: close', result.problem)
        setLeaveError(result.problem ?? 'could not leave the room')
        return
      }
      if (result.problem) reportAlways('dm: close (partial)', result.problem)
      onClose()
      return
    }
    try {
      await client.leave(node.roomId)
    } catch (err) {
      // The membership listener keeps the row, so the UI stays truthful -- but
      // the user clicked a destructive action and deserves to know it did not
      // happen, and why.
      reportAlways('room: leave', err)
      setLeaveError(describeInviteError(err))
      return
    }
    onClose()
  }

  return (
    <MenuPanel panelRef={ref} left={left} top={top} width={MENU_W} title={node.name || node.roomId}>

      {isRoom && joined && (
        <MenuItem onClick={() => { settings.toggleFavorite(node.roomId); onClose() }}>
          {favorite ? '★ Unfavorite' : '☆ Favorite'}{/* ascii-ok: display glyph or label */}
        </MenuItem>
      )}

      {leaveError && (
        <div
          role="alert"
          style={{
            fontSize: 11,
            margin: '2px 6px 4px',
            padding: '4px 6px',
            borderRadius: 5,
            color: 'var(--cpd-color-text-critical-primary, #ff6b6b)',
            background: 'var(--cpd-color-bg-subtle-secondary)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {leaveError}
        </div>
      )}

      {joined && (
        <>
          <Divider label="Name" />
          {renaming ? (
            <div style={{ display: 'flex', gap: 4, padding: '2px 6px 6px' }}>
              <input
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    settings.setRename(node.roomId, renameDraft)
                    onClose()
                  }
                  if (e.key === 'Escape') setRenaming(false)
                }}
                placeholder={node.name || node.roomId}
                aria-label="Custom room name"
                autoFocus
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  padding: '3px 6px',
                  borderRadius: 5,
                  border: '1px solid rgba(128,128,128,0.35)',
                  background: 'transparent',
                  color: 'inherit',
                }}
              />
              <button
                type="button"
                onClick={() => {
                  settings.setRename(node.roomId, renameDraft)
                  onClose()
                }}
                style={{ fontSize: 12 }}
              >
                Set
              </button>
            </div>
          ) : (
            <MenuItem
              onClick={() => {
                setRenameDraft(settings.getRename(node.roomId) ?? '')
                setRenaming(true)
              }}
            >
              ✎ Customize name{/* ascii-ok: display glyph or label */}
            </MenuItem>
          )}
          {settings.getRename(node.roomId) !== undefined && !renaming && (
            <MenuItem onClick={() => { settings.clearRename(node.roomId); onClose() }}>
              ↩ Reset to server name{/* ascii-ok: display glyph or label */}
            </MenuItem>
          )}
          {!isDm && dmRoom && (naming ? (
            <div style={{ padding: '2px 6px 6px' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => { setNameDraft(e.target.value); setNameError(null) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveName()
                    if (e.key === 'Escape') setNaming(false)
                  }}
                  placeholder={currentName || node.name || node.roomId}
                  aria-label="Room name for everyone"
                  disabled={nameSaving}
                  autoFocus
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: 12,
                    padding: '3px 6px',
                    borderRadius: 5,
                    border: '1px solid rgba(128,128,128,0.35)',
                    background: 'transparent',
                    color: 'inherit',
                  }}
                />
                <button type="button" onClick={() => void saveName()} disabled={nameSaving} style={{ fontSize: 12 }}>
                  {nameSaving ? 'Renaming...' : 'Rename'}
                </button>
              </div>
              <div style={{ fontSize: 11, marginTop: 3, color: nameError ? 'var(--cpd-color-text-critical-primary, #ff6b6b)' : 'var(--cpd-color-text-secondary)' }} role={nameError ? 'alert' : undefined}>
                {nameError ?? 'Everyone in the room sees the new name.'}
              </div>
            </div>
          ) : mayName ? (
            <MenuItem
              onClick={() => {
                setNameDraft(currentName || node.name || '')
                setNameError(null)
                setNaming(true)
              }}
            >
              ✎ Rename for everyone{/* ascii-ok: display glyph or label */}
            </MenuItem>
          ) : (
            <div className="tc-rename-refused" style={{ fontSize: 11, padding: '2px 8px 6px', color: 'var(--cpd-color-text-secondary)' }}>
              {nameRefusal}
            </div>
          ))}
        </>
      )}

      {joined && (
        <MenuItem onClick={() => void markRead()}>
          {markingRead
            ? '✓ Marking...' // ascii-ok: display glyph or label
            : node.isSpace
              ? '✓ Mark space as read' // ascii-ok: display glyph or label
              : '✓ Mark as read'}{/* ascii-ok: display glyph or label */}
        </MenuItem>
      )}

      {isRoom && joined && (
        <>
          <Divider label="Notifications" />
          {muted ? (
            <MenuItem onClick={() => { settings.clearMute(node.roomId); onClose() }}>
              🔔 Unmute{/* ascii-ok: display glyph or label */}
            </MenuItem>
          ) : (
            <>
              <MenuItem onClick={() => { settings.setMute(node.roomId, null); onClose() }}>
                🔕 Mute{/* ascii-ok: display glyph or label */}
              </MenuItem>
              <MenuItem onClick={() => snooze(HOUR)}>💤 Snooze 1 hour</MenuItem>{/* ascii-ok: display glyph or label */}
              <MenuItem onClick={() => snooze(8 * HOUR)}>💤 Snooze 8 hours</MenuItem>{/* ascii-ok: display glyph or label */}
              <MenuItem onClick={() => snooze(24 * HOUR)}>💤 Snooze 24 hours</MenuItem>{/* ascii-ok: display glyph or label */}
            </>
          )}
        </>
      )}

      <Divider label="Icon" />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, padding: '2px 6px 4px' }}>
        {PRESET_ICONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => setIcon(emoji)}
            style={{
              width: 24,
              height: 24,
              fontSize: 15,
              lineHeight: 1,
              display: 'grid',
              placeItems: 'center',
              background: 'transparent',
              border: '1px solid transparent',
              borderRadius: 5,
              cursor: 'pointer',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--cpd-color-bg-subtle-secondary)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            {emoji}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 4, padding: '0 6px 4px' }}>
        <input
          value={iconDraft}
          onChange={(e) => setIconDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') setIcon(iconDraft)
          }}
          placeholder="Custom emoji…" // ascii-ok: display glyph or label
          maxLength={4}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 13,
            padding: '3px 6px',
            color: 'var(--cpd-color-text-primary)',
            background: 'transparent',
            border: '1px solid rgba(128,128,128,0.35)',
            borderRadius: 5,
          }}
        />
        <button
          type="button"
          onClick={() => setIcon(iconDraft)}
          style={{
            fontSize: 12,
            padding: '3px 8px',
            borderRadius: 5,
            border: '1px solid rgba(128,128,128,0.35)',
            background: 'transparent',
            color: 'var(--cpd-color-text-primary)',
            cursor: 'pointer',
          }}
        >
          Set
        </button>
      </div>
      {hasIcon && (
        <MenuItem onClick={() => { settings.clearIcon(node.roomId); onClose() }}>
          ✕ Clear icon{/* ascii-ok: display glyph or label */}
        </MenuItem>
      )}

      {joined && onInvite && (
        <>
          <Divider />
          <MenuItem onClick={() => { onInvite(); onClose() }}>
            {node.isSpace ? '+ Invite people to this space' : '+ Invite people to this room'}
          </MenuItem>
        </>
      )}

      {joined && (
        <>
          <Divider />
          {confirmLeave ? (
            <>
              {/* The warning belongs BEFORE the confirm, not after it. It
                  answers the question people actually have -- whether a new
                  conversation brings this back -- and the answer is no. */}
              {isDm && <DmCloseWarningText />}
              <MenuItem danger onClick={leave}>
                {'⚠ ' + leaveConfirmLabel(kind)}{/* ascii-ok: display glyph or label */}
              </MenuItem>
            </>
          ) : (
            <MenuItem danger onClick={() => setConfirmLeave(true)}>
              {leaveLabel(kind)}
            </MenuItem>
          )}
        </>
      )}
    </MenuPanel>
  )
}

// What closing costs and what it does not, before the confirm rather than
// after it. Every line is a fact about Matrix; see dmClose.ts.
function DmCloseWarningText() {
  const warning = dmCloseWarning()
  return (
    <div
      style={{
        padding: '8px 12px',
        fontSize: 11,
        lineHeight: 1.45,
        color: 'var(--mod-ink-dim)',
        maxWidth: MENU_W,
        whiteSpace: 'normal',
      }}
    >
      {warning.losses.map((line) => (
        <p key={line} style={{ margin: '0 0 6px' }}>{line}</p>
      ))}
      {warning.keeps.map((line) => (
        <p key={line} style={{ margin: '0 0 6px', opacity: 0.85 }}>{line}</p>
      ))}
    </div>
  )
}

function Divider({ label }: { label?: string }) {
  return (
    <div
      style={{
        margin: '4px 8px 2px',
        paddingTop: 4,
        borderTop: '1px solid rgba(128,128,128,0.22)',
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: 0.4,
        textTransform: 'uppercase',
        color: 'var(--cpd-color-text-secondary)',
      }}
    >
      {label ?? ''}
    </div>
  )
}
