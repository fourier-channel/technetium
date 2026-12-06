import { validatePatch } from '../vendor/soundbench/engine.js'
import type { SoundSlot } from './soundSlots'

// Reading a soundbench patch for the sound picker, and the rule for shipping
// one (Developer, 2026-12-05). Validation is the vendored engine's own
// validatePatch, so a patch is refused here exactly as the bench's README
// refuses it: a closed schema, an unknown key at any level is a problem.
//
// Pure: no DOM, no audio. Loaded by checks/soundPicker.check.ts. Imported
// statically ONLY by ui/SoundPicker.tsx, so the engine stays out of the page
// every visitor loads.

export interface PatchSeed { kind: string; source: string; title: string; license: string }
export interface PatchInfo { name: string; method: string | null; seeds: PatchSeed[]; audio: string | null }
export type PatchRead =
  | { ok: true; patch: Record<string, unknown>; info: PatchInfo }
  | { ok: false; errors: string[] }

const str = (v: unknown, dflt: string): string => (typeof v === 'string' ? v : dflt)

export function readPatch(json: unknown): PatchRead {
  const errors = validatePatch(json)
  if (errors.length) return { ok: false, errors }
  const patch = json as Record<string, unknown>
  const pv = (patch.provenance ?? {}) as Record<string, unknown>
  const seeds = (Array.isArray(pv.seeds) ? pv.seeds : []).map((s: Record<string, unknown>) => ({
    kind: str(s.kind, 'none'),
    source: str(s.source, ''),
    title: str(s.title, ''),
    // The bench's default for a seed with no licence.
    license: str(s.license, 'unknown'),
  }))
  return {
    ok: true,
    patch,
    info: { name: str(patch.name, '(unnamed)'), method: typeof pv.method === 'string' ? pv.method : null, seeds, audio: typeof pv.audio === 'string' ? pv.audio : null },
  }
}

// Licences under which a patch may carry audio into the client.
export const AUDIO_LICENSES_SHIPPABLE: readonly string[] = ['own-recording', 'cc0']

// Why a patch may not ship, or null when it may. A patch is a synthesis
// recipe; one whose provenance says it carries audio ships only when that
// audio is our own recording or cc0 (memory ui-sounds-are-ours-not-stock).
export function shipRefusal(r: PatchRead): string | null {
  if (!r.ok) return `the engine refuses it: ${r.errors.slice(0, 3).join('; ')}`
  if (r.info.audio !== null && !AUDIO_LICENSES_SHIPPABLE.includes(r.info.audio)) {
    return `it carries audio licensed "${r.info.audio}"; only own-recording or cc0 may ship`
  }
  return null
}

// The copy-out: one entry for client/shippedSounds.ts, replacing that slot's
// `null`. ASCII only (committed content is): every other character, a video
// title's say, is written as a \u escape, which JSON reads back unchanged.
export function patchAsCode(slot: SoundSlot, r: PatchRead & { ok: true }): string {
  const licences = r.info.seeds.map((s) => s.license).join(', ') || 'no seeds'
  const body = JSON.stringify(r.patch, null, 2)
    .replace(/[^\x20-\x7e\n]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
    .split('\n').join('\n  ')
  return [
    `  // ${JSON.stringify(r.info.name).replace(/[^\x20-\x7e]/g, '?')} (${r.info.method ?? 'no method'}); seed licences: ${licences}.`,
    `  // Paste over the ${JSON.stringify(slot)}: null line in src/client/shippedSounds.ts.`,
    `  ${JSON.stringify(slot)}: ${body},`,
  ].join('\n')
}
