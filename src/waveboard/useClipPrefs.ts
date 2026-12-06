import { useSyncExternalStore } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { accountDataEcho } from '../client/accountDataEcho'
import { CLIP_PREFS_DEFAULT, CLIP_PREFS_ECHO, type ClipPrefs } from './clipPrefs'

// The Clips tab's remembered kind and quality (clipPrefs.ts), live from
// account data. Signed out there is nothing to remember into: the defaults,
// and a setter that does nothing.

const noSubscribe = () => () => {}
const defaults = () => CLIP_PREFS_DEFAULT
const noop = () => {}

export function useClipPrefs(client: MatrixClient | null): [ClipPrefs, (fn: (p: ClipPrefs) => ClipPrefs) => void] {
  const echo = client ? accountDataEcho(client, CLIP_PREFS_ECHO) : null
  const prefs = useSyncExternalStore(
    echo ? echo.subscribe : noSubscribe,
    echo ? echo.sync.snapshot : defaults,
    echo ? echo.sync.snapshot : defaults,
  )
  return [prefs, echo ? (fn) => echo.sync.update(fn) : noop]
}
