import { blobUrl } from '../client/blobUrl'
import {
  useState,
  useRef,
  useEffect,
  useMemo,
  useCallback,
  useSyncExternalStore,
  type KeyboardEvent,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { RoomEvent, RoomStateEvent, type Room } from 'matrix-js-sdk'
import { useClient } from '../client/clientContextValue'
import { formatMessage } from '../client/messageFormat'
import { type EncryptedFileInfo } from '../client/encryptedFile'
import { makeThumbnail } from '../client/imageThumbnail'
import { IdentityRefusal, stripFile } from '../client/identityStrip'
import { readImageSize } from './imageSize'
import {
  sendAttachment,
  removePendingAttachment,
  describeAttachmentFailure,
  type UploadStash,
} from '../client/attachmentUpload'
import { describeSendFailure } from '../client/sendFailure'
import { EmojiPicker } from './EmojiPicker'
import { WaveboardPanel } from '../waveboard/WaveboardPanel'
import { CLIP_MIME, clearEngineClip, clipContent, clipFileName, type MadeClip } from '../waveboard/clipPost'
import { waveboardEnabled, waveboardSurfaceFor } from '../waveboard/waveboard'
import { useComposerMode, type ComposerMode } from './composerMode'
import { eventPreview } from '../client/eventPreview'
import { buildReplyContent } from '../client/replyContent'
import { buildEditContent, editableBody } from '../client/editContent'
import { useTypingSender } from '../client/useTyping'
import { mentionQueryAt, type MentionTarget } from '../client/mentions'
import {
  ROOM_MENTION,
  containsRoomMention,
  mentionsBlock,
  offersRoomMention,
  type MentionsBlock,
  roomMentionPermission,
  roomMentionRefusal,
} from '../client/roomMention'
import { roomCreators } from '../client/roomFacts'
import { mayPostMessage, READ_ONLY_LINE } from '../client/readOnlyRoom'
import { MentionPicker, type MentionEntry } from './MentionPicker'
import { panelEnterSends } from './composerEnter'
import { useIdentityProblems } from '../client/useIdentityProblems'
import { signedDevicesEnabled } from '../client/signedDevices'
import { IdentityWarning } from './IdentityWarning'
import { beginGallerySend } from '../client/galleryDeleteRun'
import '../composer.css'

type GalleryLayout = 'grid' | 'stack' | 'strip'

interface PendingAttachment {
  id: string
  file: File
  previewUrl: string
}

// Message composer pinned to the bottom of a room view. Enter sends, Shift+Enter
// inserts a newline. Markdown becomes sanitized HTML when it produces formatting,
// else plain text.
//
// Images attach (button or drop) into a pending tray -- attaching no longer sends.
// On send: each image uploads to Synapse (which mints the mxc) and posts as its
// own m.image (Matrix has no album event), so bmb picks each up for the booru.
// The typed text, if any, rides along as a caption (MSC2530: filename = real name,
// body = caption) on the FIRST image. Every image in a batch also carries a dormant
// `net.41chan.gallery` hint ({id, index, count}) so a later grid renderer can
// coalesce them; clients that don't know the field just show stacked images.
type ComposerProps = {
  room: Room
  threadId?: string
  // When set (composer is under an expanded domain), stamp each image with the
  // domain time-to-depop so it spawns as a canvas object for that many seconds.
  domainTtd?: number
  // The DM dock's composer says so: Waveboard (src/waveboard/) offers a DM less than a
  // room (no stock submission). A DM is never selectedRoom, so the host says it.
  dm?: boolean
}

// Where this person may not send a message (a read-only room,
// readOnlyRoom.ts), there is no composer: one line says why instead. The
// check lives HERE rather than at each place a composer is drawn, so the room
// timeline and the thread panel cannot disagree, and a composer added later
// cannot forget it. Re-read on every state event, so a promotion to moderator
// brings the composer back while the room is open.
export function Composer(props: ComposerProps) {
  const { client } = useClient()
  const { room } = props
  // On the CLIENT, not room.currentState: a timeline reset replaces that
  // object, and a listener on the old one would never hear the new state.
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!client) return () => {}
      client.on(RoomStateEvent.Events, cb)
      client.on(RoomEvent.TimelineReset, cb)
      return () => {
        client.off(RoomStateEvent.Events, cb)
        client.off(RoomEvent.TimelineReset, cb)
      }
    },
    [client],
  )
  const me = client?.getUserId() ?? ''
  const mayPost = useCallback(
    () =>
      mayPostMessage(
        room.currentState.getStateEvents('m.room.power_levels', '')?.getContent(),
        me,
        roomCreators(room),
      ),
    [room, me],
  )
  const allowed = useSyncExternalStore(subscribe, mayPost, mayPost)
  // N10 (held, signedDevices.ts): while someone here has an identity this
  // person has not accepted, the warning stands where the composer was.
  const identityProblems = useIdentityProblems(client, room, signedDevicesEnabled())
  if (!allowed) {
    return (
      <div className="tc-composer tc-composer-readonly" role="status">
        {READ_ONLY_LINE}
      </div>
    )
  }
  if (client && identityProblems.length > 0) return <IdentityWarning client={client} problems={identityProblems} />
  return <ComposerBody {...props} />
}

function ComposerBody({ room, threadId, domainTtd, dm }: ComposerProps) {
  const { client } = useClient()
  // Reply/edit target, set by the message action bar (Wave 2). Without a
  // ComposerModeProvider above us this is permanently normal, which is exactly
  // the pre-S3 behaviour.
  const { mode, clear: clearMode } = useComposerMode()
  // Cheap to call per keystroke -- the throttling lives in the hook.
  const typing = useTypingSender(client, room.roomId)
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [layout, setLayout] = useState<GalleryLayout>('grid')
  const [sending, setSending] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  // Held (src/waveboard/waveboard.ts): read once per mount, like every opt-in, so a
  // change takes a reload and the button never changes meaning mid-session.
  const [waveboardOn] = useState(waveboardEnabled)
  // W2.9 -- the `@` autocomplete. `mentionQuery` is null when the popup is
  // closed; `pickedMentions` maps the literal draft text back to a user id so
  // the send path can build the anchor and m.mentions.
  const [mentionQuery, setMentionQuery] = useState<{ query: string; start: number } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [pickedMentions, setPickedMentions] = useState<MentionTarget[]>([])
  const taRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  // Where to restore the caret after an emoji insert (applied post-render).
  const caretRef = useRef<number | null>(null)

  // Whether I may notify the whole room (L28). Read from room state at the
  // moment it is asked, never cached: a promotion takes effect on the next
  // keystroke rather than on the next reload.
  const roomPermission = () =>
    roomMentionPermission(
      room.currentState.getStateEvents('m.room.power_levels', '')?.getContent(),
      client?.getUserId() ?? '',
      roomCreators(room),
    )

  // Room members matching the current `@` query, and @room when the query
  // could be asking for it. Capped: a popup taller than the composer is worse
  // than one that asks for another letter. @room goes LAST, so a bare "@" and
  // Enter can never notify a whole room by accident.
  const { mentionMatches, roomRefusal } = useMemo(() => {
    if (!mentionQuery) return { mentionMatches: [] as MentionEntry[], roomRefusal: null }
    const q = mentionQuery.query.toLowerCase()
    const me = client?.getUserId()
    const members: MentionEntry[] = room
      .getJoinedMembers()
      .filter((m) => m.userId !== me)
      .filter((m) => {
        if (q.length === 0) return true
        return (
          (m.name ?? '').toLowerCase().includes(q) || m.userId.toLowerCase().includes(q)
        )
      })
      .sort((a, b) => (a.name || a.userId).localeCompare(b.name || b.userId))
      .slice(0, 7)
      .map((member) => ({ kind: 'member', member }))
    if (!offersRoomMention(q)) return { mentionMatches: members, roomRefusal: null }
    const perm = roomPermission()
    return perm.allowed
      ? { mentionMatches: [...members, { kind: 'room' } as MentionEntry], roomRefusal: null }
      : { mentionMatches: members, roomRefusal: roomMentionRefusal(perm) }
    // roomPermission reads the room it closes over; room is the dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, client, mentionQuery])

  // Replace the `@query` under the caret with the member's display name, or
  // with "@room".
  const pickMention = (entry: MentionEntry) => {
    if (!mentionQuery) return
    if (entry.kind === 'room') {
      const before = text.slice(0, mentionQuery.start)
      const after = text.slice(mentionQuery.start + 1 + mentionQuery.query.length)
      setText(`${before}${ROOM_MENTION} ${after}`)
      caretRef.current = before.length + ROOM_MENTION.length + 1
      setMentionQuery(null)
      setMentionIndex(0)
      return
    }
    const member = entry.member
    const label = `@${member.name || member.userId}`
    const before = text.slice(0, mentionQuery.start)
    const after = text.slice(mentionQuery.start + 1 + mentionQuery.query.length)
    // A trailing space so the next word does not merge into the mention.
    const next = `${before}${label} ${after}`
    setText(next)
    setPickedMentions((prev) =>
      prev.some((p) => p.userId === member.userId && p.text === label)
        ? prev
        : [...prev, { text: label, userId: member.userId }],
    )
    caretRef.current = before.length + label.length + 1
    setMentionQuery(null)
    setMentionIndex(0)
  }

  // Insert an emoji at the textarea caret (or append if unfocused), keeping the
  // picker open so several can be added; caret is restored after the re-render.
  const insertEmoji = (emoji: string) => {
    const ta = taRef.current
    const start = ta ? ta.selectionStart : text.length
    const end = ta ? ta.selectionEnd : text.length
    setText((prev) => prev.slice(0, start) + emoji + prev.slice(end))
    caretRef.current = start + emoji.length
  }

  // Restore focus + caret after an emoji insert changes the text.
  useEffect(() => {
    if (caretRef.current === null) return
    const ta = taRef.current
    const pos = caretRef.current
    caretRef.current = null
    if (ta) {
      ta.focus()
      ta.setSelectionRange(pos, pos)
    }
  }, [text])

  // Entering edit mode seeds the composer with the message's current text and
  // stashes whatever draft was there; cancelling puts the draft back, so an
  // accidental Edit does not eat what someone was typing.
  //
  // The seed lands in a microtask rather than in the effect body: a synchronous
  // setState inside an effect is what G-tc01 forbids, and this is the same
  // dodge useTimeline already uses.
  const preEditDraftRef = useRef<string | null>(null)
  useEffect(() => {
    if (mode.kind === 'edit') {
      const isReply = !!mode.content['m.relates_to']?.['m.in_reply_to']
      const seed = editableBody(mode.content, isReply)
      queueMicrotask(() => {
        setText((prev) => {
          if (preEditDraftRef.current === null) preEditDraftRef.current = prev
          return seed
        })
        caretRef.current = seed.length
      })
      return
    }
    // Left edit mode (cancelled, or the send completed and cleared it).
    const stashed = preEditDraftRef.current
    if (stashed === null) return
    preEditDraftRef.current = null
    queueMicrotask(() => setText(stashed))
  }, [mode])

  // Mirror attachments into a ref so the unmount cleanup revokes whatever is
  // still pending without re-subscribing on every change.
  const attachmentsRef = useRef<PendingAttachment[]>([])
  // Written in an effect, not during render: a ref mutated while rendering is
  // a torn read under concurrent rendering, and React flags it.
  useEffect(() => {
    attachmentsRef.current = attachments
  })
  useEffect(() => {
    return () => {
      for (const a of attachmentsRef.current) URL.revokeObjectURL(a.previewUrl)
    }
  }, [])

  // Hitting Enter with a picture waiting must POST it (U6).
  //
  // It did not, and the reason was focus. Attaching happens from a button, and
  // the browser leaves the focus on that button when the file chooser closes,
  // so Enter re-fired the button and opened the chooser again -- reported as
  // "hitting enter with an image uploaded opens it instead of posting". The
  // textarea's own Enter handler was never reached, because the textarea never
  // had the focus.
  //
  // Two halves, because the first depends on a guess about where the browser
  // left the focus and the second does not.
  //
  // Half one: when a picture arrives in the tray, put the caret in the
  // composer. That is also where someone about to type a caption wants it.
  const attachCount = attachments.length
  const lastAttachCount = useRef(0)
  useEffect(() => {
    const grew = attachCount > lastAttachCount.current
    lastAttachCount.current = attachCount
    if (grew) taRef.current?.focus()
  }, [attachCount])

  // Half two: Enter anywhere in the composer, while a picture is waiting and
  // the caret is not in a field, sends. This is the one that holds whatever
  // the browser decides to do with focus. The RULE is in ui/composerEnter.ts,
  // where a check can reach it; this only reads the event.
  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null
    if (!el) return
    const sends = panelEnterSends({
      key: e.key,
      shiftKey: e.shiftKey,
      modified: e.ctrlKey || e.metaKey || e.altKey,
      pendingAttachments: attachments.length,
      sending,
      targetTag: el.tagName,
      inSendButton: !!el.closest('[data-tc-send="true"]'),
      inEmojiPicker: !!el.closest('.tc-emoji-picker'),
    })
    if (!sends) return
    e.preventDefault()
    void send()
  }

  // Each picture is cleared of what identifies its poster as it is added
  // (client/identityStrip.ts), so the tray holds what will be sent and a
  // picture that cannot be cleared -- a HEIC, a TIFF -- is refused here, with
  // the reason and the fix, before anything leaves. sendAttachment clears
  // again at the upload; for a cleared file that changes nothing.
  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    if (imgs.length === 0) return
    const cleared = await Promise.all(
      imgs.map((f) =>
        stripFile(f).then(
          (r) => ({ file: r.file, refusal: null }),
          (err: unknown) => {
            if (err instanceof IdentityRefusal) return { file: null, refusal: err.message }
            // Not a refusal: the file could not even be read. Said, not swallowed.
            console.error('[tc] attach: the picture could not be read:', err)
            return { file: null, refusal: `"${f.name}" could not be read. Choose it again; if it keeps failing, save a copy and attach that.` }
          },
        ),
      ),
    )
    const refusals = cleared.flatMap((c) => (c.refusal ? [c.refusal] : []))
    if (refusals.length) setSendError(refusals.join(' '))
    const ok = cleared.flatMap((c) => (c.file ? [c.file] : []))
    if (ok.length === 0) return
    setAttachments((prev) => [
      ...prev,
      ...ok.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: blobUrl(file, file.type),
      })),
    ])
  }

  // What already reached the server for each pending attachment, kept across
  // a failed send so a retry does not upload the same bytes again. Entries
  // leave when their event is sent or the attachment is removed.
  const uploadStashRef = useRef<UploadStash>(new Map())

  const removeAttachment = (id: string) => {
    setAttachments((prev) => removePendingAttachment(prev, id, uploadStashRef.current))
  }

  // A clip made in the Waveboard Clips tab, posted here (src/waveboard/
  // clipPost.ts): the same send path as a picture -- encrypted in an encrypted
  // room, into this thread when there is one, resumable -- with the engine's
  // format check in place of the picture strip. Throws the user's sentence.
  const postClip = async (clip: MadeClip) => {
    if (!client) throw new Error('You are signed out. Sign in again to post clips.')
    // The clip's own id: pressing Post again after a failure resumes what
    // already landed rather than uploading the bytes twice.
    const id = clip.id
    const file = new File([clip.blob], clipFileName(clip), { type: CLIP_MIME[clip.kind] })
    try {
      await sendAttachment({
        id,
        file,
        encrypt: room.hasEncryptionStateEvent(),
        stash: uploadStashRef.current,
        io: { uploadContent: (body, opts) => client.uploadContent(body, opts), makeThumbnail },
        clear: clearEngineClip,
        sendEvent: (up) => client.sendMessage(
          room.roomId,
          threadId ?? null,
          clipContent({ clip, contentUri: up.contentUri, encrypted: up.encrypted, size: up.size }) as unknown as Parameters<typeof client.sendMessage>[2],
        ),
      })
    } catch (err) {
      console.error('[tc] waveboard: clip post failed:', err)
      throw new Error(describeAttachmentFailure(err), { cause: err })
    }
  }

  // Build an m.image content object, optionally captioned (MSC2530) and always
  // tagged with the batch grouping hint.
  // What went wrong with the last send, in the user's terms. Until 2026-09-09
  // an image send that failed put the picture back in the composer and told the
  // user NOTHING -- the reason went to console.error, where nobody is looking.
  // The picture sitting there unsent is indistinguishable from one they forgot
  // to send, so they press Send again and hit the same wall.
  const [sendError, setSendError] = useState<string | null>(null)

  const buildImageContent = (
    url: string,
    info: Record<string, unknown>,
    filename: string,
    caption: { plain: string; html?: string } | null,
    gallery: { id: string; index: number; count: number; layout: GalleryLayout },
    // When present the picture was encrypted before upload, and the event
    // carries `file` INSTEAD OF `url` -- the spec's EncryptedFile, which is
    // what every other Matrix client reads. Emitting both would publish a
    // plaintext address for ciphertext nobody can use.
    encrypted: Omit<EncryptedFileInfo, 'url'> | null = null,
    // The caption's m.mentions, on the picture that carries the caption.
    mentions: MentionsBlock = {},
  ) => {
    const captioned = !!caption && caption.plain.length > 0
    return {
      ...(captioned ? mentions : {}),
      msgtype: 'm.image',
      ...(encrypted ? { file: { ...encrypted, url } } : { url }),
      info,
      // When captioned, body holds the caption and filename holds the real name;
      // otherwise body is the filename (plain m.image, unchanged for bmb/Element).
      body: captioned ? caption!.plain : filename,
      ...(captioned ? { filename } : {}),
      ...(captioned && caption!.html !== undefined
        ? { format: 'org.matrix.custom.html', formatted_body: caption!.html }
        : {}),
      'net.41chan.gallery': gallery,
      // Domain-mode stamp: marks this as a canvas media-object + its lifetime.
      ...(domainTtd !== undefined
        ? { 'net.41chan.domain_ttd': Math.max(1, Math.min(600, Math.round(domainTtd))) }
        : {}),
    }
  }

  const send = async () => {
    if (!client || sending) return
    setSendError(null)
    const input = text.trim()
    const atts = attachments
    if (input.length === 0 && atts.length === 0) return

    setSending(true)
    // The message is going; retract the notice rather than letting it expire.
    typing.stop()
    setMentionQuery(null)

    // Case 1 -- text only: plain message (unchanged behavior).
    if (atts.length === 0) {
      setText('') // optimistic clear; restore on failure
      try {
        const { plain, html, mentionedUserIds } = formatMessage(input, { mentions: pickedMentions })
        // MSC3952 intentional mentions. Only the ids whose text survived in
        // the draft (formatMessage decides that), plus -- for a reply -- the
        // person being answered, which is what makes a reply notify them.
        const mentionIds = new Set(mentionedUserIds ?? [])
        if (mode.kind === 'reply') {
          const target = mode.target.getSender()
          if (target && target !== client.getUserId()) mentionIds.add(target)
        }
        // @room rides along whenever the words say it and the room lets me
        // (L28). Without it, any message that ALSO names someone or answers
        // someone carries m.mentions without `room`, and the server then
        // notifies nobody of the @room. Never on an edit: that would call the
        // whole room a second time for a typo fix.
        const everyone =
          mode.kind !== 'edit' && containsRoomMention(plain) && roomPermission().allowed
        const mentions = mentionsBlock(mentionIds, everyone)

        if (mode.kind === 'edit') {
          // An edit is a NEW event relating to the original, so it is sent to
          // the room, never to the thread -- passing threadId would put an
          // m.thread relation on it and the m.replace would be ignored.
          await client.sendMessage(
            room.roomId,
            null,
            {
              ...buildEditContent(mode.target, mode.content, plain, html),
              ...mentions,
            } as unknown as Parameters<typeof client.sendMessage>[2],
          )
          clearMode()
        } else if (mode.kind === 'reply') {
          // Built by hand rather than via sendTextMessage so m.relates_to
          // rides along. sendMessage SPREADS an existing m.relates_to when it
          // adds a thread relation, and sets is_falling_back:false because we
          // supplied m.in_reply_to -- so a reply inside a thread stays a real
          // reply and does not read as the MSC3440 fallback.
          await client.sendMessage(
            room.roomId,
            threadId ?? null,
            {
              ...buildReplyContent(mode.target, room.roomId, plain, html),
              ...mentions,
            } as unknown as Parameters<typeof client.sendMessage>[2],
          )
          clearMode()
        } else if (mentions['m.mentions']) {
          // Explicit content only when m.mentions has to ride along, so the
          // ordinary send path stays byte-for-byte what it was.
          await client.sendMessage(
            room.roomId,
            threadId ?? null,
            {
              msgtype: 'm.text',
              body: plain,
              ...(html !== undefined
                ? { format: 'org.matrix.custom.html', formatted_body: html }
                : {}),
              ...mentions,
            } as unknown as Parameters<typeof client.sendMessage>[2],
          )
        } else if (html !== undefined) {
          if (threadId) await client.sendHtmlMessage(room.roomId, threadId, plain, html)
          else await client.sendHtmlMessage(room.roomId, plain, html)
        } else {
          if (threadId) await client.sendTextMessage(room.roomId, threadId, plain)
          else await client.sendTextMessage(room.roomId, plain)
        }
        setPickedMentions([])
      } catch (err) {
        console.error('Send failed:', err)
        setSendError(describeSendFailure(err))
        setText(input)
      } finally {
        setSending(false)
        taRef.current?.focus()
      }
      return
    }

    // Case 2 -- one or more images, with the text (if any) as the caption on the
    // first. Sent sequentially; on failure we stop and keep the unsent images
    // (and the caption) so nothing is lost.
    const batchId = crypto.randomUUID()
    // The caption is formatted like any message, picked names included -- it
    // used to drop them, so a name picked into a caption arrived as plain
    // text that pinged nobody (L28).
    const caption = input.length > 0 ? formatMessage(input, { mentions: pickedMentions }) : null
    const captionMentions = caption
      ? mentionsBlock(
          caption.mentionedUserIds ?? [],
          containsRoomMention(caption.plain) && roomPermission().allowed,
        )
      : {}
    setText('')
    setAttachments([])

    const remaining = [...atts]
    let failed = false
    // Registered while it sends, so Delete on the part already shown can stop
    // the rest (client/galleryDeleteRun.ts). A picture still uploading then is
    // not sent; one the server already took still lands, and the delete's
    // watch removes it.
    const gsend = beginGallerySend(client, room.roomId, client.getUserId() ?? '', batchId)
    let cancelled = false
    try {
      for (let i = 0; i < atts.length; i++) {
        const att = atts[i]
        if (gsend.cancelled()) {
          cancelled = true
          break
        }
        try {
          const dims = await readImageSize(att.file).catch(() => null)
          const cap =
            i === 0 && caption ? { plain: caption.plain, html: caption.html } : null
          // Encrypt BEFORE upload when the room is encrypted. hasEncryptionStateEvent
          // is only trustworthy because m.room.encryption is now in sliding sync's
          // required_state -- while it was not, this would have answered false in
          // every room and quietly uploaded every picture in the clear.
          //
          // The upload itself is resumable: whatever already landed for this
          // attachment on an earlier, failed press of Send is reused rather than
          // uploaded again (client/attachmentUpload.ts -- orphaned media).
          await sendAttachment({
            id: att.id,
            file: att.file,
            encrypt: room.hasEncryptionStateEvent(),
            stash: uploadStashRef.current,
            io: { uploadContent: (body, opts) => client.uploadContent(body, opts), makeThumbnail },
            sendEvent: (up) => {
              const info = { mimetype: att.file.type, size: up.size, ...(dims ?? {}), ...up.thumbInfo }
              const content = buildImageContent(up.contentUri, info, att.file.name, cap, {
                id: batchId,
                index: i,
                count: atts.length,
                layout,
              }, up.encrypted, cap ? captionMentions : {})
              // Skipped (resolves null) when the gallery was deleted while
              // this picture uploaded: it is then never sent.
              return gsend.send(() =>
                client.sendMessage(
                  room.roomId,
                  threadId ?? null,
                  content as unknown as Parameters<typeof client.sendMessage>[2],
                ),
              )
            },
          })
          URL.revokeObjectURL(att.previewUrl)
          remaining.shift()
        } catch (err) {
          console.error('Image send failed:', err)
          setSendError(describeAttachmentFailure(err))
          failed = true
          break
        }
      }
    } finally {
      gsend.end()
    }

    if (cancelled) {
      // The sender deleted this gallery while it sent: the rest is not sent
      // and not handed back either, since they asked for it gone.
      for (const att of remaining) URL.revokeObjectURL(att.previewUrl)
      setPickedMentions([])
    } else if (failed) {
      setAttachments(remaining) // restore unsent
      if (input.length > 0) setText(input) // restore caption
    } else {
      setPickedMentions([])
    }
    setSending(false)
    taRef.current?.focus()
  }

  const onFilePicked = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) void addFiles(Array.from(e.target.files))
    e.target.value = '' // let the same file(s) be picked again
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // The mention popup owns these keys FIRST -- otherwise Enter sends the
    // message instead of accepting the highlighted name, and Escape leaves
    // reply mode instead of closing the popup.
    if (mentionQuery && mentionMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMentionIndex((i) => (i + 1) % mentionMatches.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setMentionIndex((i) => (i - 1 + mentionMatches.length) % mentionMatches.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pickMention(mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMentionQuery(null)
        return
      }
    }

    // Esc leaves reply/edit mode. Scoped to the textarea rather than the
    // window so it cannot steal Escape from an open menu or the lightbox.
    if (e.key === 'Escape' && mode.kind !== 'normal') {
      e.preventDefault()
      clearMode()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  }

  // ONE LINE AT REST, taller only when the text needs it.
  //
  // A textarea has no intrinsic "fit the content" height, so without this the
  // box is whatever `rows` says forever and a four-line message scrolls inside
  // one line. Measured off scrollHeight, which needs the height reset first --
  // scrollHeight of an element already tall enough is just its own height, so
  // skipping the reset makes the box grow and never shrink back.
  //
  // Written straight to the DOM in an effect rather than held in state: this is
  // a measurement of the layout, and routing it through a render would mean a
  // second pass on every keystroke to tell React something the browser already
  // knows.
  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = ''
    const max = parseFloat(getComputedStyle(el).maxHeight) || 140
    el.style.height = Math.min(el.scrollHeight, max) + 'px'
  }, [text])

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    void addFiles(Array.from(e.dataTransfer.files))
  }

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!dragging) setDragging(true)
  }

  // PASTE AN IMAGE. The third way into the same tray as the button and the
  // drop, so a pasted picture gets the layout picker, the caption, the
  // encryption path and the cleanup for free -- nothing here knows how to send.
  //
  // `files` is not enough on its own. A screenshot from the system clipboard
  // arrives as an ITEM of kind "file" with an empty `files` list in some
  // browsers, so both are read and de-duplicated by identity.
  //
  // DO NOT preventDefault unconditionally. A paste carrying both an image and
  // text (copying a picture out of a web page is usually both) must still drop
  // its text into the box; only a paste that is images AND NOTHING ELSE has
  // its default suppressed, or pasting ordinary text would stop working.
  const onPaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const dt = e.clipboardData
    if (!dt) return
    const found: File[] = []
    for (const f of Array.from(dt.files)) if (f.type.startsWith('image/')) found.push(f)
    for (const item of Array.from(dt.items)) {
      if (item.kind !== 'file') continue
      const f = item.getAsFile()
      if (f && f.type.startsWith('image/') && !found.includes(f)) found.push(f)
    }
    if (found.length === 0) return
    const hasText = Array.from(dt.items).some((i) => i.kind === 'string')
    if (!hasText) e.preventDefault()
    void addFiles(found)
  }

  const canSend = !sending && (text.trim().length > 0 || attachments.length > 0)

  return (
    <div
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onKeyDown={onPanelKeyDown}
      onPaste={onPaste}
      className="tc-composer"
      data-prov="composer"
      style={{
        position: 'relative',
        borderTop: '1px solid rgba(128,128,128,0.25)',
        // One line at rest: the bar was 10px of padding around a 38px box
        // around a 14px line, which is three separate reasons to be tall.
        padding: '6px 10px',
        outline: dragging
          ? '2px dashed var(--cpd-color-text-action-accent, #1d8a64)'
          : 'none',
        outlineOffset: -2,
      }}
    >
      {sendError && (
        <div className="tc-send-error" role="alert">
          <span>{sendError}</span>
          <button type="button" onClick={() => setSendError(null)}>Dismiss</button>
        </div>
      )}
      {/* Overlays ABOVE the composer, anchored to the root (position:relative)
          so it never pushes the input or the timeline when it opens. */}
      <MentionPicker
        matches={mentionMatches}
        activeIndex={Math.min(mentionIndex, Math.max(0, mentionMatches.length - 1))}
        onPick={pickMention}
        note={roomRefusal}
      />

      <ComposerModeBanner mode={mode} onCancel={clearMode} />

      {attachments.length > 1 && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: 'var(--cpd-color-text-secondary)' }}>Layout:</span>
          {(['grid', 'stack', 'strip'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setLayout(opt)}
              style={{
                fontSize: 12,
                padding: '3px 10px',
                borderRadius: 6,
                border: '1px solid var(--cpd-color-border-interactive-secondary, #444)',
                background:
                  layout === opt
                    ? 'var(--cpd-color-bg-action-primary-rest)'
                    : 'var(--cpd-color-bg-subtle-secondary)',
                color:
                  layout === opt
                    ? 'var(--cpd-color-text-on-solid-primary, #fff)'
                    : 'var(--cpd-color-text-secondary)',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}

      {attachments.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          {attachments.map((a) => (
            <div key={a.id} style={{ position: 'relative' }}>
              <img
                src={a.previewUrl}
                alt={a.file.name}
                style={{
                  width: 64,
                  height: 64,
                  objectFit: 'cover',
                  borderRadius: 6,
                  display: 'block',
                  border: '1px solid rgba(128,128,128,0.25)',
                }}
              />
              <button
                type="button"
                onClick={() => removeAttachment(a.id)}
                title="Remove"
                style={{
                  position: 'absolute',
                  top: -6,
                  right: -6,
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  border: 'none',
                  background: 'rgba(0,0,0,0.7)',
                  color: '#fff',
                  fontSize: 12,
                  lineHeight: '18px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                ×{/* ascii-ok: display glyph or label */}
              </button>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          onChange={onFilePicked}
          style={{ display: 'none' }}
        />
        <div style={{ position: 'relative', flexShrink: 0 }}>
          {emojiOpen && (waveboardOn ? (
            <WaveboardPanel
              surface={waveboardSurfaceFor({ dm, threadId })}
              onEmoji={insertEmoji}
              onClose={() => setEmojiOpen(false)}
              onPostClip={postClip}
            />
          ) : (
            <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />
          ))}
          <button
            type="button"
            onClick={() => setEmojiOpen((o) => !o)}
            disabled={sending}
            title="Emoji"
            aria-label="Insert emoji"
            className="tc-composer-emoji"
            style={{
              padding: 0,
              borderRadius: 8,
              border: '1px solid var(--cpd-color-border-interactive-secondary, #444)',
              cursor: sending ? 'default' : 'pointer',
              background: emojiOpen
                ? 'var(--cpd-color-bg-action-primary-rest)'
                : 'var(--cpd-color-bg-subtle-secondary)',
              color: 'var(--cpd-color-text-primary)',
              fontSize: 16,
              opacity: sending ? 0.5 : 1,
            }}
          >
            😀{/* ascii-ok: display glyph or label */}
          </button>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={sending}
          title="Attach image (or just paste one)"
          className="tc-composer-attach"
          style={{
            padding: 0,
            borderRadius: 8,
            border: '1px solid var(--cpd-color-border-interactive-secondary, #444)',
            cursor: sending ? 'default' : 'pointer',
            background: 'var(--cpd-color-bg-subtle-secondary)',
            color: 'var(--cpd-color-text-primary)',
            fontSize: 16,
            opacity: sending ? 0.5 : 1,
          }}
        >
          🖼{/* ascii-ok: display glyph or label */}
        </button>
        <textarea
          ref={taRef}
          value={text}
          onChange={(e) => {
              const value = e.target.value
              setText(value)
              typing.notify(value.length > 0)
              setMentionQuery(mentionQueryAt(value, e.target.selectionStart ?? value.length))
              setMentionIndex(0)
            }}
          onKeyDown={onKeyDown}
          placeholder={
            attachments.length > 0
              ? 'Add a caption (optional)…' // ascii-ok: display glyph or label
              : `Message ${room.name || 'this room'}`
          }
          rows={1}
          className="tc-composer-input"
          style={{
            flex: 1,
            resize: 'none',
            // Vertical padding is what decides whether one line of text sits
            // in a 32px box or a 38px one; the heights themselves live in
            // composer.css so the input and Send cannot drift apart.
            padding: '5px 10px',
            borderRadius: 8,
            border: '1px solid var(--cpd-color-border-interactive-secondary, #444)',
            background: 'var(--cpd-color-bg-canvas-default)',
            color: 'var(--cpd-color-text-primary)',
            fontFamily: 'inherit',
            fontSize: 14,
            lineHeight: 1.4,
          }}
        />
        <button
          type="button"
          data-tc-send="true"
          onClick={() => void send()}
          disabled={!canSend}
          className="tc-composer-send"
          style={{
            padding: '0 14px',
            borderRadius: 8,
            cursor: canSend ? 'pointer' : 'default',
            fontWeight: 600,
            fontSize: 14,
          }}
        >
          Send
        </button>
      </div>
    </div>
  )
}

// S3 -- the reply/edit banner. Sits above the input so the target is visible
// while typing, and carries its own cancel (Esc also works from the textarea).
// Renders nothing in normal mode, so the composer is untouched until a verb
// sets a target.
function ComposerModeBanner({
  mode,
  onCancel,
}: {
  mode: ComposerMode
  onCancel: () => void
}) {
  if (mode.kind === 'normal') return null

  const isEdit = mode.kind === 'edit'
  const sender = mode.target.getSender() ?? '(unknown)'
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        marginBottom: 8,
        padding: '6px 10px',
        borderRadius: 8,
        fontSize: 12,
        background: 'var(--cpd-color-bg-subtle-secondary)',
        // A left rule reads as "attached to something above", which is what
        // both modes mean.
        borderLeft: '3px solid var(--cpd-color-text-action-accent, #1d8a64)',
        minWidth: 0,
      }}
    >
      <span style={{ fontWeight: 600, flexShrink: 0, color: 'var(--cpd-color-text-primary)' }}>
        {isEdit ? 'Editing' : 'Replying to'}
      </span>
      {!isEdit && (
        <span style={{ flexShrink: 0, color: 'var(--cpd-color-text-secondary)' }}>{sender}</span>
      )}
      <span
        style={{
          color: 'var(--cpd-color-text-secondary)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          minWidth: 0,
        }}
      >
        {eventPreview(mode.target)}
      </span>
      <button
        type="button"
        onClick={onCancel}
        title="Cancel (Esc)"
        aria-label="Cancel"
        style={{
          marginLeft: 'auto',
          flexShrink: 0,
          border: 'none',
          background: 'transparent',
          color: 'var(--cpd-color-text-secondary)',
          cursor: 'pointer',
          fontSize: 14,
          lineHeight: 1,
          padding: '2px 4px',
        }}
      >
        {'×'}{/* ascii-ok: display glyph or label */}
      </button>
    </div>
  )
}
