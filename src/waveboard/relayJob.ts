// The client page's half of one clip job (protocol: fourier-soundbench
// docs/RELAY.md v1; design section 9). The page opens the relay socket and
// sends `start`; every `req` and `pot` the engine sends is handed to the
// extension, which alone talks to YouTube; the `plan` that ends the socket
// names byte ranges the extension then fetches; the page posts those bytes to
// the cut with its Bearer and gets the clip back.
//
// Pure apart from what is injected (the socket, the extension, fetch for the
// cut), so checks/waveboardRelayJob.check.ts runs a whole job against a fake
// engine, and a node probe can run one against the real engine.

export interface ReqFrame { t: 'req', id: number, method: string, url: string, headers: Record<string, string>, body: string | null }
export interface PotFrame { t: 'pot', id: number, context: string, video_id: string, visitor_data: string | null }
export interface PlanStream { role: 'audio' | 'video', itag: number, mime: string, url: string, ranges: [number, number][] }
export interface PlanFrame { t: 'plan', job: string, begin: number, end: number, streams: PlanStream[] }
export type ClipKind = 'audio' | 'video'

/** What the page needs from the extension (src/waveboard/extensionBridge.ts). */
export interface Relay {
  req(frame: ReqFrame): Promise<Record<string, unknown>>
  pot(frame: PotFrame): Promise<Record<string, unknown>>
  range(url: string, start: number, end: number): Promise<Uint8Array>
}

/** The parts of a WebSocket the job uses. */
export interface SocketLike {
  send(data: string): void
  close(): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code?: number, reason?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type JobProgress =
  | { stage: 'connecting' }
  | { stage: 'planning', requests: number }
  | { stage: 'fetching', done: number, total: number }
  | { stage: 'cutting' }

/** RELAY.md: a slice is at most 60 s. */
export const MAX_SLICE_S = 60

const ID = /^[A-Za-z0-9_-]{11}$/

/**
 * The video id from what a person pastes: a watch, share, shorts, embed or
 * live link, or a bare id. Never a URL to the engine (G-b3fc83): the page
 * sends the id alone. Anything else is null.
 */
export function parseYouTubeId(input: string): string | null {
  const s = input.trim()
  if (ID.test(s)) return s
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '')
  let id: string | null = null
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v')
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)
      id = m ? m[1] : null
    }
  }
  return id && ID.test(id) ? id : null
}

/** Why a slice cannot be asked for, in words, or null when it can. */
export function sliceRefusal(begin: number, end: number): string | null {
  if (!Number.isFinite(begin) || !Number.isFinite(end)) return 'Give the start and end as times.'
  if (begin < 0) return 'The start cannot be before the beginning of the video.'
  if (end <= begin) return 'The end has to come after the start.'
  if (end - begin > MAX_SLICE_S) return `A clip is at most ${MAX_SLICE_S} seconds.`
  return null
}

export class JobError extends Error {}

/**
 * Plan one slice over the relay socket. Resolves with the engine's plan, or
 * rejects with a JobError carrying the engine's or the socket's reason.
 */
export function planSlice(
  open: () => SocketLike,
  start: { video: string, begin: number, end: number, kind: ClipKind },
  relay: Relay,
  onProgress: (p: JobProgress) => void = () => {},
): Promise<PlanFrame> {
  return new Promise((resolve, reject) => {
    let settled = false
    let requests = 0
    const finish = (err: Error | null, plan?: PlanFrame) => {
      if (settled) return
      settled = true
      try { ws.close() } catch { /* already closed */ }
      if (err) reject(err)
      else resolve(plan as PlanFrame)
    }
    onProgress({ stage: 'connecting' })
    const ws = open()
    const answer = (frame: Record<string, unknown>) => {
      if (!settled) ws.send(JSON.stringify(frame))
    }
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'start', v: 1, video: start.video, begin: start.begin, end: start.end, kind: start.kind, cookies: false }))
      onProgress({ stage: 'planning', requests })
    }
    ws.onmessage = (ev) => {
      let f: Record<string, unknown>
      try { f = JSON.parse(String(ev.data)) } catch { finish(new JobError('The clip engine sent something unreadable.')); return }
      if (f.t === 'req') {
        requests++
        onProgress({ stage: 'planning', requests })
        relay.req(f as unknown as ReqFrame).then(answer, (e) => answer({ t: 'error', id: f.id, reason: String(e?.message ?? e).slice(0, 160) }))
      } else if (f.t === 'pot') {
        relay.pot(f as unknown as PotFrame).then(answer, (e) => answer({ t: 'refused', id: f.id, reason: String(e?.message ?? e).slice(0, 160) }))
      } else if (f.t === 'plan') {
        finish(null, f as unknown as PlanFrame)
      } else if (f.t === 'fail') {
        finish(new JobError(String(f.reason ?? 'The clip engine could not plan this clip.')))
      }
    }
    ws.onerror = () => finish(new JobError('Could not reach the clip engine.'))
    ws.onclose = (ev) => finish(new JobError(`The clip engine closed the connection${ev?.reason ? ': ' + ev.reason : ''}.`))
  })
}

/** Fetch every planned range through the extension, one stream per file. */
export async function fetchPlanned(
  plan: PlanFrame,
  relay: Relay,
  onProgress: (p: JobProgress) => void = () => {},
): Promise<Map<PlanStream['role'], Blob>> {
  const total = plan.streams.reduce((n, s) => n + s.ranges.length, 0)
  let done = 0
  const out = new Map<PlanStream['role'], Blob>()
  for (const s of plan.streams) {
    const parts: Uint8Array[] = []
    for (const [a, b] of s.ranges) {
      parts.push(await relay.range(s.url, a, b))
      done++
      onProgress({ stage: 'fetching', done, total })
    }
    out.set(s.role, new Blob(parts as BlobPart[], { type: s.mime }))
  }
  return out
}

/** The cut's multipart body (RELAY.md "The cut"). */
export function cutForm(
  plan: PlanFrame,
  streams: Map<PlanStream['role'], Blob>,
  kind: ClipKind,
  quality?: { audio_kbps: number, video_kbps: number, height: number },
): FormData {
  const f = new FormData()
  f.set('job', plan.job)
  for (const [role, blob] of streams) f.set(role, blob, role)
  f.set('begin', String(plan.begin))
  f.set('end', String(plan.end))
  f.set('kind', kind)
  if (quality) f.set('quality', JSON.stringify(quality))
  return f
}
