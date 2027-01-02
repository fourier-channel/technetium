import { useMemo, useState, type ReactNode } from 'react'
import type { IContent, MatrixEvent, Room } from 'matrix-js-sdk'
import { useClient } from '../client/clientContextValue'
import { isEditableContent } from '../client/editContent'
import { usePinnedEvents } from '../client/usePinnedEvents'
import { buildForwardContent, isForwardable } from '../client/forwardContent'
import { RoomPicker } from './RoomPicker'
import { ReplacePicture } from './ReplacePicture'
import { ReportDialog } from './ReportDialog'
import { DeleteDialog } from './DeleteDialog'
import { mayReport, reportEnabled } from '../client/contentReport'
import { canReplacePicture, replaceEnabled } from '../client/pictureReplace'
import { canStartThreads, mayOfferStartThread } from '../client/threadStart'
import { MessageActionsProvider } from './MessageActionBar'
import { useComposerMode } from './composerMode'
import { ReactTargetContext } from './reactTarget'
import type { MessageActionBuilder } from './messageActions'

// ---------------------------------------------------------------------------
// Wave 2 -- the one place message verbs are assembled.
//
// Both surfaces that render Rows (the room timeline and the thread panel) wrap
// their list in this, so every verb reaches both without either surface
// knowing what the verbs are. Later verbs are added HERE, not in Row.
//
// A builder returning null means "this verb does not apply to this item" --
// no reply to a redacted message, no edit of someone else's.
// ---------------------------------------------------------------------------

// Verbs act on a real message. Galleries count (they are m.image messages);
// redacted, encrypted and state-ish rows do not.
function isActionable(kind: string): boolean {
  return kind === 'message' || kind === 'gallery'
}

// `onStartThread` is given only where a thread can be started from: the room
// timeline. The thread panel leaves it out, because threads do not nest.
export function MessageVerbsProvider({ room, children, onStartThread }: { room: Room | null; children: ReactNode; onStartThread?: (roomId: string, rootId: string) => void }) {
  const { client } = useClient()
  const { reply, edit } = useComposerMode()
  const myUserId = client?.getUserId() ?? null
  // Redaction is destructive and irreversible, so it is two-step: the action
  // bar arms it, this dialog confirms it. A gallery's cells ride along, so the
  // dialog deletes every picture shown as one (DeleteDialog.tsx).
  const [pendingDelete, setPendingDelete] = useState<{ event: MatrixEvent; cells?: (MatrixEvent | null)[] } | null>(null)
  // The message being reported, while its dialog is open.
  const [reporting, setReporting] = useState<MatrixEvent | null>(null)
  // Which message has the emoji picker open. Owned here so the action bar's
  // React verb and each strip's "+" cannot both open one.
  const [reactTarget, setReactTarget] = useState<string | null>(null)
  // Pinning is room state, so it is power-level gated like any state write.
  const { pinned, canPin, toggle: togglePin } = usePinnedEvents(client, room)
  // The item whose content is being forwarded, while the room picker is open.
  const [forwarding, setForwarding] = useState<{ content: IContent } | null>(null)
  // The picture message being replaced, while its dialog is open.
  const [replacing, setReplacing] = useState<{ event: MatrixEvent; content: IContent } | null>(null)
  // Held until the booru takes creator replacements (client/pictureReplace.ts).
  // Read once per mount, like domain mode: the switch says a reload is needed.
  const [replaceOn] = useState(() => replaceEnabled())
  // HELD until the hub relays reports to the moderators (contentReport.ts).
  const [reportOn] = useState(() => reportEnabled())
  const roomEncrypted = room?.hasEncryptionStateEvent() ?? false

  // May the local user redact OTHER people's messages here? Own messages are
  // always redactable by their sender.
  const canRedactOthers = useMemo(() => {
    if (!room || !myUserId) return false
    const me = room.getMember(myUserId)
    if (!me) return false
    return room.currentState.hasSufficientPowerLevelFor('redact', me.powerLevel)
  }, [room, myUserId])

  const builders = useMemo<MessageActionBuilder[]>(
    () => [
      (item) => {
        if (!isActionable(item.kind)) return null
        return {
          id: 'reply',
          label: 'Reply',
          icon: '↩', // leftwards arrow with hook // ascii-ok: display glyph or label
          onSelect: () => reply(item.event),
        }
      },
      (item) => {
        if (!isActionable(item.kind) || !onStartThread || !room) return null
        if (!mayOfferStartThread(item.event)) return null
        // Starting a thread takes the room's thread level (49 unless the room
        // says otherwise; client/threadStart.ts). The server refuses below it
        // whatever client asks, so the verb is hidden rather than shown-and-
        // failing. Asked here, when the bar is built, not memoised: a
        // promotion then shows on the next hover.
        if (!canStartThreads(room, myUserId)) return null
        const rootId = item.event.getId()!
        return {
          id: 'start-thread',
          label: 'Start thread',
          icon: '\u2937', // arrow curving off to the right: a branch
          // Opens the thread panel on this message; the composer's first reply
          // there is what creates the thread.
          onSelect: () => onStartThread(room.roomId, rootId),
        }
      },
      (item) => {
        // Matrix lets you send an m.replace for anyone's event; the server
        // accepts it and only well-behaved clients ignore it. Our own reader
        // rejects a forged edit (relations.ts), so offering Edit on someone
        // else's message would produce an event that changes nothing here and
        // may change something elsewhere. Own messages only.
        if (!isActionable(item.kind)) return null
        if (!myUserId || item.event.getSender() !== myUserId) return null
        if (!isEditableContent(item.content)) return null
        return {
          id: 'edit',
          label: 'Edit',
          icon: '✎', // lower right pencil // ascii-ok: display glyph or label
          onSelect: () => edit(item.event, item.content),
        }
      },
      (item) => {
        // Your own picture, given a new file: an edit Neru-chan carries to the
        // booru post (client/pictureReplace.ts). Single pictures only -- a
        // gallery row is several messages.
        if (!replaceOn || item.kind !== 'message') return null
        if (!canReplacePicture({ content: item.content, sender: item.event.getSender(), me: myUserId, eventId: item.id, roomEncrypted })) return null
        return {
          id: 'replace-picture',
          label: 'Replace picture',
          icon: '⇄', // ascii-ok: display glyph or label
          onSelect: () => setReplacing({ event: item.event, content: item.content }),
        }
      },
      (item) => {
        if (!isActionable(item.kind)) return null
        // A local echo has no server-side id yet, so nothing can annotate it.
        if (item.id.startsWith('~')) return null
        return {
          id: 'react',
          label: 'React',
          icon: '☺', // white smiling face // ascii-ok: display glyph or label
          onSelect: () => setReactTarget(item.id),
        }
      },
      (item) => {
        if (!isActionable(item.kind)) return null
        if (!isForwardable(item.content)) return null
        return {
          id: 'forward',
          label: 'Forward',
          icon: '➦', // ascii-ok: display glyph or label
          onSelect: () => setForwarding({ content: item.content }),
        }
      },
      (item) => {
        if (!isActionable(item.kind)) return null
        if (!canPin) return null
        if (item.id.startsWith('~')) return null
        const isPinned = pinned.includes(item.id)
        return {
          id: 'pin',
          label: isPinned ? 'Unpin' : 'Pin',
          icon: isPinned ? '📌' : '📍', // ascii-ok: display glyph or label
          onSelect: () => void togglePin(item.id),
        }
      },
      (item) => {
        // Someone else's message, to the moderators (ing.67; client/contentReport.ts).
        if (!reportOn) return null
        if (!mayReport({ kind: item.kind, eventId: item.id, sender: item.event.getSender() ?? null, me: myUserId })) return null
        return {
          id: 'report',
          label: 'Report',
          icon: '\u2691', // black flag
          onSelect: () => setReporting(item.event),
        }
      },
      (item) => {
        if (!isActionable(item.kind)) return null
        const isMine = !!myUserId && item.event.getSender() === myUserId
        // Hidden rather than shown-and-failing: a Delete that always 403s
        // teaches people to distrust the whole bar.
        if (!isMine && !canRedactOthers) return null
        return {
          id: 'delete',
          label: isMine ? 'Delete' : 'Delete (moderator)',
          icon: '🗑', // ascii-ok: display glyph or label
          danger: true,
          onSelect: () => setPendingDelete({ event: item.event, cells: item.cells }),
        }
      },
    ],
    [reply, edit, myUserId, canRedactOthers, canPin, pinned, togglePin, replaceOn, reportOn, roomEncrypted, onStartThread, room],
  )

  const reactApi = useMemo(
    () => ({ target: reactTarget, setTarget: setReactTarget }),
    [reactTarget],
  )

  return (
    <MessageActionsProvider builders={builders}>
      <ReactTargetContext.Provider value={reactApi}>{children}</ReactTargetContext.Provider>
      {forwarding && (
        <RoomPicker
          client={client}
          title="Forward to..."
          confirmLabel="Forwarding"
          excludeRoomId={room?.roomId}
          onPick={(target) => {
            const content = buildForwardContent(forwarding.content)
            setForwarding(null)
            if (!client) return
            // threadId null: a forward starts fresh in the target room.
            void client
              .sendMessage(
                target.roomId,
                null,
                content as unknown as Parameters<typeof client.sendMessage>[2],
              )
              .catch((err) => console.error('Forward failed:', err))
          }}
          onClose={() => setForwarding(null)}
        />
      )}
      {replacing && client && (
        <ReplacePicture
          client={client}
          target={replacing.event}
          current={replacing.content}
          roomEncrypted={roomEncrypted}
          onClose={() => setReplacing(null)}
        />
      )}
      {reporting && client && (
        <ReportDialog client={client} target={reporting} onClose={() => setReporting(null)} />
      )}
      {pendingDelete && client && (
        <DeleteDialog
          client={client}
          target={pendingDelete.event}
          cells={pendingDelete.cells}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </MessageActionsProvider>
  )
}
