// ---------------------------------------------------------------------------
// TEMPORARY REVIEW AID (board #1367 item 7). The Developer has not decided
// between all-caps and all-lowercase UI text and asked to choose by looking.
// Open any page with ?case=upper or ?case=lower (?case=off to stop): the
// choice is kept for this tab only (sessionStorage) and stamps
// data-tc-case on <html>; index.css draws the chrome that way. Without the
// parameter nothing changes for anyone. DELETE this file, its import in
// main.tsx and the [data-tc-case] block in index.css once he picks; the pick
// is then built for real.
// ---------------------------------------------------------------------------
const KEY = 'net.41chan.case_compare'

/** The case asked for: from the URL, else this tab's last ask, else none. */
export function caseCompare(search: string, kept: string | null): 'upper' | 'lower' | null {
  const asked = new URLSearchParams(search).get('case')
  const v = asked ?? kept
  return v === 'upper' || v === 'lower' ? v : null
}

export function applyCaseCompare(): void {
  try {
    const asked = new URLSearchParams(location.search).get('case')
    if (asked === 'off') sessionStorage.removeItem(KEY)
    const v = caseCompare(asked === 'off' ? '' : location.search, asked === 'off' ? null : sessionStorage.getItem(KEY))
    if (v) {
      sessionStorage.setItem(KEY, v)
      document.documentElement.dataset.tcCase = v
    }
  } catch {
    // No storage: the URL parameter alone still applies on this load.
  }
}
