// ---------------------------------------------------------------------------
// When this page may make a sound at all -- the pure half, plus one live copy.
//
// The Developer, 2026-12-03: "The ding seems to play immediately on load, kinda
// scary." Every sound here is about something that just HAPPENED: a message
// arrived, the list was unfolded, somebody joined. While the client is still
// loading, or catching up after the connection dropped, nothing has happened;
// the client is only being told about the past. So no sound plays until the
// sync is live and has stayed live for SOUND_SETTLE_MS, and each sound also
// needs proof that its own event is newer than that:
//
//   the chime     -- its baseline is a counts answer ASKED after the sync went
//                    live this time (chimeStep). An answer asked earlier, or one
//                    arriving while the sync is settling, only moves the
//                    baseline: a load with unread backlog plays nothing, and
//                    neither does what a reconnect catches up on.
//   the unfold    -- only a room list that was MOUNTED while the gate was open,
//                    i.e. one the user brought back. The list a page load
//                    builds is silent however late its rooms arrive.
//   the static    -- only for a newcomer whose join is newer than the moment
//                    the sync went live; a roster arriving is not an arrival.
//
// Each time the sync goes live again is a new epoch; nothing from an earlier
// one is a baseline for it.
//
// Free of VALUE imports so the check suite can load it (O-tp9). The SDK's sync
// states are strings ("PREPARED", "SYNCING", ...); the live copy is handed the
// event name by its caller.
// ---------------------------------------------------------------------------

import type { NotifMap } from './notificationCounts'
import type { ChimeContext, ChimeKind } from './notificationChimeDecision'
import { decideChimes, loudestChime } from './notificationChimeDecision'

export const SOUND_SETTLE_MS = 3_000

// The sync states in which the client is up to date with the server. PREPARED
// is the first complete sync; SYNCING every one after. CATCHUP (classic sync,
// after a reconnect), RECONNECTING, ERROR and STOPPED are not.
const LIVE_STATES: ReadonlySet<string> = new Set(['PREPARED', 'SYNCING'])

export interface Gate {
  // The sync is up to date right now.
  live: boolean
  // When it last became so (ms); null while not live.
  since: number | null
  // Counts the times it has become live. 0 = never.
  epoch: number
}

export const CLOSED: Gate = { live: false, since: null, epoch: 0 }

export function gateStep(g: Gate, syncState: string | null | undefined, now: number): Gate {
  const live = !!syncState && LIVE_STATES.has(syncState)
  if (live) return g.live ? g : { live: true, since: now, epoch: g.epoch + 1 }
  return g.live ? { live: false, since: null, epoch: g.epoch } : g
}

export function gateOpen(g: Gate, now: number): boolean {
  return g.live && g.since !== null && now - g.since >= SOUND_SETTLE_MS
}

// An event at `eventTs` happened while this epoch was live, so a sound for it
// is about something new. A timestamp from the server is the server's clock;
// a few seconds of skew either way only moves where the line falls.
export function happenedWhileLive(g: Gate, eventTs: number | undefined, now: number): boolean {
  return gateOpen(g, now) && eventTs !== undefined && g.since !== null && eventTs >= g.since
}

// ---- the chime -------------------------------------------------------------

export interface ChimeMemory {
  epoch: number
  base: NotifMap | null
}

export const NO_CHIME_MEMORY: ChimeMemory = { epoch: 0, base: null }

// One counts answer arriving. `askedAt` is when it was asked for: an answer
// is true as of then. Answers the caller sends here are COMPLETE answers (the
// poll's own, not a settled copy), and every one is sent, silent or not.
export function chimeStep(
  mem: ChimeMemory,
  answer: NotifMap,
  askedAt: number,
  g: Gate,
  now: number,
  ctx: ChimeContext,
): { mem: ChimeMemory; kind: ChimeKind | null } {
  if (!g.live || g.since === null) return { mem: { epoch: g.epoch, base: null }, kind: null }
  const base = mem.epoch === g.epoch ? mem.base : null
  // Asked before this live period began: true of a past the client was not
  // caught up with. Not a baseline, not a change.
  if (askedAt < g.since) return { mem: { epoch: g.epoch, base }, kind: null }
  const next = { epoch: g.epoch, base: answer }
  if (base === null || !gateOpen(g, now)) return { mem: next, kind: null }
  return { mem: next, kind: loudestChime(decideChimes(base, answer, ctx)) }
}

// ---- the live copy ---------------------------------------------------------

interface SyncSource {
  getSyncState(): string | null
  on(event: never, listener: (state: string) => void): unknown
  off(event: never, listener: (state: string) => void): unknown
}

let current: Gate = CLOSED

export function soundGate(): Gate {
  return current
}

// Follows one client's sync state. A client already live when watching starts
// counts as live from now: what it did before is not known here, so it waits
// the settle like any other start.
export function watchSoundGate(client: SyncSource, syncEvent: string, now: () => number = Date.now): () => void {
  const ev = syncEvent as never
  current = gateStep({ ...CLOSED, epoch: current.epoch }, client.getSyncState(), now())
  const onSync = (state: string) => {
    current = gateStep(current, state, now())
  }
  client.on(ev, onSync)
  return () => {
    client.off(ev, onSync)
    current = { ...CLOSED, epoch: current.epoch }
  }
}
