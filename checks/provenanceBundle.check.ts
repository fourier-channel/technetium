// Checks for provenance mode's data (tc.154 step 3; src/client/provenanceBundle.ts,
// src/client/provKeyFiles.ts, src/ui/useProvenanceMap.ts).
//
// Proven here, with no DOM and no network: the committed canon bundle parses;
// a malformed bundle or status file is refused whole; the join takes words
// from the live items only and DROPS every bundle row they do not list
// (origin, decision, fix, inheritance, candidate); an inheritance takes its
// description from the row that declared it, its spans in code points; a
// parent whose rows all dropped takes its children with it; a key no UI keys
// line names gets its file's rows as candidates, marked; the key-to-file table
// is the tree's; the bundle is a lazy chunk, never a static import.
//
// WHAT THIS CANNOT SEE: horizon answering the preview host (CORS), or the box
// in a real browser (tools/visual/provenance-react.html, and the preview).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'
import {
  codePointSpanToUtf16, joinProvenance, liveItems, parseBundle, ProvBundleError,
  type LiveItem,
} from '../src/client/provenanceBundle.ts'
import { declaredProvKeys, PROV_KEY_FILES } from '../src/client/provKeyFiles.ts'
import { provenanceFor } from '../src/client/provenanceMode.ts'
import { HorizonShapeError } from '../src/client/horizonFeed.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const code = (p: string) => readFileSync(join(root, p), 'utf8')
const throws = (f: () => unknown, cls: Function) => { try { f(); return false } catch (e) { return e instanceof cls } }

console.log('provenance bundle: the committed canon file')
const real = JSON.parse(code('src/canon-provenance.json'))
let parsed: ReturnType<typeof parseBundle> | null = null
try { parsed = parseBundle(real) } catch (e) { check('the committed bundle parses', false, String(e)) }
check('the committed bundle parses', parsed !== null)
if (parsed) {
  check('every event is carried', parsed.events.length === real.events.length)
  check('every file is carried', Object.keys(parsed.files).length === Object.keys(real.files).length)
  // Every bundle row live: nothing is dropped, and every candidate a file
  // declares resolves to a line with words.
  const rows = new Set<string>(Object.keys(real.row_surfaces))
  const live = new Map<string, LiveItem>([...rows].map((r) => [r, { title: `T ${r}`, summary: `S ${r}` }]))
  const map = joinProvenance(parsed, live, PROV_KEY_FILES)
  const composer = provenanceFor(map, 'composer')
  const expect = new Set(PROV_KEY_FILES.composer.flatMap((f) => real.files[f] ?? []))
  if (Object.hasOwn(real.keys, 'composer')) {
    check('composer is named by a row, so it is no candidate', composer.kind !== 'candidates')
  } else {
    check('composer shows its file rows as candidates', composer.kind === 'candidates' && composer.rows.length === expect.size, composer)
  }
  // The same bundle with nothing live is an empty map, not a stale one.
  check('nothing live, nothing shown', Object.keys(joinProvenance(parsed, new Map([['x.1', { title: 'x', summary: 'x' }]]), PROV_KEY_FILES)).length === 0)
}

console.log('provenance bundle: refusal')
for (const [name, bad] of [
  ['not an object', 7],
  ['no keys', { files: {}, events: [] }],
  ['a key with no decisions list', { keys: { a: { origin: null, fixes: [], spans: [], inherits: null, described_by: null } }, files: {}, events: [] }],
  ['a fix with no date', { keys: { a: { origin: null, decisions: [], fixes: [{ row: 'tc.1', date: null, bug: null }], spans: [], inherits: null, described_by: null } }, files: {}, events: [] }],
  ['a bad span', { keys: { a: { origin: null, decisions: [], fixes: [], spans: [[1]], inherits: null, described_by: null } }, files: {}, events: [] }],
  ['a files entry that is not a list', { keys: {}, files: { 'src/a.ts': 'tc.1' }, events: [] }],
  ['an event of an unknown kind', { keys: {}, files: {}, events: [{ row: 'tc.1', date: '2026-01-01', kind: 'rumour', bug: null }] }],
] as const) {
  check(`a bundle with ${name} is refused`, throws(() => parseBundle(bad), ProvBundleError))
}
check('a status file with no groups is refused', throws(() => liveItems({ as_of: 'x' }), HorizonShapeError))
check('a status file with no rows is refused', throws(() => liveItems({ groups: [{ items: [] }] }), HorizonShapeError))
check('a status row without words is skipped', liveItems({ groups: [{ items: [{ id: 'a.1' }, { id: 'a.2', title: 't', summary: 's' }] }] }).size === 1)

console.log('provenance bundle: the join')
const K = (o: Partial<Record<string, unknown>>) => ({ origin: null, decisions: [], fixes: [], inherits: null, described_by: null, spans: [], ...o })
const bundle = parseBundle({
  keys: {
    ticker: K({
      origin: { row: 'tc.114', date: '2026-09-29' },
      decisions: [{ row: 'tc.155', date: '2026-11-27' }, { row: 'tc.999', date: '2026-11-28' }],
      fixes: [{ row: 'tc.114', date: '2026-10-02', bug: 'bug-20261002-0000abcd' }, { row: 'tc.998', date: '2026-10-03', bug: null }],
    }),
    'ticker.item': K({ inherits: 'ticker', described_by: 'tc.114', spans: [[4, 9]] }),
    gone: K({ origin: { row: 'tc.997', date: '2026-01-01' } }),
    'gone.child': K({ inherits: 'gone', described_by: 'tc.114', spans: [[0, 3]] }),
    late: K({ origin: { row: 'tc.155', date: '2026-11-27' } }),
    'late.child': K({ inherits: 'late', described_by: 'tc.996', spans: [[0, 3]] }),
  },
  files: { 'src/ui/Composer.tsx': ['tc.21', 'tc.995', 'tc.50'], 'src/ui/Ticker.tsx': ['tc.21'] },
  events: [
    { row: 'tc.21', date: '2026-08-01', kind: 'origin', bug: null },
    { row: 'tc.50', date: '2026-09-01', kind: 'origin', bug: null },
  ],
})
const live = new Map<string, LiveItem>([
  ['tc.114', { title: 'Live tag ticker', summary: 'The strip above the box.' }],
  ['tc.155', { title: 'Goal ticker', summary: 'Goals.' }],
  ['tc.21', { title: 'Composer', summary: 'The chat box.' }],
  ['tc.50', { title: 'Emoji', summary: 'Pick one.' }],
])
const keyFiles = { composer: ['src/ui/Composer.tsx'], ticker: ['src/ui/Ticker.tsx'], 'room-list': ['src/ui/NavTree.tsx'] }
const map = joinProvenance(bundle, live, keyFiles)
const t = provenanceFor(map, 'ticker')
check('a named key is recorded', t.kind === 'recorded')
if (t.kind === 'recorded') {
  check('its words are the live title and summary', t.origin?.text === 'Live tag ticker' && t.origin?.summary === 'The strip above the box.')
  check('a decision the live items do not list is dropped', t.decisions.map((d) => d.id).join() === 'tc.155')
  check('a fix the live items do not list is dropped; the bug id rides', t.fixes.length === 1 && t.fixes[0].bug === 'bug-20261002-0000abcd')
}
check('a key named in the bundle is never a file candidate', provenanceFor(map, 'ticker').kind === 'recorded')
const inf = provenanceFor(map, 'ticker.item')
check('an inheritance reads the declaring row\'s summary', inf.kind === 'inferred' && inf.description === 'The strip above the box.')
if (inf.kind === 'inferred') check('its span highlights the phrase', JSON.stringify(inf.highlight) === '[[4,9]]')
check('a key whose every row dropped is not in the map', !Object.hasOwn(map, 'gone'))
check('...and its child inheritance goes with it', !Object.hasOwn(map, 'gone.child'))
check('an inheritance whose describing row dropped is not in the map', !Object.hasOwn(map, 'late.child') && Object.hasOwn(map, 'late'))
const cand = provenanceFor(map, 'composer')
check('an unnamed key gets its file\'s live rows as candidates', cand.kind === 'candidates' && cand.rows.map((r) => r.id).join() === 'tc.50,tc.21', cand)
if (cand.kind === 'candidates') check('candidates name the file they came from', cand.files.join() === 'src/ui/Composer.tsx')
check('a key whose file no row names is nothing', provenanceFor(map, 'room-list').kind === 'none')

console.log('provenance bundle: spans')
check('ASCII spans are unchanged', JSON.stringify(codePointSpanToUtf16('abcdef', [1, 3])) === '[1,3]')
check('an astral character before a span shifts it by one unit', JSON.stringify(codePointSpanToUtf16('\u{1F600}bc', [1, 3])) === '[2,4]')
check('a span outside the text marks nothing', JSON.stringify(codePointSpanToUtf16('ab', [1, 5])) === '[-1,-1]')
check('a span past the text is dropped by the box', provenanceFor(joinProvenance(parseBundle({
  keys: { p: K({ origin: { row: 'tc.114', date: null } }), c: K({ inherits: 'p', described_by: 'tc.114', spans: [[0, 999]] }) },
  files: {}, events: [],
}), live, {}), 'c').kind === 'inferred')

console.log('provenance bundle: the key-to-file table is the tree\'s')
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n)
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : []
})
const found: Record<string, string[]> = {}
let nonLiteral: string[] = []
for (const f of walk(join(root, 'src'))) {
  const rel = relative(root, f).split('\\').join('/')
  const { keys, nonLiteral: n } = declaredProvKeys(readFileSync(f, 'utf8'))
  if (n) nonLiteral.push(rel)
  for (const k of keys) (found[k] ??= []).push(rel)
}
const sorted = (o: Record<string, readonly string[]>) => JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [...v].sort()]).sort()))
check('PROV_KEY_FILES matches every data-prov in src/', sorted(found) === sorted(PROV_KEY_FILES),
  `\n    fix: set PROV_KEY_FILES in src/client/provKeyFiles.ts to ${sorted(found)}`)
check('every data-prov is a literal string the scan can read', nonLiteral.length === 0, nonLiteral)
check('the scan sees a non-literal key', declaredProvKeys('<a data-prov={k} data-prov="b" />').nonLiteral === 1)

console.log('provenance bundle: wiring')
const hook = code('src/ui/useProvenanceMap.ts')
check('the bundle is a lazy chunk', /import\('\.\.\/canon-provenance\.json'\)/.test(hook))
const staticImports = walk(join(root, 'src')).concat(
  ...['client', 'ui'].map((d) => readdirSync(join(root, 'src', d)).filter((n) => n.endsWith('.ts')).map((n) => join(root, 'src', d, n))),
).filter((f) => /^\s*import[^(]*canon-provenance\.json/m.test(readFileSync(f, 'utf8')))
check('nothing imports the bundle statically', staticImports.length === 0, staticImports)
check('a failed read sets failed, not a kept map', /setSrc\(\{ kind: 'failed'/.test(hook) && !/lastGood/.test(hook))
check('the layer reads the live map', /useProvenanceMap\(\)/.test(code('src/ui/ProvenanceLayer.tsx')))
check('a row met again in one box shows its summary once', /first && line\.summary/.test(code('src/ui/ProvenanceLayer.tsx')))
check('the ticker and the mode share one read', /readHorizonStatus\(\)/.test(code('src/ui/tickerSource.ts')) && /readHorizonStatus\(\)/.test(hook))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
