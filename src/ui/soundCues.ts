// When the room list's unfold and the user list's pop make their sounds
// (Developer, 2026-12-03). Pure: the timing only, in milliseconds from the
// moment the motion starts. The sounds themselves are synthesized in
// client/soundEffects.ts; no recording of anything is played.
//
// The unfold is NavTree's intro: after INTRO_START_MS the rows appear one by
// one, INTRO_STEP_MS apart, and each row's icon is drawn by an epicycle and
// lands ICON_LAND_MS after its row appears (the dust poof's delay in NavTree's
// CSS; checks/soundCues reads both and compares, D-tc01). The plan below is
// the unfold's clock: when each row arrives and when the last icon lands. The
// unfold plays no sound for now (Developer, 2026-12-05); the plan stays so a
// sound dropped into client/soundEffects.ts playUnfoldSound has its times.

export const INTRO_START_MS = 220
export const INTRO_STEP_MS = 130
export const ICON_LAND_MS = 2020

// Clanks follow the rows but never closer than this, and never more than this
// many: a list of sixty rooms is a sequence, not a drum roll.
export const CLANK_MIN_GAP_MS = 260
export const MAX_CLANKS = 12
// How long the lock-in hit rings after it lands.
export const LOCK_TAIL_MS = 900

export interface UnfoldCue {
  clanksMs: number[]
  lockMs: number
  endMs: number
}

// `rows`: how many rows the intro reveals. Null when it reveals none.
export function unfoldCuePlan(rows: number): UnfoldCue | null {
  if (!Number.isFinite(rows) || rows < 1) return null
  const n = Math.floor(rows)
  const clanksMs: number[] = []
  let last = -Infinity
  for (let i = 0; i < n && clanksMs.length < MAX_CLANKS; i++) {
    const at = INTRO_START_MS + i * INTRO_STEP_MS
    if (at - last < CLANK_MIN_GAP_MS) continue
    clanksMs.push(at)
    last = at
  }
  const lockMs = INTRO_START_MS + (n - 1) * INTRO_STEP_MS + ICON_LAND_MS
  return { clanksMs, lockMs, endMs: lockMs + LOCK_TAIL_MS }
}

// The user list's pop: newcomers pop `leadMs` after they arrive, staggered
// over `spanMs`. The static starts with the first pop and lasts through the
// last one. A burst of arrivals inside STATIC_MIN_GAP_MS of the last static is
// silent: switching rooms can pop a whole list, more than once.
export const STATIC_MIN_GAP_MS = 1500
export const STATIC_TAIL_MS = 160
export const STATIC_MAX_MS = 420

export interface StaticBurst {
  atMs: number
  lengthMs: number
}

export function staticBurstPlan(leadMs: number, spanMs: number, sinceLastMs: number): StaticBurst | null {
  if (!(sinceLastMs >= STATIC_MIN_GAP_MS)) return null
  const span = Math.max(0, Number.isFinite(spanMs) ? spanMs : 0)
  return { atMs: Math.max(0, leadMs), lengthMs: Math.min(STATIC_MAX_MS, span + STATIC_TAIL_MS) }
}
