// Provenance mode's data (tc.154 step 3; canon docs/design/TC_PROVENANCE_MODE.md
// sec 4-5, option 1). Two halves, joined here by roadmap row id:
//
//   - src/canon-provenance.json, written by canon fourier-basis
//     tools/status-export.py and delivered by hydrate. Bundled at build time
//     (deploy-fresh). It carries row ids, dates, kinds and bug ids -- the
//     STRUCTURE -- and no words.
//   - horizon's status.json, read live (operator, 2026-11-28, P4). It carries
//     each public row's title and summary -- the WORDS.
//
// A bundle id the live items do not list is DROPPED: a row withdrawn from
// horizon since the last Technetium build must not reappear here, and the
// bundle never names a withheld row anyway (canon check_bundle refuses one).
// So the box only ever links to a row horizon serves right now.
//
// Pure: no DOM, no fetch, no import of the JSON. Loaded by
// checks/provenanceBundle.check.ts.

import { HorizonShapeError } from './horizonFeed'
import type { ProvLine, ProvRecord, ProvenanceMap } from './provenanceMode'

// A bundle that is not the shape canon writes is refused whole, never read in
// part: a half-read map would show a box that looks complete and is not.
export class ProvBundleError extends Error {
  constructor(what: string) {
    super(`src/canon-provenance.json ${what}; it is written by fourier-basis tools/status-export.py and delivered by coherence hydrate -- never edited here`)
    this.name = 'ProvBundleError'
  }
}

export interface BundleRef { row: string; date: string | null }
export interface BundleFix { row: string; date: string; bug: string | null }
export interface BundleKey {
  origin: BundleRef | null
  decisions: BundleRef[]
  fixes: BundleFix[]
  inherits: string | null
  described_by: string | null
  spans: [number, number][]
}
export interface BundleEvent { row: string; date: string; kind: 'origin' | 'decision' | 'fix'; bug: string | null }
export interface Bundle {
  keys: Record<string, BundleKey>
  files: Record<string, string[]>
  events: BundleEvent[]
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isDate = (v: unknown): v is string => isStr(v) && /^\d{4}-\d\d-\d\d$/.test(v)

function ref(v: unknown, at: string): BundleRef {
  if (!isObj(v) || !isStr(v.row) || !(v.date === null || isDate(v.date))) throw new ProvBundleError(`has a malformed row reference at ${at}`)
  return { row: v.row, date: v.date as string | null }
}

export function parseBundle(json: unknown): Bundle {
  if (!isObj(json)) throw new ProvBundleError('is not an object')
  const { keys, files, events } = json
  if (!isObj(keys)) throw new ProvBundleError('has no keys map')
  if (!isObj(files)) throw new ProvBundleError('has no files map')
  if (!Array.isArray(events)) throw new ProvBundleError('has no events list')
  const out: Bundle = { keys: {}, files: {}, events: [] }
  for (const [key, m] of Object.entries(keys)) {
    const at = `keys.${key}`
    if (!isObj(m) || !Array.isArray(m.decisions) || !Array.isArray(m.fixes) || !Array.isArray(m.spans)) {
      throw new ProvBundleError(`has a malformed entry at ${at}`)
    }
    const fixes = m.fixes.map((f, i) => {
      if (!isObj(f) || !isStr(f.row) || !isDate(f.date) || !(f.bug === null || isStr(f.bug))) throw new ProvBundleError(`has a malformed fix at ${at}.fixes[${i}]`)
      return { row: f.row, date: f.date, bug: f.bug as string | null }
    })
    const spans = m.spans.map((s, i) => {
      if (!Array.isArray(s) || s.length !== 2 || !Number.isInteger(s[0]) || !Number.isInteger(s[1])) throw new ProvBundleError(`has a malformed span at ${at}.spans[${i}]`)
      return [s[0], s[1]] as [number, number]
    })
    if (!(m.inherits === null || isStr(m.inherits)) || !(m.described_by === null || isStr(m.described_by))) {
      throw new ProvBundleError(`has a malformed inheritance at ${at}`)
    }
    out.keys[key] = {
      origin: m.origin === null ? null : ref(m.origin, `${at}.origin`),
      decisions: m.decisions.map((d, i) => ref(d, `${at}.decisions[${i}]`)),
      fixes,
      inherits: m.inherits as string | null,
      described_by: m.described_by as string | null,
      spans,
    }
  }
  for (const [path, rows] of Object.entries(files)) {
    if (!Array.isArray(rows) || !rows.every(isStr)) throw new ProvBundleError(`has a malformed files entry for ${path}`)
    out.files[path] = rows
  }
  events.forEach((e, i) => {
    if (!isObj(e) || !isStr(e.row) || !isDate(e.date) || !['origin', 'decision', 'fix'].includes(e.kind as string)) {
      throw new ProvBundleError(`has a malformed event at events[${i}]`)
    }
    out.events.push({ row: e.row, date: e.date, kind: e.kind as BundleEvent['kind'], bug: (isStr(e.bug) ? e.bug : null) })
  })
  return out
}

export interface LiveItem { title: string; summary: string }

// Horizon's public rows by id. The file's shape is checked as the ticker's
// reader checks it (horizonFeed.ts): a file that is not the expected shape
// is a failure, said, never an empty map that reads as "nothing recorded".
export function liveItems(json: unknown): Map<string, LiveItem> {
  if (!isObj(json) || !Array.isArray(json.groups)) throw new HorizonShapeError('has no list of groups')
  const out = new Map<string, LiveItem>()
  for (const g of json.groups) {
    if (!isObj(g) || !Array.isArray(g.items)) continue
    for (const it of g.items) {
      if (isObj(it) && isStr(it.id) && isStr(it.title) && isStr(it.summary)) out.set(it.id, { title: it.title, summary: it.summary })
    }
  }
  if (out.size === 0) throw new HorizonShapeError('lists no rows')
  return out
}

// Canon's spans count Unicode code points (Python str offsets); JS strings
// index UTF-16 units. Equal for every character below U+10000, which is all
// the screened export carries today; converted anyway, so an astral
// character can never shift a highlight onto the wrong words.
export function codePointSpanToUtf16(text: string, [s, e]: readonly [number, number]): [number, number] {
  const cps = Array.from(text)
  if (!(Number.isInteger(s) && Number.isInteger(e) && 0 <= s && s < e && e <= cps.length)) return [-1, -1]
  const at = (n: number) => cps.slice(0, n).join('').length
  return [at(s), at(e)]
}

function line(live: Map<string, LiveItem>, row: string, date: string | null, bug?: string | null): ProvLine | null {
  const it = live.get(row)
  if (!it) return null
  const l: ProvLine = { id: row, text: it.title, summary: it.summary }
  if (date) l.date = date
  if (bug) l.bug = bug
  return l
}

const present = <T,>(xs: (T | null)[]): T[] => xs.filter((x): x is T => x !== null)

// keyFiles: for each data-prov key, the Technetium files that declare it
// (client/provKeyFiles.ts, held to the tree by a check).
export function joinProvenance(bundle: Bundle, live: Map<string, LiveItem>, keyFiles: Readonly<Record<string, readonly string[]>>): ProvenanceMap {
  const map: Record<string, ProvRecord> = {}
  for (const [key, m] of Object.entries(bundle.keys)) {
    if (m.inherits !== null) continue
    const rec: ProvRecord = {}
    const origin = m.origin ? line(live, m.origin.row, m.origin.date) : null
    if (origin) rec.origin = origin
    const decisions = present(m.decisions.map((d) => line(live, d.row, d.date)))
    if (decisions.length) rec.decisions = decisions
    const fixes = present(m.fixes.map((f) => line(live, f.row, f.date, f.bug)))
    if (fixes.length) rec.fixes = fixes
    if (rec.origin || rec.decisions || rec.fixes) map[key] = rec
  }
  // Inheritances after the named keys, so a parent whose every row was
  // dropped takes its children with it.
  for (const [key, m] of Object.entries(bundle.keys)) {
    if (m.inherits === null || m.described_by === null || !Object.hasOwn(map, m.inherits)) continue
    const by = live.get(m.described_by)
    if (!by) continue
    map[key] = {
      inheritsFrom: m.inherits,
      description: by.summary,
      highlight: m.spans.map((sp) => codePointSpanToUtf16(by.summary, sp)),
    }
  }
  // Keys no UI keys line names: candidates from the files that declare them.
  const originDate = new Map<string, string>()
  for (const e of bundle.events) if (e.kind === 'origin' && !originDate.has(e.row)) originDate.set(e.row, e.date)
  for (const [key, files] of Object.entries(keyFiles)) {
    if (Object.hasOwn(bundle.keys, key)) continue
    const rows = [...new Set(files.flatMap((f) => (Object.hasOwn(bundle.files, f) ? bundle.files[f] : [])))]
    const candidates = present(rows.map((r) => line(live, r, originDate.get(r) ?? null)))
    if (candidates.length) map[key] = { candidates, files: [...files] }
  }
  return Object.freeze(map)
}
