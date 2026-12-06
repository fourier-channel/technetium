import { SHIPPED_PATCHES } from './shippedSounds'

// The places in the interface that make a sound (Developer, 2026-12-05: the
// sound workbench). Each is marked in the tree by data-sound-slot="<slot>" on
// the element whose interaction plays it; the sound picker opens on an
// alt-click there (ui/SoundPickerHost.tsx). checks/soundPicker.check.ts holds
// this list and the marks in src/ to each other.
//
// Every slot still plays only through its own path and gate: sound on, volume
// above 0, the sound gate open (client/soundGate.ts). A slot changes WHAT
// plays, never whether.
export type SoundSlot = 'unfold' | 'chime' | 'user-list'

export const SOUND_SLOTS: Readonly<Record<SoundSlot, { label: string; plays: string }>> = Object.freeze({
  unfold: { label: 'Room list unfold', plays: 'when you bring the room list back, as the first row arrives' },
  chime: { label: 'Notification chime', plays: 'for a new message or mention in a room you are not looking at' },
  'user-list': { label: 'User list arrival', plays: 'when someone joins the room you are looking at' },
})

export function isSoundSlot(x: unknown): x is SoundSlot {
  return typeof x === 'string' && Object.hasOwn(SOUND_SLOTS, x)
}

// The picker's choice, while its panel is open. Set ONLY by ui/SoundPicker.tsx,
// a chunk loaded only where provenance mode exists (never on production's
// host), and cleared when the panel closes; so in production this is always
// null and every slot plays what ships.
type Override = (slot: SoundSlot) => unknown
let override: Override | null = null

export function setSlotOverride(fn: Override | null): void {
  override = fn
}

// The patch a slot plays now, or null for its built-in sound.
export function slotPatch(slot: SoundSlot): unknown {
  const chosen = override?.(slot) ?? null
  return chosen ?? SHIPPED_PATCHES[slot] ?? null
}
