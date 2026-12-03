import { useSyncExternalStore } from 'react'
import { reportIgnored } from '../client/report'
import { parseUnfoldSound, type UnfoldSound } from './soundCues'

// Which unfold sound THIS BROWSER is auditioning (soundCues UNFOLD_CANDIDATES).
//
// Deliberately not remembered server-side: it is a trial, not a setting. It
// is read only on a trial build (useReleaseState isTrialBuild); production
// ignores it and plays the default, and once the Developer picks one the
// pick becomes the code and this store goes.

const KEY = 'net.41chan.unfold_sound_trial'
const listeners = new Set<() => void>()

function read(): UnfoldSound {
  try {
    return parseUnfoldSound(localStorage.getItem(KEY))
  } catch (err) {
    reportIgnored('unfold sound trial: read', err)
    return parseUnfoldSound(null)
  }
}

let current: UnfoldSound | null = null

function snapshot(): UnfoldSound {
  current ??= read()
  return current
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useUnfoldSoundTrial(): UnfoldSound {
  return useSyncExternalStore(subscribe, snapshot)
}

export function setUnfoldSoundTrial(name: UnfoldSound): void {
  current = name
  try {
    localStorage.setItem(KEY, name)
  } catch (err) {
    reportIgnored('unfold sound trial: save', err)
  }
  for (const fn of listeners) fn()
}
