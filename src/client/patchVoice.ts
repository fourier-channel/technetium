import { soundBus } from './notificationChime'
import { reportIgnored } from './report'
import type { SoundHandle } from './soundEffects'

// Playing a soundbench patch (client/soundSlots.ts) through the page's one
// audio context: the engine computes the whole sound as samples at the
// context's own rate (no resampling), which play as one buffer on a bus at
// the slider's volume. Nothing is fetched but the engine itself, and only the
// first time a patch plays: a page with no patch chosen and none shipped never
// loads it.

type Engine = typeof import('../vendor/soundbench/engine.js')
let engine: Promise<Engine> | null = null

function loadEngine(): Promise<Engine> {
  if (!engine) {
    const p = import('../vendor/soundbench/engine.js')
    engine = p
    p.catch(() => {
      if (engine === p) engine = null
    })
  }
  return engine
}

// Rendered once per patch object and rate: a slot plays often.
const rendered = new WeakMap<object, Map<number, Float32Array<ArrayBuffer>>>()

function render(eng: Engine, patch: object, rate: number): Float32Array<ArrayBuffer> {
  let byRate = rendered.get(patch)
  if (!byRate) rendered.set(patch, (byRate = new Map()))
  let s = byRate.get(rate)
  if (!s) byRate.set(rate, (s = eng.renderPatch(patch, rate)))
  return s
}

// How long a patch sounds, seconds: the engine's own length rule (duration
// times master.stretch). Only sizes how long the context stays awake.
function lengthS(patch: object): number {
  const e = (patch as { engine?: { duration?: unknown; master?: { stretch?: unknown } } }).engine
  const d = typeof e?.duration === 'number' ? e.duration : 0
  const k = typeof e?.master?.stretch === 'number' ? e.master.stretch : 1
  return Math.max(0, d * k)
}

// Play `patch` `atMs` from now. Errors (an invalid patch, the engine failing
// to load, no sound allowed yet) are reported under `scope` and play nothing.
export function playPatch(patch: unknown, volume: number, atMs: number, scope: string): SoundHandle {
  let stopped = false
  let fade: (() => void) | null = null
  if (typeof patch !== 'object' || patch === null) {
    reportIgnored(scope, new Error('a sound slot holds something that is not a patch'))
    return { stop() {} }
  }
  const len = lengthS(patch)
  void (async () => {
    try {
      const eng = await loadEngine()
      const got = await soundBus(volume, atMs / 1000 + len + 0.2, scope)
      if (!got || stopped) {
        got?.bus.disconnect()
        return
      }
      const { c, bus } = got
      const samples = render(eng, patch, c.sampleRate)
      const buf = c.createBuffer(1, Math.max(1, samples.length), c.sampleRate)
      buf.copyToChannel(samples, 0)
      const src = c.createBufferSource()
      src.buffer = buf
      src.connect(bus)
      src.start(c.currentTime + 0.02 + atMs / 1000)
      fade = () => {
        const now = c.currentTime
        bus.gain.cancelScheduledValues(now)
        bus.gain.setValueAtTime(bus.gain.value, now)
        bus.gain.linearRampToValueAtTime(0, now + 0.06)
        setTimeout(() => bus.disconnect(), 120)
      }
      setTimeout(() => bus.disconnect(), atMs + len * 1000 + 300)
    } catch (err) {
      reportIgnored(scope, err)
    }
  })()
  return {
    stop() {
      if (stopped) return
      stopped = true
      fade?.()
    },
  }
}
