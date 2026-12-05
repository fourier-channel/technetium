import { HORIZON_STATUS_URL } from './horizonFeed'

// The one read of horizon's status.json (the ticker, tc.155; provenance mode,
// tc.154). Nothing is sent but the request: no cookie (credentials omitted),
// no identity, and the file is public. Never cached by the browser, so a
// failure is a failure now, not an old copy. A non-2xx answer throws with its
// status, which horizonFailureReason turns into plain words.
export async function readHorizonStatus(): Promise<unknown> {
  const res = await fetch(HORIZON_STATUS_URL, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!res.ok) throw Object.assign(new Error(`horizon status.json answered ${res.status}`), { status: res.status })
  return res.json()
}
