import { soundBus } from './notificationChime'
import { reportIgnored } from './report'
import type { Sounds } from '../formant-sounds.js'

// Technetium's one sound player: formant's (src/formant-sounds.js, played
// against the manifest src/formant-sounds.json, both delivered from
// fourier-formant). An action resolves to a named sound, to silence, or to
// "builtin" -- the surface's own sound, which the CALLER plays (the chime's
// notes, the user list's static) until formant assigns a patch.
//
// Loaded on first use, never at page load: formant's module and manifest on
// the first action played, the soundbench engine only when an action
// resolves to a sound. Sounds play on the page's one audio context
// (notificationChime soundBus), so the autoplay rule and the context's rest
// are the chime's.

type Formant = typeof import('../formant-sounds.js')
export type PlayReason = 'sound' | 'silent' | 'builtin' | 'unassigned' | 'off' | 'failed'

let formant: Promise<{ mod: Formant; shipped: unknown }> | null = null
function loadFormant() {
  if (!formant) {
    const p = Promise.all([import('../formant-sounds.js'), import('../formant-sounds.json')]).then(([mod, json]) => ({ mod, shipped: json.default as unknown }))
    formant = p
    p.catch(() => {
      if (formant === p) formant = null
    })
  }
  return formant
}

// The sound picker's manifest while its panel is open (ui/SoundPicker.tsx, a
// chunk only dev and preview hosts load), else null: the delivered one.
let preview: unknown = null
export function setPreviewManifest(m: unknown): void {
  preview = m
}

let player: Promise<Sounds> | null = null
let playerManifest: unknown = null

function playerFor(mod: Formant, m: unknown): Promise<Sounds> {
  if (!player) {
    const p = import('../vendor/soundbench/engine.js').then((engine) => {
      playerManifest = m
      return mod.createSounds({
        manifest: m,
        engine,
        onProblem: reportIgnored,
        output: async (lengthS) => {
          const got = await soundBus(100, lengthS, 'sounds')
          if (!got) return null
          setTimeout(() => got.bus.disconnect(), lengthS * 1000 + 300)
          return { context: got.c, destination: got.bus }
        },
      })
    })
    player = p
    p.catch(() => {
      if (player === p) player = null
    })
  }
  return player.then((pl) => {
    if (playerManifest !== m) {
      pl.setManifest(m)
      playerManifest = m
    }
    return pl
  })
}

// Play `action` `delayMs` from now at the slider's `volume` (0..100). The
// answer comes at once; `reason` settles with what happened, so a caller can
// play its own sound for "builtin". Never throws; a problem is reported.
export function playAction(action: string, volume: number, delayMs: number): { reason: Promise<PlayReason>; stop(): void } {
  let stopped = false
  let inner: { stop(): void } | null = null
  const reason = (async (): Promise<PlayReason> => {
    try {
      const { mod, shipped } = await loadFormant()
      const m = preview ?? shipped
      const r = mod.resolveAction(m, action)
      if (r.reason === 'unassigned') {
        reportIgnored(`sounds: ${action}`, new Error(`no action "${action}" in src/formant-sounds.json, so it plays silence; assign it in fourier-formant sounds.json and hydrate`))
        return 'unassigned'
      }
      if (r.reason !== 'sound') return r.reason
      if (!(volume > 0) || stopped) return 'off'
      const pl = await playerFor(mod, m)
      if (stopped) return 'off'
      pl.set({ enabled: true, volume: Math.min(100, volume) / 100 })
      const h = pl.play(action, { delayMs })
      inner = h
      return (await h.done) ? 'sound' : 'failed'
    } catch (err) {
      reportIgnored(`sounds: ${action}`, err)
      return 'failed'
    }
  })()
  return {
    reason,
    stop() {
      stopped = true
      inner?.stop()
    },
  }
}
