import type { SoundSlot } from './soundSlots'

// The sound each slot ships with: a soundbench patch (format v1, rendered by
// src/vendor/soundbench/engine.js), or null for the slot's own built-in sound.
// The unfold has no built-in sound (Developer, 2026-12-05), so null there is
// silence.
//
// A patch lands here by the sound picker's copy-out (ui/SoundPicker.tsx, dev
// and preview only): it gives a line that replaces the slot's `null` below.
// The picker refuses to copy out a patch that carries audio of any licence
// but own-recording or cc0, and checks/soundPicker.check.ts refuses one here
// the same way. Sounds are ours, never stock (memory
// ui-sounds-are-ours-not-stock). Shipped is the patch and the engine, never an
// audio file.
export const SHIPPED_PATCHES: Readonly<Record<SoundSlot, unknown>> = Object.freeze({
  "unfold": null,
  "chime": null,
  "user-list": null,
})
