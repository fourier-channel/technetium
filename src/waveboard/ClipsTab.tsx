import { blobUrl } from '../client/blobUrl'
import { useZero, ZERO_NOT_AVAILABLE } from '../client/zeroState'
import { useEffect, useState } from 'react'
import { useClient } from '../client/clientContextValue'
import { ensureBooruSession } from '../client/booruSession'
import { detectExtension, extensionRelay } from './extensionBridge'
import {
  cutForm, fetchPlanned, JobError, parseYouTubeId, planSlice, sliceRefusal,
  type ClipKind, type JobProgress, type SocketLike,
} from './relayJob'
import {
  clampQuality, cutUrl, estimateBytes, formatBytes, HEIGHTS, MAX_CLIP_BYTES, parseTime,
  QUALITY_RANGE, relayUrl, sizeRefusal, type ClipQuality,
} from './clipSettings'
import { CLIP_PREFS_DEFAULT } from './clipPrefs'
import type { MadeClip } from './clipPost'
import { useClipPrefs } from './useClipPrefs'

// The Clips tab (ledger D9): a YouTube link and the slice to take, sound or
// video, quality capped by size with a live estimate, and the clip played
// back here, then posted where the panel was opened (the host's onPost: the
// composer's one send path, src/waveboard/clipPost.ts). The relay job is
// src/waveboard/relayJob.ts; every fetch from YouTube is the extension's,
// through its allowlist.
//
// REMEMBERED: sound or video and the quality, in account data
// (clipPrefs.ts), until the person resets them here. NOT remembered: the
// link and the slice, which belong to one clip.

type Run =
  | { state: 'idle' }
  | { state: 'running', progress: JobProgress }
  | { state: 'failed', reason: string }
  | { state: 'done', url: string, clip: MadeClip, bytes: number, mime: string }

type Post =
  | { state: 'idle' }
  | { state: 'posting' }
  | { state: 'posted' }
  | { state: 'failed', reason: string }

function progressText(p: JobProgress): string {
  if (p.stage === 'connecting') return 'Connecting to the clip engine…' // ascii-ok: display glyph or label
  if (p.stage === 'planning') return p.requests ? `Finding the clip on YouTube (${p.requests} requests)…` : 'Finding the clip on YouTube…' // ascii-ok: display glyph or label
  if (p.stage === 'fetching') return `Fetching from YouTube: ${p.done} of ${p.total} parts…` // ascii-ok: display glyph or label
  return 'Cutting the clip…' // ascii-ok: display glyph or label
}

function ClipsTabBody({ onPost }: { onPost?: (clip: MadeClip) => Promise<void> } = {}) {
  const { client } = useClient()
  const [hasExt, setHasExt] = useState<boolean | null>(null)
  const [link, setLink] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [prefs, setPrefs] = useClipPrefs(client)
  const { kind, quality } = prefs
  const setKind = (k: ClipKind) => setPrefs((p) => ({ ...p, kind: k }))
  const setQuality = (q: ClipQuality) => setPrefs((p) => ({ ...p, quality: q }))
  const [run, setRun] = useState<Run>({ state: 'idle' })
  const [post, setPost] = useState<Post>({ state: 'idle' })

  useEffect(() => {
    let live = true
    detectExtension().then((ok) => { if (live) setHasExt(ok) })
    return () => { live = false }
  }, [])

  // The played-back clip's object URL is released when it is replaced or the
  // tab closes.
  const doneUrl = run.state === 'done' ? run.url : null
  useEffect(() => () => { if (doneUrl) URL.revokeObjectURL(doneUrl) }, [doneUrl])

  const video = parseYouTubeId(link)
  const begin = parseTime(from)
  const end = parseTime(to)
  const seconds = begin !== null && end !== null ? end - begin : 0
  const refusal =
    !link.trim() ? null
      : !video ? 'That is not a YouTube video link.'
        : begin === null || end === null ? (from.trim() && to.trim() ? 'Give the times as seconds or minutes:seconds.' : null)
          : sliceRefusal(begin, end) ?? sizeRefusal(kind, seconds, quality)
  const ready = !!video && begin !== null && end !== null && refusal === null && run.state !== 'running' && hasExt === true

  const make = async () => {
    if (!video || begin === null || end === null) return
    const token = client?.getAccessToken() ?? null
    if (!token) { setRun({ state: 'failed', reason: 'You are signed out. Sign in again to make clips.' }); return }
    setPost({ state: 'idle' })
    const onProgress = (p: JobProgress) => setRun({ state: 'running', progress: p })
    onProgress({ stage: 'connecting' })
    try {
      // The relay socket rides the site's session cookie (no header can be
      // set on a WebSocket); the exchange makes sure it exists.
      await ensureBooruSession(token)
      const plan = await planSlice(() => new WebSocket(relayUrl()) as unknown as SocketLike, { video, begin, end, kind }, extensionRelay, onProgress)
      const streams = await fetchPlanned(plan, extensionRelay, onProgress)
      onProgress({ stage: 'cutting' })
      const resp = await fetch(cutUrl(), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: cutForm(plan, streams, kind, quality),
      })
      if (!resp.ok) {
        const text = (await resp.text().catch(() => '')).slice(0, 200)
        throw new JobError(resp.status === 429 ? 'You have made the most clips allowed this hour. Try again later.' : text || `The clip engine answered ${resp.status}.`)
      }
      const blob = await resp.blob()
      setRun({
        state: 'done',
        url: blobUrl(blob, blob.type),
        clip: { id: crypto.randomUUID(), kind, blob, video, begin: plan.begin, end: plan.end },
        bytes: blob.size,
        mime: blob.type,
      })
    } catch (e) {
      console.error('[tc] waveboard: clip failed:', e)
      setRun({ state: 'failed', reason: e instanceof Error ? e.message : String(e) })
    }
  }

  const postIt = async () => {
    if (run.state !== 'done' || !onPost) return
    setPost({ state: 'posting' })
    try {
      await onPost(run.clip)
      setPost({ state: 'posted' })
    } catch (e) {
      setPost({ state: 'failed', reason: e instanceof Error ? e.message : String(e) })
    }
  }
  const sameAsDefault = kind === CLIP_PREFS_DEFAULT.kind
    && quality.audio_kbps === CLIP_PREFS_DEFAULT.quality.audio_kbps
    && quality.video_kbps === CLIP_PREFS_DEFAULT.quality.video_kbps
    && quality.height === CLIP_PREFS_DEFAULT.quality.height

  const est = seconds > 0 ? estimateBytes(kind, seconds, quality) : 0
  const label = { display: 'grid', gap: 4, fontSize: 12 } as const
  const input = { font: 'inherit', fontSize: 13, padding: '5px 7px', borderRadius: 6, border: '1px solid rgba(128,128,128,0.35)', background: 'transparent', color: 'inherit' } as const

  if (hasExt === false) {
    return (
      <div role="tabpanel" style={{ padding: 16, fontSize: 13, lineHeight: 1.45 }}>
        Clips need the Waveboard extension in this browser: it fetches the video from YouTube from your own connection.
        Testers get it from the Developer.
      </div>
    )
  }

  return (
    <div role="tabpanel" className="tc-waveboard-clips" style={{ padding: 12, display: 'grid', gap: 10, fontSize: 13 }}>
      <label style={label}>
        YouTube link
        <input style={input} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" spellCheck={false} />{/* ascii-ok: display glyph or label */}
      </label>
      <div style={{ display: 'flex', gap: 8 }}>
        <label style={{ ...label, flex: 1 }}>
          Slice begin
          <input style={input} value={from} onChange={(e) => setFrom(e.target.value)} placeholder="1:23" inputMode="decimal" />
        </label>
        <label style={{ ...label, flex: 1 }}>
          Slice end
          <input style={input} value={to} onChange={(e) => setTo(e.target.value)} placeholder="1:30" inputMode="decimal" />
        </label>
      </div>
      <div role="radiogroup" aria-label="Clip kind" style={{ display: 'flex', gap: 12 }}>
        {(['audio', 'video'] as const).map((k) => (
          <label key={k} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input type="radio" name="tc-waveboard-kind" checked={kind === k} onChange={() => setKind(k)} />
            {k === 'audio' ? 'Sound' : 'Video'}
          </label>
        ))}
      </div>
      <label style={label}>
        Sound quality: {quality.audio_kbps} kbps
        <input type="range" min={QUALITY_RANGE.audio_kbps[0]} max={QUALITY_RANGE.audio_kbps[1]} step={16} value={quality.audio_kbps}
          onChange={(e) => setQuality(clampQuality({ ...quality, audio_kbps: Number(e.target.value) }))} />
      </label>
      {kind === 'video' && (
        <>
          <label style={label}>
            Video quality: {quality.video_kbps} kbps
            <input type="range" min={QUALITY_RANGE.video_kbps[0]} max={QUALITY_RANGE.video_kbps[1]} step={100} value={quality.video_kbps}
              onChange={(e) => setQuality(clampQuality({ ...quality, video_kbps: Number(e.target.value) }))} />
          </label>
          <label style={label}>
            Height
            <select style={input} value={quality.height} onChange={(e) => setQuality(clampQuality({ ...quality, height: Number(e.target.value) }))}>
              {HEIGHTS.map((h) => <option key={h} value={h}>{h}p</option>)}
            </select>
          </label>
        </>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
        <div className="tc-waveboard-estimate" style={{ fontSize: 12, opacity: 0.8, flex: 1 }}>
          {est > 0 ? `About ${formatBytes(est)} of ${formatBytes(MAX_CLIP_BYTES)}` : `Up to ${formatBytes(MAX_CLIP_BYTES)} per clip`}
        </div>
        <button type="button" className="tc-pill" disabled={sameAsDefault} title="Sound, video and quality are remembered on every device until you reset them"
          onClick={() => setPrefs(() => CLIP_PREFS_DEFAULT)}>
          Reset settings
        </button>
      </div>
      {refusal && <div className="tc-tone-warn" style={{ fontSize: 12 }}>{refusal}</div>}
      <button type="button" className="tc-pill" disabled={!ready} onClick={() => { void make() }}>
        {hasExt === null ? 'Looking for the extension…' : 'Make clip'}{/* ascii-ok: display glyph or label */}
      </button>
      {run.state === 'running' && <div aria-live="polite" style={{ fontSize: 12 }}>{progressText(run.progress)}</div>}
      {run.state === 'failed' && <div className="tc-tone-warn" aria-live="polite" style={{ fontSize: 12 }}>{run.reason}</div>}
      {run.state === 'done' && (
        <div className="tc-waveboard-result" style={{ display: 'grid', gap: 6 }}>
          {run.clip.kind === 'audio'
            ? <audio controls src={run.url} style={{ width: '100%' }} />
            : (
              <video controls src={run.url} style={{ width: '100%', maxHeight: 200 }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget
                  const clip = { ...run.clip, w: v.videoWidth, h: v.videoHeight }
                  setRun({ ...run, clip })
                }} />
            )}
          <div style={{ fontSize: 12, opacity: 0.8 }}>{formatBytes(run.bytes)}, {run.mime || 'unknown type'}.</div>
          {onPost && (
            <button type="button" className="tc-pill" disabled={post.state === 'posting' || post.state === 'posted'} onClick={() => { void postIt() }}>
              {post.state === 'posting' ? 'Posting…' : post.state === 'posted' ? 'Posted' : 'Post clip'}{/* ascii-ok: display glyph or label */}
            </button>
          )}
          {post.state === 'failed' && <div className="tc-tone-warn" aria-live="polite" style={{ fontSize: 12 }}>{post.reason}</div>}
        </div>
      )}
    </div>
  )
}

// Zero mode: making a clip plays it back in a media element, which can spill
// to disk; the tab says so and does nothing (client/zeroState.ts).
export function ClipsTab(props: { onPost?: (clip: MadeClip) => Promise<void> } = {}) {
  const zero = useZero()
  if (zero.phase === 'on' || zero.phase === 'leaving') {
    return <p className="tc-wb-note" style={{ padding: 12 }}>Clips: {ZERO_NOT_AVAILABLE} in Zero mode.</p>
  }
  return <ClipsTabBody {...props} />
}
