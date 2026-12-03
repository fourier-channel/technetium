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

// Volume 0..100 -> the share of the slider each effect plays at. The cue is a
// long sequence under the room list, so it sits below the chime.
const CUE_LEVEL = 0.5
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

function stopper(c: AudioContext, bus: GainNode): SoundHandle {
  let done = false
  return {
    stop() {
      if (done) return
      done = true
      const now = c.currentTime
      bus.gain.cancelScheduledValues(now)
      bus.gain.setValueAtTime(bus.gain.value, now)
      bus.gain.linearRampToValueAtTime(0, now + 0.06)
      setTimeout(() => bus.disconnect(), 120)
    },
  }
}

// A struck metal plate: three partials at inharmonic ratios ringing briefly,
// over a click of noise.
function clank(c: AudioContext, out: AudioNode, at: number, hz: number): void {
  for (const [ratio, gain, decay] of [
    [1, 0.18, 0.14],
    [2.76, 0.1, 0.09],
    [5.4, 0.06, 0.05],
  ] as const) {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = 'triangle'
    o.frequency.value = hz * ratio
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(gain, at + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay)
    o.connect(g).connect(out)
    o.start(at)
    o.stop(at + decay + 0.01)
  }
  const n = c.createBufferSource()
  n.buffer = noise(c, 0.03, 0)
  const hp = c.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 2200
  const g = c.createGain()
  g.gain.setValueAtTime(0.25, at)
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.025)
  n.connect(hp).connect(g).connect(out)
  n.start(at)
}

// The servo whine, the clanks, and the lock-in hit, on the plan's clock.
export function playUnfoldCue(plan: UnfoldCue, volume: number): SoundHandle {
  let handle: SoundHandle = SILENT
  let stopped = false
  void soundBus(volume, plan.endMs / 1000 + 0.2, 'room list sound').then((got) => {
    if (!got || stopped) {
      got?.bus.disconnect()
      return
    }
    const { c, bus } = got
    bus.gain.value *= CUE_LEVEL
    handle = stopper(c, bus)
    const t0 = c.currentTime + 0.02
    const lock = t0 + plan.lockMs / 1000

    // Servo whine: two detuned saws through a resonant low-pass, rising in
    // pitch and brightness until the lock, with a motor's wobble.
    const whine = c.createGain()
    whine.gain.setValueAtTime(0, t0)
    whine.gain.linearRampToValueAtTime(0.07, t0 + 0.25)
    whine.gain.setValueAtTime(0.07, Math.max(t0 + 0.25, lock - 0.12))
    whine.gain.linearRampToValueAtTime(0, lock + 0.03)
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 7
    lp.frequency.setValueAtTime(700, t0)
    lp.frequency.exponentialRampToValueAtTime(2600, lock)
    lp.connect(whine).connect(bus)
    const wobble = c.createOscillator()
    const depth = c.createGain()
    wobble.frequency.value = 9
    depth.gain.value = 5
    wobble.connect(depth)
    for (const detune of [-7, 7]) {
      const o = c.createOscillator()
      o.type = 'sawtooth'
      o.detune.value = detune
      o.frequency.setValueAtTime(110, t0)
      o.frequency.exponentialRampToValueAtTime(380, lock)
      depth.connect(o.frequency)
      o.connect(lp)
      o.start(t0)
      o.stop(lock + 0.05)
    }
    wobble.start(t0)
    wobble.stop(lock + 0.05)

    // A clank as rows arrive, each a little higher than the last.
    plan.clanksMs.forEach((ms, i) => clank(c, bus, t0 + ms / 1000, 480 * (1 + i * 0.04) * (0.94 + Math.random() * 0.12)))

    // Lock-in: a low thump falling in pitch, a slam of noise, and a bright
    // ringing chord over them.
    const thump = c.createOscillator()
    const tg = c.createGain()
    thump.frequency.setValueAtTime(150, lock)
    thump.frequency.exponentialRampToValueAtTime(42, lock + 0.22)
    tg.gain.setValueAtTime(0, lock)
    tg.gain.linearRampToValueAtTime(0.9, lock + 0.004)
    tg.gain.exponentialRampToValueAtTime(0.0001, lock + 0.35)
    thump.connect(tg).connect(bus)
    thump.start(lock)
    thump.stop(lock + 0.36)
    const slam = c.createBufferSource()
    slam.buffer = noise(c, 0.16, 0)
    const sl = c.createBiquadFilter()
    sl.type = 'lowpass'
    sl.frequency.value = 3000
    const sg = c.createGain()
    sg.gain.setValueAtTime(0.5, lock)
    sg.gain.exponentialRampToValueAtTime(0.0001, lock + 0.14)
    slam.connect(sl).connect(sg).connect(bus)
    slam.start(lock)
    const ringS = plan.endMs / 1000 - plan.lockMs / 1000
    for (const hz of [392, 587.3, 784]) {
      const o = c.createOscillator()
      const g = c.createGain()
      o.type = 'triangle'
      o.frequency.value = hz
      g.gain.setValueAtTime(0, lock)
      g.gain.linearRampToValueAtTime(0.12, lock + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, lock + ringS)
      o.connect(g).connect(bus)
      o.start(lock)
      o.stop(lock + ringS + 0.01)
    }
    setTimeout(() => bus.disconnect(), plan.endMs + 300)
  })
  return {
    stop() {
      stopped = true
      handle.stop()
    },
  }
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
