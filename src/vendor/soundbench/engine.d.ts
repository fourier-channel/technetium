// Types for the vendored soundbench engine (engine.js beside this file).
//
// engine.js is fourier-channel/fourier-soundbench static/sb/engine.js at
// commit cefd97d1c17da4342e62d815c6b8bd6a318b2d12, byte for byte: git blob
// fb389534b7079dbcc1df5e9f6cb4a084e9a2f0fc, held there by
// checks/soundPicker.check.ts. It is never edited here; a new engine is a new
// pin, copied whole, with the patch format's version read first (a render
// change bumps it). Only what Technetium calls is declared.

export const PATCH_FORMAT: string
export const PATCH_VERSION: number
export const LICENSES: readonly string[]

// A list of problems; empty means the patch is valid. Closed schema: an
// unknown key at any level is a problem.
export function validatePatch(patch: unknown): string[]

// The whole sound, mono, at `sampleRate`. Throws on an invalid patch.
export function renderPatch(patch: unknown, sampleRate: number): Float32Array<ArrayBuffer>
