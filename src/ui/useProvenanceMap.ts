import { useEffect, useState } from 'react'
import { HORIZON_POLL_MS, horizonFailureReason } from '../client/horizonFeed'
import { readHorizonStatus } from '../client/horizonStatus'
import { joinProvenance, liveItems, parseBundle, ProvBundleError, type Bundle } from '../client/provenanceBundle'
import { PROV_KEY_FILES } from '../client/provKeyFiles'
import type { ProvSource } from '../client/provenanceMode'
import { reportIgnored } from '../client/report'

// Provenance mode's map, while the mode is on (mounted by ProvenanceActive
// only, so with the mode off nothing is loaded or fetched).
//
// The bundle (src/canon-provenance.json, canon's export) is a lazy chunk: it
// is fetched from Technetium's own origin the first time the mode is on and
// never weighs on a page that does not use it. The words come from horizon's
// status.json, read live and again every HORIZON_POLL_MS. A failed read
// DISCARDS the map and says so: never a stale copy (P4).

let bundleOnce: Promise<Bundle> | null = null
function loadBundle(): Promise<Bundle> {
  bundleOnce ??= import('../canon-provenance.json').then((m) => parseBundle(m.default))
  // A failed load is not cached: the next poll tries again.
  bundleOnce.catch(() => { bundleOnce = null })
  return bundleOnce
}

function reason(err: unknown): string {
  if (err instanceof ProvBundleError) return 'the provenance file bundled with this build is not in the expected shape'
  return `horizon could not be read: ${horizonFailureReason(err)}`
}

export function useProvenanceMap(): ProvSource {
  const [src, setSrc] = useState<ProvSource>({ kind: 'loading' })
  useEffect(() => {
    let alive = true
    const pull = async () => {
      try {
        const [bundle, status] = await Promise.all([loadBundle(), readHorizonStatus()])
        const map = joinProvenance(bundle, liveItems(status), PROV_KEY_FILES)
        if (alive) setSrc({ kind: 'ready', map })
      } catch (err) {
        reportIgnored('provenance: map', err)
        if (alive) setSrc({ kind: 'failed', reason: reason(err) })
      }
    }
    void pull()
    const timer = setInterval(() => { void pull() }, HORIZON_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])
  return src
}
