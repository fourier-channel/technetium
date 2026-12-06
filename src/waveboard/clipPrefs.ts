import type { AccountDataSpec } from '../client/accountDataEcho'
import type { ClipKind } from './relayJob'
import { clampQuality, HEIGHTS, QUALITY_DEFAULT, type ClipQuality } from './clipSettings'

// What the Clips tab remembers (ledger D9): sound or video, and the quality.
// User state, so it lives in ACCOUNT DATA and follows the person to every
// device (the persistence law), written through echoSync: dragged fast, the
// server ends where the last move said, and a failed save is undone on screen
// and reported. Kept until the person resets it from the tab. The link and the
// slice times are NOT kept: they are this clip's, not a preference.
// Pure, so checks/waveboardClipPost.check.ts drives it against a fake server.

export const CLIP_PREFS_EVENT = 'net.41chan.tc.waveboard_clip'

export interface ClipPrefs {
  kind: ClipKind
  quality: ClipQuality
}

export const CLIP_PREFS_DEFAULT: ClipPrefs = { kind: 'audio', quality: QUALITY_DEFAULT }

/** A stored height that is not one the tab offers reads as the default. */
function height(h: number): number {
  return (HEIGHTS as readonly number[]).includes(h) ? h : QUALITY_DEFAULT.height
}

export function parseClipPrefs(content: unknown): ClipPrefs | null {
  if (!content || typeof content !== 'object') return null
  const c = content as { kind?: unknown, quality?: unknown }
  const kind: ClipKind = c.kind === 'video' ? 'video' : 'audio'
  const q = c.quality && typeof c.quality === 'object' ? c.quality as Partial<ClipQuality> : {}
  const quality = clampQuality(q)
  return { kind, quality: { ...quality, height: height(quality.height) } }
}

export const CLIP_PREFS_ECHO: AccountDataSpec<ClipPrefs> = {
  type: CLIP_PREFS_EVENT,
  parse: parseClipPrefs,
  empty: CLIP_PREFS_DEFAULT,
  same: (a, b) => a.kind === b.kind
    && a.quality.audio_kbps === b.quality.audio_kbps
    && a.quality.video_kbps === b.quality.video_kbps
    && a.quality.height === b.quality.height,
  // Integers only (G-bf04): clampQuality rounds every field.
  content: (p) => ({ kind: p.kind, quality: { audio_kbps: p.quality.audio_kbps, video_kbps: p.quality.video_kbps, height: p.quality.height } }),
  subject: 'clip settings',
  unreadable: 'the saved clip settings are not readable, so the tab starts from the defaults; changing one saves them again',
  failed: 'the clip settings went back to how they were; try again once the connection is back',
}
