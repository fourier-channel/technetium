// Which Technetium file declares each data-prov key (tc.154, spec sec 4's
// inference from Codebase lines): canon's bundle lists, per file, the rows
// whose Codebase line names it; this says which file a key lives in, so a key
// no UI keys line names can still show those rows, marked inferred.
//
// DERIVED, NOT KEPT BY HAND: checks/provenanceBundle.check.ts scans src/ for
// every data-prov="..." with declaredProvKeys below and fails, printing the
// table it expects, whenever this differs from the tree. A data-prov whose
// value is not a literal string cannot be scanned and is refused there too.
//
// Pure. Loaded by checks/provenanceBundle.check.ts.

export const PROV_KEY_FILES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  composer: ['src/ui/Composer.tsx'],
  'dm-strip': ['src/ui/DmList.tsx'],
  'room-list': ['src/ui/NavTree.tsx'],
  ticker: ['src/ui/Ticker.tsx'],
})

// The literal keys a source file declares, and any data-prov attribute whose
// value is not a literal (which no scan can read).
export function declaredProvKeys(source: string): { keys: string[]; nonLiteral: number } {
  const keys = [...source.matchAll(/\bdata-prov="([^"]*)"/g)].map((m) => m[1])
  const all = [...source.matchAll(/\bdata-prov=/g)].length
  return { keys, nonLiteral: all - keys.length }
}
