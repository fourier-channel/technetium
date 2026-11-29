import type { IContent, MatrixClient } from 'matrix-js-sdk'
import { stripFile } from './identityStrip'
import { encryptAttachment, type EncryptedFileInfo } from './encryptedFile'
import { uploadCiphertext } from './attachmentUpload'

// ---------------------------------------------------------------------------
// Backgrounds are POSTED, then referenced.
//
// The fourier-auth gate authorizes booru CONTENT -- media that exists behind an
// m.image message. A background used to be uploaded and then referenced only
// from a state event, so there was no post behind it, the gate had nothing to
// authorize against, and it 403d for exactly the reason avatars do (D-bf01).
//
// Uploading and then POSTING makes the media the thing the gate already
// authorizes, rather than asking the gate to learn a new case. The permission
// model wanted falls straight out: the post lives in the room, so anyone who
// can see the room can fetch its bytes anywhere the token is accepted.
//
// The flag marks the post as chrome so surfaces can recognise it: the domain
// reads it as its background, and the timeline keeps it out of the chat log
// (it is a wallpaper, not something someone said).
//
// In an ENCRYPTED room the bytes are encrypted like any attachment
// (client/attachmentUpload.ts): ciphertext to the media repo, the key only in
// the encrypted post. Until 2026-11-29 a chat background picked in an
// encrypted DM was uploaded in the clear (E2EE_EVERYWHERE research, gap 2).
// A chat background's setting is this browser's own (ui/chatBackground.ts),
// so the key is kept there beside the mxc, as the crypto store keeps room
// keys. A DOMAIN background cannot be encrypted: its reference is room state,
// which is never encrypted, so the key would sit beside the address in the
// clear. It is refused in an encrypted room before anything leaves; domains
// are content rooms, which are unencrypted by design.
// ---------------------------------------------------------------------------

export const BACKGROUND_FLAG = 'net.41chan.background'

// A background's filename is chrome -- nothing reads it, and it does not
// belong in a URL parameter. The sdk builds the upload URL with
// `searchParams.set("filename", encodeURIComponent(name))`, and searchParams
// already encodes, so any name is sent DOUBLE-encoded: a space becomes %2520
// rather than %20. Names with spaces, commas or non-ASCII are the ones that
// suffer, and "ChatGPT Image Aug 7, 2026, 09_43_34 AM.png" is all three.
//
// Rather than rely on every consumer handling that correctly, backgrounds
// upload under a fixed, boring name. The original is kept in the message body
// where it is only ever text.
function safeUploadName(file: File): string {
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(file.name)?.[1]?.toLowerCase()
  return ext ? `background.${ext}` : 'background'
}

export type BackgroundKind = 'domain' | 'chat'

export interface BackgroundPost {
  mxc: string
  eventId: string
  // Present when the room is encrypted: the key for the ciphertext at `mxc`,
  // with `url` set to it. Rendering needs it (AuthedImage `file`).
  file?: EncryptedFileInfo
}

// Whether a background posted to this room must be encrypted. A room the
// client does not know answers yes: ambiguity resolves to private.
export function roomEncrypts(client: Pick<MatrixClient, 'getRoom'>, roomId: string): boolean {
  return client.getRoom(roomId)?.hasEncryptionStateEvent() ?? true
}

export const DOMAIN_IN_ENCRYPTED_ROOM =
  "A domain background can't be set in an encrypted room: it is shared through room settings, which are never encrypted, so it would be readable by the server."


export function isBackgroundPost(content: IContent): boolean {
  const flag = content[BACKGROUND_FLAG]
  return !!flag && typeof flag === 'object'
}

// Upload the file and post it as a real m.image carrying the flag.
//
// Returns both the mxc and the event id: the mxc is what gets rendered, and the
// event id is kept alongside it so the reference has provenance -- who set it,
// and which post authorizes the bytes.
// Errors are tagged with the STAGE that failed. Three server round-trips hide
// behind one button, and "it failed" does not say which -- an errcode alone is
// ambiguous between an upload, a post and a state write.
export class BackgroundStageError extends Error {
  // A plain field, not a constructor parameter property: the project compiles
  // under erasableSyntaxOnly, which is also what lets checks/ run under Node.
  stage: 'prepare' | 'upload' | 'post'

  constructor(stage: 'prepare' | 'upload' | 'post', cause: unknown) {
    const e = cause as { errcode?: string; httpStatus?: number; message?: string }
    super(
      `background ${stage} failed` +
        (e?.httpStatus ? ` (HTTP ${e.httpStatus})` : '') +
        (e?.errcode ? ` ${e.errcode}` : '') +
        (e?.message ? `: ${e.message}` : ''),
      { cause },
    )
    this.name = 'BackgroundStageError'
    this.stage = stage
  }
}

// What one save attempt has already done on the server, so pressing Save again
// after a failure resumes instead of uploading the same bytes a second time
// (the first copy would be an orphan: media nothing references). Valid only
// for the same File, room and kind; anything else starts over.
export interface BackgroundAttempt {
  file: File
  roomId: string
  kind: BackgroundKind
  // Whether this attempt was prepared for an encrypted room. An attempt made
  // for the other answer is discarded, never resumed: reusing a plaintext
  // upload in a room that has since turned encryption on would publish it.
  encrypt: boolean
  mxc?: string
  // The key for the ciphertext at `mxc`, when `encrypt`.
  encrypted?: Omit<EncryptedFileInfo, 'url'>
  // The size of what was uploaded (the cleared file), for the post's info.
  size?: number
  post?: BackgroundPost
}

export async function uploadAndPostBackground(
  client: MatrixClient,
  roomId: string,
  file: File,
  kind: BackgroundKind,
  // A holder the caller keeps across retries (a React ref fits). Omitted, every
  // call is a fresh attempt -- right for a picker where each try is a new file.
  attempt?: { current: BackgroundAttempt | null },
): Promise<BackgroundPost> {
  const encrypt = roomEncrypts(client, roomId)
  if (encrypt && kind === 'domain') {
    // Thrown as a plain sentence, like an IdentityRefusal: it is the reason,
    // shown as it is, and nothing reached the server.
    throw new Error(DOMAIN_IN_ENCRYPTED_ROOM)
  }
  let a = attempt?.current ?? null
  if (!a || a.file !== file || a.roomId !== roomId || a.kind !== kind || a.encrypt !== encrypt) {
    a = { file, roomId, kind, encrypt }
    if (attempt) attempt.current = a
  }
  // Already posted on an earlier try (a later step, such as the state write,
  // is what failed): the post is the answer, and posting again would duplicate it.
  if (a.post) return a.post

  if (!a.mxc) {
    // Cleared of what identifies its poster before it leaves, like any
    // picture. A refusal (IdentityRefusal) is thrown as itself: its message is
    // the poster's sentence, and nothing reached the server.
    const { file: clean } = await stripFile(file)
    let sealed: Awaited<ReturnType<typeof encryptAttachment>> | null = null
    if (encrypt) {
      try {
        sealed = await encryptAttachment(await clean.arrayBuffer())
      } catch (err) {
        throw new BackgroundStageError('prepare', err)
      }
    }
    try {
      const res = sealed
        ? await uploadCiphertext(client, sealed.ciphertext, 'encrypted')
        : await client.uploadContent(clean, { name: safeUploadName(file), type: file.type })
      a.mxc = res.content_uri
      a.encrypted = sealed?.info
      a.size = clean.size
    } catch (err) {
      throw new BackgroundStageError('upload', err)
    }
  }
  const mxc = a.mxc
  const encFile: EncryptedFileInfo | undefined = a.encrypted ? { ...a.encrypted, url: mxc } : undefined

  const content: IContent = {
    msgtype: 'm.image',
    // A plain-text body is what a client that ignores the flag will show, so
    // it should read as an explanation rather than a bare filename.
    body: kind === 'domain' ? `[domain background] ${file.name}` : `[chat background] ${file.name}`,
    // An encrypted attachment is addressed by `file` (key, iv, hash and url)
    // and carries no plain `url` (spec, m.image).
    ...(encFile ? { file: encFile } : { url: mxc }),
    info: { mimetype: file.type, size: a.size ?? file.size },
    [BACKGROUND_FLAG]: { kind },
  }

  // threadId null: a background is not part of any conversation.
  try {
    const { event_id: eventId } = await client.sendMessage(
      roomId,
      null,
      content as unknown as Parameters<typeof client.sendMessage>[2],
    )
    a.post = encFile ? { mxc, eventId, file: encFile } : { mxc, eventId }
    return a.post
  } catch (err) {
    throw new BackgroundStageError('post', err)
  }
}
