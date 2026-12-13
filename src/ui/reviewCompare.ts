// ---------------------------------------------------------------------------
// TEMPORARY REVIEW AID (board #1367 items 6 and 7). The Developer chooses by
// looking: open any page with
//   ?case=upper | lower | off    the chrome in all caps / all lowercase
//   ?font=plex | grotesk | off   the chrome in IBM Plex / Space Grotesk
// Each choice is kept for this tab only (sessionStorage) and stamps a
// data-tc-* attribute on <html>; the [data-tc-case] and [data-tc-font]
// blocks at the end of index.css draw it. Without a parameter nothing changes
// for anyone. DELETE this file, its import in main.tsx, those two CSS blocks
// and checks/reviewCompare.check.ts once he picks; the pick is then built for
// real.
// ---------------------------------------------------------------------------

/** One comparison: its URL parameter, its values, where the tab keeps it. */
export interface Compare<V extends string> {
  param: string
  values: readonly V[]
  key: string
  /** The <html> dataset property it stamps. */
  attr: string
}

export const CASE: Compare<'upper' | 'lower'> = {
  param: 'case', values: ['upper', 'lower'], key: 'net.41chan.case_compare', attr: 'tcCase',
}
export const FONT: Compare<'plex' | 'grotesk'> = {
  param: 'font', values: ['plex', 'grotesk'], key: 'net.41chan.font_compare', attr: 'tcFont',
}

/** The value asked for: from the URL, else this tab's last ask, else none. */
export function pickCompare<V extends string>(c: Compare<V>, search: string, kept: string | null): V | null {
  const asked = new URLSearchParams(search).get(c.param)
  const v = asked ?? kept
  return (c.values as readonly string[]).includes(v ?? '') ? (v as V) : null
}

function apply<V extends string>(c: Compare<V>): void {
  try {
    const asked = new URLSearchParams(location.search).get(c.param)
    if (asked === 'off') sessionStorage.removeItem(c.key)
    const v = pickCompare(c, asked === 'off' ? '' : location.search, asked === 'off' ? null : sessionStorage.getItem(c.key))
    if (v) {
      sessionStorage.setItem(c.key, v)
      document.documentElement.dataset[c.attr] = v
    }
  } catch {
    // No storage: the URL parameter alone still applies on this load.
  }
}

export function applyReviewCompares(): void {
  apply(CASE)
  apply(FONT)
}
