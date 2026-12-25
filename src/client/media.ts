import type { MatrixClient } from 'matrix-js-sdk'
import { fileVersionOf } from './fileVersions'
import { decryptAttachment, type EncryptedFileInfo } from './encryptedFile'
import { createLimiter } from './concurrency'
import { BOORU_MEDIA_SERVER, booruMediaUrl } from './booruRef'
import { MediaFetchError } from './mediaError'
import { blobUrl } from './blobUrl'
import { createMediaRecovery, renewAgain, type Renewal } from './mediaRecovery'

// ---------------------------------------------------------------------------
// Media. ONE path, for every mxc, every size, every caller.
//
// It used to be three. An original went to the fourier-auth gateway, which
// returned a JSON envelope wrapping a presigned R2 URL that was then handed to
// an <img src> -- four hundred characters of X-Amz-Signature in the DOM. A
// thumbnail went to the same gateway but got bytes back. And anything the
// gateway called chrome went straight to the homeserver instead, because the
// gate 403'd avatars: fetchHomeserverThumb existed purely to route around a
// server that was answering the wrong question.
//
// The server now classifies media itself -- site asset (avatar, emoji, room
// icon) versus content -- and applies the matching rule, so the client no
// longer has to know which is which. Everything is:
//
//   GET {homeserver}/_matrix/client/v1/media/{download,thumbnail}/{server}/{id}
//   Authorization: Bearer <token>
//
// which is the standard Matrix authenticated-media endpoint. Cloudflare serves
// it from R2; 41chan never touches the bytes. No envelope, no presigned URL, no
// second path for chrome, nothing to cache-and-reuse before it expires.
// ---------------------------------------------------------------------------

// Thumbnail widths the server honors (snapped server-side to its
// ALLOWED_THUMB_SIZES). Exposed so callers pick a real size, not an arbitrary
// one that would just get snapped anyway.
export const THUMB_SIZES = [180, 320, 360, 720, 850] as const
export type ThumbSize = (typeof THUMB_SIZES)[number]

export interface ParsedMxc {
  serverName: string
  mediaId: string
}

// Parse an mxc:// URI into { serverName, mediaId }, or null if it isn't a
// well-formed mxc:// (so callers can fall back to showing the raw body).
export function parseMxc(mxc: string): ParsedMxc | null {
  const m = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(mxc.trim())
  if (!m) return null
  return { serverName: m[1], mediaId: m[2] }
}

// The browser's cache key for a full-size download, and nothing else: the
// server ignores it (the media Worker passes only w, h and room_id on to the
// gate). It exists because the bytes behind a download URL changed ONCE, on
// 2026-09-30, when every Matrix image became its one stripped file (fourier-
// tunnel canon.js). Those URLs had been served `immutable` for a year, so a
// browser that fetched one before then kept the unstripped original, prompt
// and all, and never asked again -- the operator saved booru post 464914 from
// Technetium and got the prompt while the server was serving the stripped file.
// A new key is the only thing that reaches a cache the server cannot see.
// Thumbnails do not carry it: none held generation data, so none changed.
// Change it only if a download's bytes are ever rewritten again, which canon's
// design forbids -- an image's one file is final from its first serve.
const DOWNLOAD_CANON = '1'

// Build the media URL for an mxc. With `width`, a thumbnail; without, the full
// download. Returns null for a malformed mxc.
//
// The homeserver's own origin, not a separate gateway host: this is the URL
// Element already uses, so both clients hit the same path and get the same
// answer from the same check. A second origin would be a second path, which is
// the thing being removed.
export function mediaUrl(
  client: MatrixClient,
  mxc: string,
  width?: ThumbSize,
  roomId?: string,
): string | null {
  const parsed = parseMxc(mxc)
  if (!parsed) return null
  // A picture an event references on the booru (booruRef.ts): its bytes are
  // at the booru's media gate, never the homeserver, and the gate takes the
  // same Bearer. No room hint and no file version: the gate keys on the file
  // name alone, and a booru file name is its md5, so it never changes.
  if (parsed.serverName === BOORU_MEDIA_SERVER) return booruMediaUrl(parsed.mediaId, width)
  const base = client.getHomeserverUrl().replace(/\/+$/, '')
  const kind = width ? 'thumbnail' : 'download'
  const path =
    `${base}/_matrix/client/v1/media/${kind}/` +
    `${encodeURIComponent(parsed.serverName)}/${encodeURIComponent(parsed.mediaId)}`
  const q = new URLSearchParams()
  if (width) {
    q.set('width', String(width))
    q.set('height', String(width))
    q.set('method', 'scale')
  } else {
    q.set('canon', DOWNLOAD_CANON)
  }
  // The room hint, sent ONLY when the room is actually encrypted -- which is
  // what this comment always claimed and the code did not do.
  //
  // In an ENCRYPTED room the mxc lives inside the ciphertext, so the server
  // cannot see which room the media belongs to and has no other way to
  // authorize it. In an UNENCRYPTED room the server can already see the event,
  // so the hint tells it nothing it does not know -- and sending it anyway asks
  // a stricter question ("is this media yours in THAT room") about media that
  // is legitimately rendered elsewhere: a forward, a thread panel, a gallery
  // cell. That is the shape of 403 this path has already produced twice, and
  // the branch avatars never take -- which is why avatars were never affected.
  const encrypted = roomId ? (client.getRoom(roomId)?.hasEncryptionStateEvent() ?? false) : false
  if (roomId && encrypted) q.set('room_id', roomId)
  // A REPLACED picture's file version (fileVersions.ts): the same mxc now
  // serves a new file, and only a new URL reaches a browser that cached the
  // old one as immutable. Pictures never replaced carry none.
  const version = fileVersionOf(client, mxc)
  if (version) q.set('v', version)
  const qs = q.toString()
  return qs ? `${path}?${qs}` : path
}

// ---------------------------------------------------------------------------
// Blob cache.
//
// The HTTP response is immutable and cached for a year, so re-viewing an image
// costs no network. It still cost a fresh createObjectURL and a fresh decode on
// every mount, and AuthedImage blanks its src before fetching -- so an image
// you had already seen visibly reloaded every time you opened it.
//
// The version of this file before the one-path rewrite cached resolved URLs for
// exactly this reason. Removing it was a regression: "no URL whose lifetime
// needs managing" was true of PRESIGNED urls and said nothing about blobs.
//
// Refcounted, because the alternative is choosing between two bugs. Revoking on
// every unmount is what caused this; never revoking leaks every image the
// session ever displayed. So: hand the same object URL to every caller that
// wants it, and only revoke once nothing holds it AND it has aged out.
// ---------------------------------------------------------------------------

// Six: the classic per-host parallel limit, and past it the server is the
// bottleneck anyway. The cap matters more than the number -- unbounded is what
// made the visible thumbnails wait behind the off-screen ones.
const MAX_CONCURRENT_MEDIA = 6
const mediaLimiter = createLimiter(MAX_CONCURRENT_MEDIA)

const BLOB_CACHE_MAX = 64

interface CachedBlob {
  url: string
  refs: number
}

const blobs = new Map<string, CachedBlob>()
const inFlight = new Map<string, Promise<string>>()
// Bumped when a session ends (resetMediaCache). A download that began under
// the old session lands after it: its bytes go to the caller that asked, and
// never into the cache the next account reads from.
let epoch = 0

// Identity-checked: a revoke handed out under an ended session must not count
// down the next session's entry for the same url.
function release(key: string, entry: CachedBlob): void {
  if (blobs.get(key) !== entry) return
  if (entry.refs > 0) entry.refs -= 1
  evict()
}

/**
 * A session ended: every decoded picture it fetched is let go, and nothing it
 * still has on the way is cached when it lands. Called by sessionCaches.ts.
 * A picture still on screen keeps drawing until its row unmounts (the login
 * screen replaces them all); its revoke then does nothing.
 */
export function resetMediaCache(): void {
  for (const e of blobs.values()) URL.revokeObjectURL(e.url)
  blobs.clear()
  inFlight.clear()
  renewal = null
  epoch += 1
}

/** For the check: how much the cache holds. */
export function mediaCacheSize(): { blobs: number; inFlight: number } {
  return { blobs: blobs.size, inFlight: inFlight.size }
}

// Only entries nothing is holding are evictable; a wall of thumbnails larger
// than the cache must not revoke a URL that is still on screen.
function evict(): void {
  if (blobs.size <= BLOB_CACHE_MAX) return
  for (const [k, e] of blobs) {
    if (blobs.size <= BLOB_CACHE_MAX) break
    if (e.refs === 0) {
      URL.revokeObjectURL(e.url)
      blobs.delete(k)
    }
  }
}

// A dead token's refusal, renewed once. This fetch goes around the SDK, so the
// SDK's own refresh -- which runs only on its own requests -- never sees it: a
// tab waking from the background sends a token past its five-minute life, the
// gate answers 403 ("the token sees no room"), and AuthedImage's retries all
// send the same dead token. One SDK call runs the SDK's refresh (early when it
// knows the expiry, on M_UNKNOWN_TOKEN when it does not).
//
// Once per BURST, not once per token for ever (tc-media-retry): a burst of
// refusals shares the one call, and the same token is asked about again only
// once that call settled RENEW_AGAIN_MS ago (mediaRecovery.renewAgain). Keyed
// by token alone, a renewal that ran while the auth service was down -- and so
// changed nothing -- was remembered for the rest of the token's life, and every
// later refusal skipped the renewal that would by then have worked.
let renewal: (Renewal & { done: Promise<void> }) | null = null
function renewOnce(client: MatrixClient, token: string): Promise<void> {
  if (renewAgain(renewal, token, Date.now())) {
    const r: Renewal & { done: Promise<void> } = {
      token,
      settledAt: null,
      done: client.whoami().then(
        () => { r.settledAt = Date.now() },
        () => { r.settledAt = Date.now() },
      ),
    }
    renewal = r
  }
  return renewal!.done
}

// One recovery stream for the whole page (mediaRecovery.ts): every media
// answer is noted here, a transient failure arms one probe, and a failure card
// heals once when the generation moves on.
export const mediaRecovery = createMediaRecovery({
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
})
if (typeof window !== 'undefined') {
  // Back online: ask now rather than at the probe's next step.
  window.addEventListener('online', () => mediaRecovery.nudge())
}

// The probe: the same request, with whatever token is current, its body
// discarded. It reports only the status the gate answered.
function probeOf(client: MatrixClient, url: string) {
  return () =>
    mediaLimiter.run(async () => {
      const token = client.getAccessToken()
      if (!token) return null
      try {
        const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
        await resp.body?.cancel().catch(() => {})
        return resp.status
      } catch {
        return null
      }
    })
}

// The one request both paths make: the token as a Bearer; on a refusal, one
// renewal (shared by the burst) and one retry, only when the renewal produced
// a NEW token -- an unchanged token means the refusal was a real one. The
// final answer, or the lack of one, goes to the recovery stream.
async function fetchWithRenewal(client: MatrixClient, url: string, token: string): Promise<Response> {
  let resp: Response
  try {
    resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (resp.status === 401 || resp.status === 403) {
      await renewOnce(client, token)
      const fresh = client.getAccessToken()
      if (fresh && fresh !== token) {
        resp = await fetch(url, { headers: { Authorization: `Bearer ${fresh}` } })
      }
    }
  } catch (err) {
    mediaRecovery.noteAnswer(null, probeOf(client, url))
    throw err
  }
  mediaRecovery.noteAnswer(resp.status, probeOf(client, url))
  return resp
}

// Fetch an mxc with the client's token and return an object URL for the bytes.
// The caller MUST revoke() on cleanup or it leaks the blob.
//
// A blob for everything, originals included. An <img src> cannot send an
// Authorization header, so the only alternatives are a credential in the URL
// (which is what the presigned envelope was, and why it is gone) or fetching
// the bytes ourselves. This is the second.
export async function fetchMediaSrc(
  client: MatrixClient,
  mxc: string,
  width?: ThumbSize,
  roomId?: string,
): Promise<{ src: string; revoke: () => void }> {
  const url = mediaUrl(client, mxc, width, roomId)
  if (!url) throw new Error(`invalid mxc URI: ${mxc}`)

  // Keyed by the URL ACTUALLY REQUESTED, not by the arguments that produced it.
  // The same picture shown in the room, in a thread panel and in a gallery cell
  // is one identical request once the room hint is gone -- keying on roomId
  // made it three cache entries and three downloads of the same bytes.
  const key = url

  // Already decoded and still held: hand back the SAME object URL, so the
  // browser reuses the image it already has rather than decoding it again.
  const cached = blobs.get(key)
  if (cached) {
    cached.refs += 1
    blobs.delete(key)
    blobs.set(key, cached) // touch for LRU
    return { src: cached.url, revoke: () => release(key, cached) }
  }
  const startedIn = epoch

  const token = client.getAccessToken()
  if (!token) throw new Error('no access token available for media fetch')

  // Coalesce concurrent requests for the same image. A timeline mounting the
  // same avatar twenty times at once should fetch once, not twenty times.
  let pending = inFlight.get(key)
  if (!pending) {
    pending = mediaLimiter.run(async () => {
      const resp = await fetchWithRenewal(client, url, token)
      if (!resp.ok) {
        // Keep the body. Discarding it is why a media failure could only ever
        // be diagnosed from the browser's network tab.
        const detail = await resp.text().catch(() => '')
        // The status travels as a number (boo.52): the card that replaces the
        // picture reads it, and never parses it back out of this text.
        throw new MediaFetchError(
          resp.status,
          `media fetch failed (${resp.status}) ${url} :: ${detail.slice(0, 200)}`,
        )
      }
      // The server's Content-Type is someone else's choice: blobUrl keeps it
      // only when it is a format the browser draws or plays.
      return blobUrl(await resp.blob(), resp.headers.get('content-type'))
    })
    inFlight.set(key, pending)
    // `.finally()` returns a NEW promise, which rejects whenever `pending`
    // does -- and nothing awaits that one. The caller's `await pending` handles
    // the real rejection; this derived branch had no handler at all, which is
    // the "Uncaught (in promise)" a failing image produced. Neutralise the
    // derived chain ONLY: `pending` itself still rejects for whoever awaited
    // it, so the error still reaches AuthedImage's retry and report path.
    const mine = pending
    void pending.finally(() => { if (inFlight.get(key) === mine) inFlight.delete(key) }).catch(() => {})
  }

  const objUrl = await pending

  // The session that asked has ended: hand the picture to this caller alone.
  if (epoch !== startedIn) return { src: objUrl, revoke: () => URL.revokeObjectURL(objUrl) }

  const existing = blobs.get(key)
  if (existing) {
    // Another caller won the race and cached it; drop ours rather than leak.
    if (existing.url !== objUrl) URL.revokeObjectURL(objUrl)
    existing.refs += 1
    return { src: existing.url, revoke: () => release(key, existing) }
  }
  const entry: CachedBlob = { url: objUrl, refs: 1 }
  blobs.set(key, entry)
  evict()
  return { src: objUrl, revoke: () => release(key, entry) }
}

// ---------------------------------------------------------------------------
// Encrypted attachments (E6).
//
// Deliberately NOT sharing the blob cache or the thumbnail path above, for a
// reason that is a property of the format rather than a shortcut:
//
//   - THERE ARE NO THUMBNAILS, EVER (H3, verified against this server). The
//     upload is application/octet-stream, which fails the server's
//     supported-format gate, and dynamic thumbnailing is off -- a thumbnail
//     request errors. Every encrypted image is a full-size download to show a
//     preview at all, so asking for a width here would be a lie.
//   - THE CACHE KEY ABOVE IS THE REQUESTED URL, and two different encrypted
//     images can share neither a URL nor bytes. A fresh key and IV per upload
//     means the same picture uploaded twice has different ciphertext, a
//     different address and a different hash, so the dedup the plaintext path
//     relies on cannot apply and must not be claimed.
//
// The decrypted bytes are held as a blob URL with the same {src, revoke}
// contract as fetchMediaSrc, so callers do not branch on which one they got.
export async function fetchEncryptedMediaSrc(
  client: MatrixClient,
  file: EncryptedFileInfo,
  mimetype?: string,
  roomId?: string,
): Promise<{ src: string; revoke: () => void }> {
  if (!file.url) throw new Error('encrypted attachment has no url yet')
  const url = mediaUrl(client, file.url, undefined, roomId)
  if (!url) throw new Error(`invalid mxc URI: ${file.url}`)
  const token = client.getAccessToken()
  if (!token) throw new Error('no access token available for media fetch')

  return mediaLimiter.run(async () => {
    // The same renewal on a refusal as a plain picture: an encrypted one in a
    // DM is refused by a dead token just the same, and had no renewal at all.
    const resp = await fetchWithRenewal(client, url, token)
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '')
      throw new MediaFetchError(resp.status, `encrypted media fetch failed (${resp.status}) :: ${detail.slice(0, 200)}`)
    }
    // decryptAttachment verifies the sha256 BEFORE decrypting and throws on a
    // mismatch. Do not catch that into a placeholder image: bytes that fail the
    // hash were altered or truncated, and rendering them anyway is the failure
    // the hash exists to prevent.
    const plain = await decryptAttachment(await resp.arrayBuffer(), file)
    // The mimetype is the SENDER's (the event's info): blobUrl keeps it only
    // when it is a format the browser draws or plays.
    const src = blobUrl(plain, mimetype)
    return { src, revoke: () => URL.revokeObjectURL(src) }
  })
}
