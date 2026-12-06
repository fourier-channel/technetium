// Types for formant's sounds module (formant-sounds.js beside this file,
// hydrated from fourier-formant sounds.js; never edited here). Only what
// Technetium calls is declared. The module is plain ES with no JSDoc, so it
// is excluded from checkJs (tsconfig.app.json); formant's own tests check it.

export interface SoundsManifest {
  format: string
  version: number
  actions: Record<string, string | null>
  sounds: Record<string, unknown>
}
export interface SoundsEngine {
  validatePatch(patch: unknown): string[]
  renderPatch(patch: unknown, sampleRate: number): Float32Array
}
export type ActionReason = 'sound' | 'silent' | 'builtin' | 'unassigned'
export interface Resolved { action: string; sound: string | null; reason: ActionReason }
export interface Played extends Omit<Resolved, 'reason'> {
  reason: ActionReason | 'off'
  done: Promise<boolean>
  stop(): void
}
export interface Sounds {
  play(action: string, opts?: { delayMs?: number }): Played
  prime(): Promise<boolean>
  resolve(action: string): Resolved
  settings(): { enabled: boolean; volume: number }
  set(s: { enabled?: boolean; volume?: number }): void
  setManifest(m: unknown): void
  manifest(): SoundsManifest
}

export const MANIFEST_FORMAT: string
export const MANIFEST_VERSION: number
export const BUILTIN: 'builtin'
export const ACTION_RE: RegExp
export const SOUND_RE: RegExp
export const ENGINE_PIN: Readonly<{ repo: string; commit: string; path: string; blob: string }>
export const SHIPPABLE_AUDIO_LICENSES: readonly string[]

export function licenceRefusal(patch: unknown): string | null
export function provenanceRefusal(patch: unknown): string | null
export function validateManifest(m: unknown, engine: SoundsEngine): string[]
export function resolveAction(m: unknown, action: string): Resolved
export function soundLength(patch: unknown): number
export function withSound(m: unknown, name: string, patch: unknown, engine: SoundsEngine): SoundsManifest
export function withAssignment(m: unknown, action: string, value: string | null, engine: SoundsEngine): SoundsManifest
export function manifestText(m: unknown): string
export function createSounds(opts: {
  manifest: unknown
  engine: SoundsEngine
  enabled?: boolean
  volume?: number
  output?: (lengthS: number) => Promise<{ context: AudioContext; destination: AudioNode } | null>
  onProblem?: (scope: string, err: unknown) => void
}): Sounds
