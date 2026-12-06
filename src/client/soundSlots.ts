// The places in the interface that make a sound, and the formant sound
// actions each plays (Developer, 2026-12-05: sound assignments live in
// fourier-formant sounds.json like tokens; src/formant-sounds.json is the
// delivered copy). Each place is marked in the tree by data-sound-slot="<slot>"
// on the element whose interaction plays it; the dev sound picker opens on an
// alt-click there (ui/SoundPickerHost.tsx). checks/soundPicker.check.ts holds
// this list, the marks in src/ and the manifest's actions to each other.
//
// Every action still plays only through its own path and gate: sound on,
// volume above 0, the sound gate open (client/soundGate.ts). An assignment
// changes WHAT plays, never whether.
export type SoundSlot = 'unfold' | 'chime' | 'user-list'

export const SOUND_SLOTS: Readonly<Record<SoundSlot, { label: string; plays: string; actions: readonly string[] }>> = Object.freeze({
  unfold: { label: 'Room list unfold', plays: 'when you bring the room list back, as the first row arrives', actions: ['list.unfold'] },
  chime: { label: 'Notification chime', plays: 'for a new message, or a mention, in a room you are not looking at', actions: ['message.arrive', 'mention.arrive'] },
  'user-list': { label: 'User list arrival', plays: 'when someone joins the room you are looking at', actions: ['member.arrive'] },
})

export function isSoundSlot(x: unknown): x is SoundSlot {
  return typeof x === 'string' && Object.hasOwn(SOUND_SLOTS, x)
}
