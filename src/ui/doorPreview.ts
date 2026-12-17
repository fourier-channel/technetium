import { useSyncExternalStore } from 'react'

// ---------------------------------------------------------------------------
// "Show me the door": the closed door shown over the signed-in app, so the
// Unfinished-features switch can be seen to do something without signing out
// (Developer, 2026-12-17: he turned it on and saw nothing -- a switch that
// appears to do nothing is the bug, memory errors-must-carry-their-own-remedy).
//
// Deliberately not remembered: a preview lasts until it is opened, and a
// reload ends it. One flag, one store, read with useSyncExternalStore.
// ---------------------------------------------------------------------------

let shown = false
const listeners = new Set<() => void>()
const emit = () => { for (const l of listeners) l() }

export function showDoorPreview(): void {
  if (shown) return
  shown = true
  emit()
}

export function endDoorPreview(): void {
  if (!shown) return
  shown = false
  emit()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useDoorPreview(): boolean {
  return useSyncExternalStore(subscribe, () => shown, () => false)
}
