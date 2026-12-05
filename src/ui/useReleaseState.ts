import { useEffect, useState } from 'react'
import { parseReleaseInfo, type ReleaseState } from '../client/releaseInfo'

// Which release this page was served from (client/releaseInfo.ts), read ONCE
// per page and shared: the beta notice shows it. A preview and production
// serve the same bytes, so this is the only way a build can tell which it is.

let pending: Promise<ReleaseState> | null = null

function load(): Promise<ReleaseState> {
  pending ??= fetch('/release.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((j: unknown): ReleaseState => {
      const info = parseReleaseInfo(j)
      if (!info) console.warn('release.json is not a release record:', j)
      return info ?? 'unreadable'
    })
    .catch((err: unknown): ReleaseState => {
      // A missing file falls back to index.html, which is not JSON.
      console.warn('release.json unreadable:', err)
      return 'unreadable'
    })
  return pending
}

export function useReleaseState(): ReleaseState {
  const [state, setState] = useState<ReleaseState>(import.meta.env.DEV ? 'dev' : 'checking')
  useEffect(() => {
    if (import.meta.env.DEV) return
    let live = true
    void load().then((s) => {
      if (live) setState(s)
    })
    return () => {
      live = false
    }
  }, [])
  return state
}

