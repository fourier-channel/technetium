import { useEffect, useRef, useState } from 'react'
import { useClient } from '../client/clientContextValue'
import { fetchEncryptedMediaSrc, fetchMediaSrc } from '../client/media'
import { formatClipLength, type ClipView } from '../waveboard/clipPost'
import { isZeroOn, useZero, ZERO_NOT_AVAILABLE } from '../client/zeroState'

// A sound or video message in the timeline (m.audio / m.video, a Waveboard
// clip or anyone's). Nothing is fetched until the reader presses play: a
// clip can be tens of megabytes, and a timeline scrolled past should not
// download them. The bytes come through the one media path (client/media.ts):
// the gate decides who may play it, and an encrypted clip is decrypted here.
// Where a Waveboard clip came from is said in words, never as a link: a link
// would send the reader to a site we do not control (egress consent).

type State =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready', src: string }
  | { state: 'failed', reason: string }

export function ClipPlayer({ view, roomId, compact = false }: { view: ClipView, roomId: string, compact?: boolean }) {
  const { client } = useClient()
  const [st, setSt] = useState<State>({ state: 'idle' })
  const revokeRef = useRef<(() => void) | null>(null)
  useEffect(() => () => { revokeRef.current?.() }, [])
  // Zero mode: a media element can spill to a temp file in Firefox whatever
  // the headers say, so sound and video fetch nothing and say so (Developer,
  // 2026-12-08; audio like video, #831).
  const zero = useZero()
  const zeroOn = zero.phase === 'on' || zero.phase === 'leaving'

  const what = view.kind === 'audio' ? 'Sound clip' : 'Video clip'
  const length = view.durationMs !== null ? `, ${formatClipLength(view.durationMs)}` : ''
  const from = view.ref
    ? ` from YouTube, ${formatClipLength(view.ref.start_ms)} to ${formatClipLength(view.ref.end_ms)}`
    : ''

  const load = async () => {
    if (!client || isZeroOn()) return
    setSt({ state: 'loading' })
    try {
      const got = view.file
        ? await fetchEncryptedMediaSrc(client, view.file, view.mimetype ?? undefined, roomId)
        : await fetchMediaSrc(client, view.mxc ?? '', undefined, roomId)
      revokeRef.current?.()
      revokeRef.current = got.revoke
      setSt({ state: 'ready', src: got.src })
    } catch (e) {
      console.error('[tc] clip: could not load:', e)
      const status = (e as { status?: unknown } | null)?.status
      setSt({
        state: 'failed',
        reason: status === 403 || status === 404
          ? 'This clip is not available to you.'
          : 'The clip could not be loaded. Press play to try again.',
      })
    }
  }

  if (zeroOn) {
    return <span className="tc-clip tc-clip--zero" style={{ fontSize: 12, opacity: 0.8 }}>{what}{length}: {ZERO_NOT_AVAILABLE}</span>
  }
  if (st.state === 'ready') {
    return view.kind === 'audio'
      ? <audio className="tc-clip-player" controls autoPlay src={st.src} style={{ width: compact ? 240 : 320, maxWidth: '100%' }} />
      : <video className="tc-clip-player" controls autoPlay src={st.src} style={{ width: compact ? 240 : 320, maxWidth: '100%', maxHeight: 360 }} />
  }
  return (
    <span className="tc-clip" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <button type="button" className="tc-pill" disabled={st.state === 'loading'} onClick={() => { void load() }} aria-label={`Play ${what.toLowerCase()}`}>
        {st.state === 'loading' ? 'Loading…' : '▶'} {what}{length}{/* ascii-ok: display glyph or label */}
      </button>
      {!compact && from && <span style={{ fontSize: 12, opacity: 0.7 }}>{from}</span>}
      {st.state === 'failed' && <span className="tc-tone-warn" style={{ fontSize: 12 }}>{st.reason}</span>}
    </span>
  )
}
