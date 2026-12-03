import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useClient } from '../client/clientContextValue'
import { fetchEncryptedMediaSrc, fetchMediaSrc, mediaRecovery, type ThumbSize } from '../client/media'
import { healableStatus } from '../client/mediaRecovery'
import { useFileVersion } from './useFileVersion'
import type { EncryptedFileInfo } from '../client/encryptedFile'
import { reportIgnored } from '../client/report'
import { withRetry, type RetryPolicy } from '../client/goFish'
import { mediaErrorStatus } from '../client/mediaError'
import { MediaErrorCard } from './MediaErrorCard'

// Retry transient media failures (heavy sync starves fetches) before showing the
// unavailable state: five attempts, waits of 0.8s, 1.6s, 3.2s, 6.4s -> gives up
// after ~12s.
const MEDIA_RETRY: RetryPolicy = { maxAttempts: 5, baseDelayMs: 800 }

// Fallback box width for a lazy image whose event carried no dimensions.
const PLACEHOLDER_W = 320

// Renders an mxc:// image by fetching it through the media gateway with the
// client's bearer token and showing the resulting blob. Owns the object-URL
// lifecycle: fetch on mount / mxc change, revoke on cleanup so blobs don't leak
// as the timeline scrolls. `width` requests a thumbnail; omit for full size.
export function AuthedImage({
  mxc,
  file,
  mimetype,
  width,
  roomId,
  alt,
  maxHeight = 320,
  onClick,
  fill = false,
  transparentLoading = false,
  fallback,
  reserve,
  lazy = false,
}: {
  mxc: string
  /** An ENCRYPTED attachment. When present it wins: the ciphertext is fetched
   *  at full size and decrypted here, and `width` is ignored because encrypted
   *  media has no thumbnails on this server, ever (H3). */
  file?: EncryptedFileInfo | null
  /** The event's info.mimetype. Only used for the encrypted path: the decrypted
   *  bytes become a Blob and the browser needs to be told what they are. */
  mimetype?: string
  width?: ThumbSize
  /** The room being rendered. Required for media in ENCRYPTED rooms. */
  roomId?: string
  alt?: string
  maxHeight?: number
  onClick?: () => void
  fill?: boolean
  transparentLoading?: boolean
  // Rendered instead of the error card (MediaErrorCard) when the fetch fails
  // (e.g. a room avatar the media gateway can't serve -> fall back to an initial).
  fallback?: ReactNode
  // Fetch via the homeserver's authenticated-media endpoint instead of the
  // fourier-auth gateway. Used for avatars/chrome, which the content gate 403s.
  // The box this image is KNOWN to occupy, derived from the event's own
  // info.w/info.h before anything is fetched. When given, the placeholder and
  // the loaded image are the same size, so the row's height is settled from
  // first paint and never changes.
  //
  // Without it an inline image is 120x90 while loading and up to maxHeight
  // afterwards -- a late jump of a couple hundred px per image, which is what
  // fought the timeline's follow-the-bottom behaviour.
  reserve?: { width: number; height: number }
  // Opt-in prefetch. Defer the fetch until the image is near the viewport, and
  // hold its space with a placeholder until it arrives.
  //
  // OPT-IN rather than universal, deliberately. Chrome -- avatars, emoji,
  // receipts, nav -- is small, already inside a sized parent, and wants to be
  // there the instant it renders. Only the big content pictures are worth
  // deferring, and they are the only ones whose late arrival shifts the page.
  lazy?: boolean
}) {
  const { client } = useClient()
  const [src, setSrc] = useState<string | null>(null)
  // The failure, once the retries are spent: its HTTP status, or null when the
  // request got no answer. Drawn as a MediaErrorCard (boo.52). `gen` is the
  // media recovery generation it failed at: the card heals once that moves on.
  const [error, setError] = useState<{ status: number | null; gen: number } | null>(null)
  // "Try again" on the card: a new attempt is a new effect run with a fresh
  // retry budget.
  const [attempt, setAttempt] = useState(0)
  // Track the current object URL across renders so cleanup always revokes the
  // exact blob this instance created, even if mxc changes mid-flight.
  const revokeRef = useRef<(() => void) | null>(null)
  // A lazy image starts un-requested and becomes requested once it is near the
  // viewport; an eager one is requested from the start.
  const [near, setNear] = useState(!lazy)
  // A replaced picture's new file version: in the deps below, so the picture
  // refetches under its new URL the moment the replacement lands (useFileVersion.ts).
  const version = useFileVersion(file ? null : mxc)
  const boxRef = useRef<HTMLSpanElement | null>(null)
  // The source this card has already healed once, so it never heals twice for
  // one failure (tc-media-retry). A ref, read only in the effect: a state here
  // would re-run the heal effect and cancel the heal it just started.
  const healedRef = useRef<string | null>(null)
  const sourceKey = file?.url ?? `${mxc}#${width ?? ''}`
  // Names WHICH request shape failed. "An image did not load" does not say
  // whether the gateway's sized path broke or the whole media route did, and
  // those are very different faults. The width is in the scope because the
  // gateway snaps to a fixed size list, so one misconfigured size fails alone
  // -- invisible when every failure logs the same line.
  const failureScope = width ? `media: thumbnail w=${width}` : 'media: original'

  useEffect(() => {
    if (!lazy || near) return
    const el = boxRef.current
    if (!el) return
    // No IntersectionObserver (or no element to watch) must mean "load it",
    // never "load it never". A missing capability may not become a blank
    // timeline.
    if (typeof IntersectionObserver === 'undefined') {
      // Off the effect body, like the reset below: a synchronous setState in an
      // effect is the cascading-render rule (G-tc01). The observer callback
      // needs no such care -- it already fires outside render.
      queueMicrotask(() => setNear(true))
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true)
      },
      // Roughly a screen and a half of runway in each direction, so a picture
      // is already decoded by the time it scrolls in. This is what turns
      // "loads when you reach it" into "is simply there".
      { rootMargin: '800px 0px', threshold: 0 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [lazy, near])

  useEffect(() => {
    if (!client || !near) return
    let cancelled = false

    // Reset for the new mxc off the effect body (a microtask -- not a synchronous
    // setState-in-effect) so the previous image clears before the new one loads.
    queueMicrotask(() => {
      if (!cancelled) {
        setSrc(null)
        setError(null)
      }
    })

    // One fetcher. The server decides whether an mxc is chrome or content and
    // applies the matching rule, so the call site no longer has to know --
    // which is what the flag used to encode, in nine places.
    // The encrypted path when there is a file object, the plaintext one
    // otherwise. Both return the same {src, revoke}, so everything below is
    // shared -- including the retry, which an encrypted image needs just as
    // much because it is a full-size download every time.
    //
    // A heavy initial sync starves media fetches, so a failure here is usually
    // transient: retry with backoff before giving up, so images self-heal
    // instead of sticking at an error card until the user navigates
    // away and back (goFish.ts; no dead states). The budget belongs to this
    // effect run: a new source, a new version or a newly near image starts
    // with a fresh one.
    const run = withRetry(
      () =>
        file
          ? fetchEncryptedMediaSrc(client, file, mimetype ?? undefined, roomId)
          : fetchMediaSrc(client, mxc, width, roomId),
      MEDIA_RETRY,
      // Only once the retries are spent. Reporting each attempt would turn an
      // expected sync-starvation blip into four console lines per image, which
      // is how a log stops being read. fetchMediaSrc keeps the response status
      // and body in this error precisely so this line can carry them (D-tp16).
      (err) => {
        reportIgnored(failureScope, err)
        setError({ status: mediaErrorStatus(err), gen: mediaRecovery.generation() })
      },
    )
    void run.value.then(({ src: resolved, revoke }) => {
      if (cancelled) {
        // Component moved on before the fetch resolved -- clean up immediately.
        revoke()
        return
      }
      revokeRef.current = revoke
      healedRef.current = null
      setSrc(resolved)
    })

    return () => {
      cancelled = true
      run.cancel()
      if (revokeRef.current) {
        revokeRef.current()
        revokeRef.current = null
      }
    }
    // file.url identifies the ciphertext; the key travels with it, so a changed
    // file object means different bytes and must refetch.
  }, [client, mxc, file, mimetype, width, roomId, near, version, attempt, failureScope])

  // The heal (tc-media-retry). A failure whose status could change -- no
  // answer, a server error, a refusal a fresh token might lift -- tries ONCE
  // more by itself, when the page's media recovery moves past the generation
  // it failed at: the gate answered again (mediaRecovery.ts). The card stays up
  // while it tries, so nothing flickers, and a heal that fails puts the new
  // answer on the card and leaves it there with its "Try again"
  // (fail-loudly-no-fallbacks). A refused token is renewed by the fetch itself,
  // once per burst for the whole page, never once per picture.
  useEffect(() => {
    if (!client || !error || !healableStatus(error.status)) return
    if (healedRef.current === sourceKey) return
    let cancelled = false
    let started = false
    const heal = () => {
      if (cancelled || started) return
      started = true
      healedRef.current = sourceKey
      const fetched = file
        ? fetchEncryptedMediaSrc(client, file, mimetype ?? undefined, roomId)
        : fetchMediaSrc(client, mxc, width, roomId)
      fetched.then(
        ({ src: resolved, revoke }) => {
          if (cancelled) {
            revoke()
            return
          }
          revokeRef.current?.()
          revokeRef.current = revoke
          healedRef.current = null
          setError(null)
          setSrc(resolved)
        },
        (err: unknown) => {
          if (cancelled) return
          reportIgnored(`${failureScope} (heal)`, err)
          setError({ status: mediaErrorStatus(err), gen: mediaRecovery.generation() })
        },
      )
    }
    const unsubscribe = mediaRecovery.subscribe(heal)
    // Recovered between the failure and this effect: heal now, off the effect
    // body (G-tc01).
    if (mediaRecovery.generation() > error.gen) queueMicrotask(heal)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [client, error, sourceKey, file, mimetype, mxc, width, roomId, failureScope])

  // The box this image occupies, and the single authority for it: the
  // placeholder and the loaded picture must agree exactly or the row resizes
  // the moment the bytes land, which is the shuffling this exists to stop.
  //
  // The event's own info.w/h when it has them. When it does not -- and only for
  // a lazy image, so nothing else changes shape -- a 4:3 box at the requested
  // thumbnail width. A guess, but a STABLE one, and a letterboxed picture beats
  // a timeline that jumps every time one arrives.
  const box =
    reserve ??
    (lazy && !fill
      ? {
          width: width ?? PLACEHOLDER_W,
          height: Math.round((width ?? PLACEHOLDER_W) * 0.75),
        }
      : undefined)

  if (error) {
    if (fallback !== undefined) return <>{fallback}</>
    return <MediaErrorCard status={error.status} box={box} onRetry={() => setAttempt((n) => n + 1)} />
  }

  if (!src) {
    // A LAZY image must always render its box, even when transparent: the box
    // is both the space being held and the element the observer watches, so
    // returning null here would leave nothing to observe and the fetch would
    // never start at all.
    if (transparentLoading && !lazy) return null
    return (
      <span
        ref={boxRef}
        // The sheen says "loading", so it runs only once the picture is
        // requested: a lazy box far down the scrollback holds its space
        // still, and its sheen starts when it comes near and the fetch does.
        // Either way the box goes when the bytes or the error arrive, which is
        // what ends the sheen (checks/cssAnimations.check.ts, loaders).
        className={transparentLoading ? undefined : near ? 'tc-media-ph tc-media-ph--loading' : 'tc-media-ph'}
        style={
          fill
            ? { display: 'block', width: '100%', height: '100%' }
            : {
                display: 'block',
                width: box?.width ?? 120,
                height: box?.height ?? 90,
                // As the loaded picture has: without it an unloaded 320px box in
                // a narrow thread view ran under the reactions beside it.
                maxWidth: '100%',
              }
        }
        aria-label="loading image"
      />
    )
  }

  return (
    <img
      src={src}
      alt={alt ?? 'image'}
      onClick={onClick}
      style={
        fill
          ? {
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
              cursor: onClick ? 'pointer' : 'default',
            }
          : box
            ? {
                // Same box as the placeholder it replaces -- contain, so an
                // info.w/h that disagrees with the real thumbnail letterboxes
                // instead of resizing the row.
                width: box.width,
                height: box.height,
                objectFit: 'contain',
                maxWidth: '100%',
                borderRadius: 8,
                display: 'block',
                cursor: onClick ? 'pointer' : 'default',
              }
            : {
                maxWidth: '100%',
                maxHeight,
                borderRadius: 8,
                display: 'block',
                cursor: onClick ? 'pointer' : 'default',
              }
      }
    />
  )
}
