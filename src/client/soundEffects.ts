import { soundBus } from './notificationChime'
import type { StaticBurst, UnfoldCue } from '../ui/soundCues'

// ---------------------------------------------------------------------------
// The room list's unfold and the user list's pop, as sound (Developer,
// 2026-12-03). Every sound here is synthesized on the spot from oscillators and
// generated noise; there is no recording, of anything, behind any of them.
// They share the chime's context and its autoplay rule (notificationChime.ts):
// a sound wanted before the tab has been clicked is dropped and reported.
// Whether to play at all (sound on, volume above 0) is the caller's to ask.
// ---------------------------------------------------------------------------

export interface SoundHandle {
  stop(): void
}

const SILENT: SoundHandle = { stop() {} }

// Volume 0..100 -> the share of the slider the static plays at, well below
// the chime.
const STATIC_LEVEL = 0.35

// White noise with sparse crackles: a crackle is a spike that dies away over a
// few dozen samples, the sound of a dirty contact. Generated, never loaded.
function noise(c: AudioContext, seconds: number, cracklesPerS: number): AudioBuffer {
  const length = Math.max(1, Math.ceil(c.sampleRate * seconds))
  const buf = c.createBuffer(1, length, c.sampleRate)
  const d = buf.getChannelData(0)
  const p = cracklesPerS / c.sampleRate
  let spike = 0
  for (let i = 0; i < length; i++) {
    if (Math.random() < p) spike = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.4)
    d[i] = (Math.random() * 2 - 1) * 0.35 + spike
    spike *= 0.9
  }
  return buf
}

// The room list's unfold makes NO sound (Developer, 2026-12-05: "Promote
// Technetium with the unfold silent for now."). The servo and the three
// candidates tried on preview builds (Swish, Tick, Felt) are gone; none of
// them was chosen.
//
// The hook stays: NavTree still asks for the unfold's sound at the moment the
// user brings the list back, through the sound gate, with the plan's clock
// (soundCues unfoldCuePlan: when each row arrives, when the last icon lands).
// A sound is dropped in by giving UNFOLD_VOICE a function of that plan and the
// volume, on its own soundBus below the chime's level, whose handle fades the
// bus out on stop() (git show aa844a3 has the last one that did). Sounds are
// ours, never stock and never anyone's recording (memory
// ui-sounds-are-ours-not-stock).
type UnfoldVoice = (plan: UnfoldCue, volume: number) => SoundHandle
const UNFOLD_VOICE = null as UnfoldVoice | null

export function playUnfoldSound(plan: UnfoldCue, volume: number): SoundHandle {
  return UNFOLD_VOICE === null ? SILENT : UNFOLD_VOICE(plan, volume)
}

// Radio static: band-passed noise with crackles, opening and closing quickly.
export function playStaticBurst(plan: StaticBurst, volume: number): void {
  const lengthS = plan.lengthMs / 1000
  void soundBus(volume, (plan.atMs + plan.lengthMs) / 1000 + 0.1, 'user list sound').then((got) => {
    if (!got) return
    const { c, bus } = got
    bus.gain.value *= STATIC_LEVEL
    const at = c.currentTime + plan.atMs / 1000
    const src = c.createBufferSource()
    src.buffer = noise(c, lengthS, 90)
    const bp = c.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 2300
    bp.Q.value = 0.7
    const g = c.createGain()
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(1, at + 0.006)
    g.gain.setValueAtTime(1, at + lengthS * 0.55)
    g.gain.linearRampToValueAtTime(0, at + lengthS)
    src.connect(bp).connect(g).connect(bus)
    src.start(at)
    src.stop(at + lengthS)
    setTimeout(() => bus.disconnect(), (plan.atMs + plan.lengthMs) + 200)
  })
}
