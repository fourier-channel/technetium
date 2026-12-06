import type { EncryptedFileInfo } from '../client/encryptedFile'
import { IdentityRefusal } from '../client/identityStrip'
import type { ClipKind } from './relayJob'

// Posting a made clip into the chat (ledger D9). The clip goes as an ordinary
// attachment -- m.audio or m.video -- through the composer's one send path
// (client/attachmentUpload.ts: encrypted in an encrypted room, resumable, the
// upload never made twice), carrying where it came from in a field of its own
// (D4, post #344): `net.41chan.clip` = {provider, video_id, start_ms,
// end_ms}, integers, an id and never a URL. The booru's `source` stays the
// mxc; nothing that releases media reads this field.
//
// Who may play it is the media gate's (design section 3): the poster is the
// uploader, so the forward rule (F-G3) and the encrypted-room hint (F-G4) both
// admit every reader of the room it was posted in. A REPOST by someone else is
// not this path: it is D10/D11 (stock and favourites), and an encrypted one by
// a non-uploader is refused there (post #335).
//
// WHY A CLIP IS NOT RUN THROUGH stripFile. The image strip (identityStrip.ts)
// clears what a person's device wrote into a picture. A clip's bytes were
// never on the person's device: 41chan's engine wrote them from YouTube's
// streams, and what it writes was measured on live clips (2026-12-06, an Opus
// and an MP4): codec and encoder tags only (the ffmpeg version), no title, no
// time, nothing of the poster's. So the clear step for a clip is a CHECK that
// these are the engine's two formats -- an Ogg Opus or an MP4 -- and anything
// else is refused with the reason, never posted unread. The tunnel's canon
// strip still runs on every m.video it takes to the booru.

export const CLIP_PROVIDER = 'youtube'

export const CLIP_MIME: Record<ClipKind, string> = { audio: 'audio/ogg', video: 'video/mp4' }

export interface ClipRef { provider: string, video_id: string, start_ms: number, end_ms: number }

export interface MadeClip {
  /** Stable for this clip, so a retried post resumes (attachmentUpload.ts). */
  id: string
  kind: ClipKind
  blob: Blob
  video: string
  /** The slice the engine planned, in seconds. */
  begin: number
  end: number
  /** The picture's size, video only, when the player has read it. */
  w?: number
  h?: number
}

export function clipRef(c: Pick<MadeClip, 'video' | 'begin' | 'end'>): ClipRef {
  return { provider: CLIP_PROVIDER, video_id: c.video, start_ms: Math.round(c.begin * 1000), end_ms: Math.round(c.end * 1000) }
}

export function clipFileName(c: Pick<MadeClip, 'kind' | 'video' | 'begin' | 'end'>): string {
  const r = clipRef(c)
  return `clip-${r.video_id}-${r.start_ms}-${r.end_ms}.${c.kind === 'audio' ? 'ogg' : 'mp4'}`
}

/** Why these bytes are not an engine clip of this type, or null when they are. */
export function engineClipRefusal(head: Uint8Array, mimetype: string): string | null {
  const at = (i: number, s: string) => [...s].every((ch, k) => head[i + k] === ch.charCodeAt(0))
  if (mimetype === CLIP_MIME.audio) return head.length >= 4 && at(0, 'OggS') ? null : 'it is not the Ogg sound file the clip engine makes'
  if (mimetype === CLIP_MIME.video) return head.length >= 8 && at(4, 'ftyp') ? null : 'it is not the MP4 video the clip engine makes'
  return 'it is not a sound or video clip the clip engine makes'
}

/** sendAttachment's clear step for a clip: the check above, the file unchanged. */
export async function clearEngineClip(file: File): Promise<{ file: File }> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  const why = engineClipRefusal(head, file.type)
  if (why) throw new IdentityRefusal(file.name, { why, fix: 'make the clip again in the Clips tab' })
  return { file }
}

/** The event content for a posted clip. `encrypted` present: `file` replaces `url`. */
export function clipContent(args: {
  clip: Pick<MadeClip, 'kind' | 'video' | 'begin' | 'end' | 'w' | 'h'>
  contentUri: string
  encrypted: Omit<EncryptedFileInfo, 'url'> | null
  size: number
}): Record<string, unknown> {
  const { clip, contentUri, encrypted, size } = args
  const ref = clipRef(clip)
  const info: Record<string, unknown> = {
    mimetype: CLIP_MIME[clip.kind],
    size,
    duration: ref.end_ms - ref.start_ms,
  }
  if (clip.kind === 'video' && clip.w && clip.h) { info.w = Math.round(clip.w); info.h = Math.round(clip.h) }
  return {
    msgtype: clip.kind === 'audio' ? 'm.audio' : 'm.video',
    body: clipFileName(clip),
    ...(encrypted ? { file: { ...encrypted, url: contentUri } } : { url: contentUri }),
    info,
    'net.41chan.clip': ref,
  }
}

export interface ClipView {
  kind: ClipKind
  /** Plain media. */
  mxc: string | null
  /** Encrypted media (the spec's EncryptedFile). */
  file: EncryptedFileInfo | null
  mimetype: string | null
  durationMs: number | null
  ref: ClipRef | null
}

/**
 * How a row reads an m.audio or m.video event, from anyone's client: the media
 * to play and, when it is a Waveboard clip, where it came from. Null when it is
 * neither kind or names no media.
 */
export function clipOf(content: Record<string, unknown> | undefined): ClipView | null {
  if (!content) return null
  const kind: ClipKind | null = content.msgtype === 'm.audio' ? 'audio' : content.msgtype === 'm.video' ? 'video' : null
  if (!kind) return null
  const file = content.file && typeof content.file === 'object' && typeof (content.file as { url?: unknown }).url === 'string'
    ? content.file as EncryptedFileInfo : null
  const mxc = !file && typeof content.url === 'string' && content.url.startsWith('mxc://') ? content.url : null
  if (!file && !mxc) return null
  const info = (content.info && typeof content.info === 'object' ? content.info : {}) as { mimetype?: unknown, duration?: unknown }
  const r = content['net.41chan.clip'] as Partial<ClipRef> | undefined
  const int = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0
  const ref = r && typeof r === 'object' && r.provider === CLIP_PROVIDER && typeof r.video_id === 'string'
    && /^[A-Za-z0-9_-]{11}$/.test(r.video_id) && int(r.start_ms) && int(r.end_ms) && (r.end_ms as number) > (r.start_ms as number)
    ? { provider: CLIP_PROVIDER, video_id: r.video_id, start_ms: r.start_ms as number, end_ms: r.end_ms as number } : null
  return {
    kind,
    mxc,
    file,
    mimetype: typeof info.mimetype === 'string' ? info.mimetype : null,
    durationMs: int(info.duration) ? info.duration as number : null,
    ref,
  }
}

/** "4 s", "1:05" -- a clip's length for the row. */
export function formatClipLength(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
