// The Clips tab's settings and their limits (design row d: settings capped by
// size, with a live estimate; RELAY.md "The cut" for the ranges). Pure, so
// checks/waveboardClipSettings.check.ts proves the estimate and the refusals.

import type { ClipKind } from './relayJob'

/** Where the clip engine's two routes live (the gated media host, behind
 *  gate=clip). Not the homeserver: the engine is not Synapse. */
export const WAVEBOARD_ORIGIN: string =
  (import.meta.env.VITE_WAVEBOARD_ORIGIN as string | undefined) ?? 'https://mxc.41chan.net'

export function relayUrl(origin: string = WAVEBOARD_ORIGIN): string {
  return origin.replace(/^http/, 'ws').replace(/\/+$/, '') + '/waveboard/relay'
}

export function cutUrl(origin: string = WAVEBOARD_ORIGIN): string {
  return origin.replace(/\/+$/, '') + '/waveboard/cut'
}

/** The upload limit a clip must fit (the engine refuses above it). */
export const MAX_CLIP_BYTES = 50 * 1024 * 1024

export interface ClipQuality {
  audio_kbps: number
  video_kbps: number
  height: number
}

export const QUALITY_DEFAULT: ClipQuality = { audio_kbps: 128, video_kbps: 2500, height: 720 }
export const QUALITY_RANGE = {
  audio_kbps: [16, 256],
  video_kbps: [100, 8000],
  height: [144, 720],
} as const
export const HEIGHTS = [144, 240, 360, 480, 720] as const

export function clampQuality(q: Partial<ClipQuality>): ClipQuality {
  const c = (k: keyof ClipQuality) => {
    const [lo, hi] = QUALITY_RANGE[k]
    const v = Math.round(Number(q[k] ?? QUALITY_DEFAULT[k]))
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : QUALITY_DEFAULT[k]
  }
  return { audio_kbps: c('audio_kbps'), video_kbps: c('video_kbps'), height: c('height') }
}

/** Container overhead on top of the bitrates, so the estimate errs high. */
const OVERHEAD = 1.04

/** Bytes a clip will take at these settings: bitrate times length. */
export function estimateBytes(kind: ClipKind, seconds: number, q: ClipQuality): number {
  if (!(seconds > 0)) return 0
  const kbps = kind === 'audio' ? q.audio_kbps : q.audio_kbps + q.video_kbps
  return Math.ceil((kbps * 1000 * seconds * OVERHEAD) / 8)
}

/** Why these settings cannot be cut, in words, or null when they fit. */
export function sizeRefusal(kind: ClipKind, seconds: number, q: ClipQuality): string | null {
  const est = estimateBytes(kind, seconds, q)
  if (est <= MAX_CLIP_BYTES) return null
  return `At these settings the clip would be about ${formatBytes(est)}, over the ${formatBytes(MAX_CLIP_BYTES)} limit. Lower the quality or shorten it.`
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * A time as a person types it: seconds ("83.5") or minutes and seconds
 * ("1:23.5"), or hours too ("1:02:03"). Null for anything else.
 */
export function parseTime(input: string): number | null {
  const s = input.trim()
  if (s === '') return null
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(s)) return null
  const parts = s.split(':')
  const secs = parseFloat(parts.pop() as string)
  if (parts.length && secs >= 60) return null
  let mins = 0
  if (parts.length) {
    mins = parseInt(parts.pop() as string, 10)
    if (parts.length && mins >= 60) return null
  }
  const hours = parts.length ? parseInt(parts.pop() as string, 10) : 0
  return hours * 3600 + mins * 60 + secs
}
