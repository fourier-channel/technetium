import { lazy, Suspense, useEffect, useState } from 'react'
import { useProvenance } from './provenancePref'
import { isSoundSlot, type SoundSlot } from '../client/soundSlots'

// The sound picker's door (Developer, 2026-12-05). Alt-click an element marked
// data-sound-slot and a panel opens for that slot (ui/SoundPicker.tsx).
//
// DEV AND PREVIEW ONLY, by the host, like provenance mode itself
// (client/provenanceMode.ts provenanceAvailable): production's host never
// offers it, and a promote ships the preview's exact bytes, so a build flag
// could not tell the two apart. On top of the host, provenance mode must be
// switched on. Until both hold, this renders nothing, listens to nothing, and
// the picker's chunk -- and the soundbench engine with it -- is never loaded.
const SoundPicker = lazy(() => import('./SoundPicker'))

export function SoundPickerHost() {
  const prov = useProvenance()
  const live = prov.available && prov.on
  const [slot, setSlot] = useState<SoundSlot | null>(null)
  useEffect(() => {
    if (!live) return
    const onClick = (e: MouseEvent) => {
      if (!e.altKey) return
      const t = e.target
      // The chime's control is the dock's sound button (board #1647), inside
      // the dock's shadow root, so it is found on the event's path.
      const inDock = e.composedPath().some((n) => n instanceof Element && n.getAttribute('data-button') === 'sound' && (n.getRootNode() as ShadowRoot).host?.localName === 'fourier-dock')
      const s = inDock ? 'chime' : t instanceof Element ? t.closest('[data-sound-slot]')?.getAttribute('data-sound-slot') : null
      if (!isSoundSlot(s)) return
      // The alt-click is the picker's, not the element's.
      e.preventDefault()
      e.stopPropagation()
      setSlot(s)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [live])
  if (!live || slot === null) return null
  return (
    <Suspense fallback={null}>
      <SoundPicker key={slot} slot={slot} onClose={() => setSlot(null)} />
    </Suspense>
  )
}
