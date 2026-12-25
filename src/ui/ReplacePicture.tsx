import { blobUrl } from '../client/blobUrl'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { IContent, MatrixClient, MatrixEvent } from 'matrix-js-sdk'
import { AttachmentStageError, sendAttachment, type UploadStash } from '../client/attachmentUpload'
import { IdentityRefusal } from '../client/identityStrip'
import { makeThumbnail } from '../client/imageThumbnail'
import { buildPictureEdit, REPLACE_PREFS_TYPE, startingChoice, type OldFileChoice } from '../client/pictureReplace'
import { readImageSize } from './imageSize'

// The dialog behind "Replace picture" (client/pictureReplace.ts says what a
// replacement is). Pick the new file, say what happens to the old one, send:
// the upload is the composer's own resumable one (attachmentUpload.ts), and the
// event it sends is an EDIT of the original message rather than a new one.
//
// What the creator is told is only what this client knows: the message now
// shows the new picture. Whether the booru took it is Neru-chan's to say, and
// she says it in the room.

export function ReplacePicture({
  client,
  target,
  current,
  roomEncrypted,
  onClose,
}: {
  client: MatrixClient
  target: MatrixEvent
  current: IContent
  /** The room's encryption state NOW: the new picture is encrypted before
   *  upload when it is, whatever the original was (client/pictureReplace.ts). */
  roomEncrypted: boolean
  onClose: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  // Starts on the last choice this account made (account data), else keep.
  const [oldFile, setOldFile] = useState<OldFileChoice>(() =>
    startingChoice(client.getAccountData(REPLACE_PREFS_TYPE as never)?.getContent()),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stash = useRef<UploadStash>(new Map())
  const inputRef = useRef<HTMLInputElement | null>(null)

  const pick = (f: File | null) => {
    if (preview) URL.revokeObjectURL(preview)
    setFile(f)
    setPreview(f ? blobUrl(f, f.type) : null)
    setError(null)
  }

  const close = () => {
    if (preview) URL.revokeObjectURL(preview)
    onClose()
  }

  const send = async () => {
    const roomId = target.getRoomId()
    const eventId = target.getId()
    if (!file || !roomId || !eventId) return
    setBusy(true)
    setError(null)
    try {
      const dims = await readImageSize(file).catch(() => null)
      // Encryption only ever turns on, so either answer saying "encrypted"
      // wins: the prop from when the dialog opened, or the room as it is now.
      const encrypt = roomEncrypted || (client.getRoom(roomId)?.hasEncryptionStateEvent() ?? false)
      await sendAttachment({
        id: `replace:${eventId}`,
        file,
        encrypt,
        stash: stash.current,
        io: { uploadContent: (body, opts) => client.uploadContent(body, opts), makeThumbnail },
        sendEvent: (up) =>
          client.sendMessage(
            roomId,
            null,
            buildPictureEdit({
              originalId: eventId,
              current,
              url: up.contentUri,
              info: { mimetype: file.type, size: up.size, ...(dims ?? {}), ...up.thumbInfo },
              filename: file.name,
              oldFile,
              encrypted: up.encrypted,
            }) as unknown as Parameters<typeof client.sendMessage>[2],
          ),
      })
      // Remember the choice for next time. A failure here loses only the
      // memory, never the replacement, so it is reported and passed. Not in
      // an encrypted room, where no choice was offered.
      if (!roomEncrypted && startingChoice(client.getAccountData(REPLACE_PREFS_TYPE as never)?.getContent()) !== oldFile) {
        void client
          .setAccountData(REPLACE_PREFS_TYPE as never, { old_file: oldFile } as never)
          .catch((err: unknown) => console.warn('[tc] replace: the old-version choice was not remembered:', err))
      }
      close()
    } catch (err) {
      console.error('Picture replacement failed:', err)
      // A picture that cannot be cleared of what identifies its poster says
      // so, and how to post it; anything else is the connection.
      const refusal = err instanceof AttachmentStageError && err.cause instanceof IdentityRefusal ? err.cause : null
      setError(
        refusal
          ? `${refusal.message} Nothing changed.`
          : 'The new picture was not sent, so nothing changed. Fix: check the connection and press Replace again -- ' +
              'what already uploaded is reused.',
      )
      setBusy(false)
    }
  }

  return createPortal(
    <div className="tc-replace-scrim" role="dialog" aria-modal="true" aria-label="Replace picture" onClick={busy ? undefined : close}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) close() }}>
      <div className="tc-replace" onClick={(e) => e.stopPropagation()}>
        <div className="tc-replace-title">Replace picture</div>
        <p className="tc-replace-note">
          {roomEncrypted
            ? 'Your message will show the new picture to everyone in this conversation. It stays encrypted.'
            : 'Your message, its booru post and every repost of it will show the new picture.'}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
        />
        <button type="button" className="tc-pill" disabled={busy} onClick={() => inputRef.current?.click()}>
          {file ? 'Choose a different picture' : 'Choose the new picture'}
        </button>
        {preview && <img className="tc-replace-preview" src={preview} alt="The new picture" />}
        {!roomEncrypted && (
        <fieldset className="tc-replace-choice" disabled={busy}>
          <legend>The old version</legend>
          <label>
            <input type="radio" name="old-file" checked={oldFile === 'expire'} onChange={() => setOldFile('expire')} />
            Don&apos;t keep it
          </label>
          <label>
            <input type="radio" name="old-file" checked={oldFile === 'keep'} onChange={() => setOldFile('keep')} />
            Keep it
          </label>
          <p className="tc-replace-note">
            Please keep old versions only if you have a compelling reason to. Either way the old version stays for 24
            hours, and until then you can change your mind from the note Neru-chan posts.
          </p>
        </fieldset>
        )}
        {error && <p className="tc-replace-error">{error}</p>}
        <div className="tc-replace-actions">
          <button type="button" className="tc-pill" disabled={busy} onClick={close}>Cancel</button>
          <button type="button" className="tc-pill" data-primary="true" disabled={!file || busy} onClick={() => void send()}>
            {busy ? 'Replacing…' : 'Replace'}{/* ascii-ok: display glyph or label */}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
