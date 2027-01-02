// Every key this client hands to localStorage is declared in
// client/localKeys.ts with its fate, and ending a session (logout, revoke,
// purge) removes the ones derived from the account. Foreign tokens keep
// them: another tab is still signed in. A resume that could not reach the
// server ends nothing, so it keeps them too (client/resumeWait.ts).
//
// The scan reads src for storage calls and resolves each key: a literal, a
// const in the same file, or an exported const elsewhere in src. A key passed
// in a variable is allowed only in the files listed in VARIABLE_KEYS, each
// naming the constants that flow into it, and those must be declared too.
//
// Dynamic import, so the tree before localKeys.ts existed fails by name
// instead of crashing the loader.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log('  ok   ' + name)
  } else {
    failures++
    console.log('  FAIL ' + name, extra ?? '')
  }
}

const root = new URL('..', import.meta.url).pathname
const srcDir = join(root, 'src')

type Decl = { key: string; prefix?: boolean; fate: 'account' | 'settings' | 'device' }
let declarationFor: ((k: string) => Decl | null) | undefined
let clearAccountKeys:
  | ((s: { length: number; key(i: number): string | null; removeItem(k: string): void }) => { removed: string[]; failed: string[] })
  | undefined
try {
  const mod = (await import('../src/client/localKeys.ts')) as Record<string, unknown>
  declarationFor = mod.declarationFor as typeof declarationFor
  clearAccountKeys = mod.clearAccountKeys as typeof clearAccountKeys
} catch (err) {
  console.log('  (localKeys.ts did not load: ' + String(err).split('\n')[0] + ')')
}

console.log('\n-- the declaration exists --')
check('localKeys.ts exports declarationFor', typeof declarationFor === 'function')
check('localKeys.ts exports clearAccountKeys', typeof clearAccountKeys === 'function')

// --- scan ---
function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|js)$/.test(name)) out.push(p)
  }
}
const files: string[] = []
walk(srcDir, files)

const CONST_RE = /(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])([^'"\n]+)\3/g
const localConsts = new Map<string, Map<string, string>>()
const exported = new Map<string, Set<string>>()
const texts = new Map<string, string>()
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  texts.set(f, text)
  const mine = new Map<string, string>()
  for (const m of text.matchAll(CONST_RE)) {
    mine.set(m[2], m[4])
    if (m[1]) {
      const s = exported.get(m[2]) ?? new Set<string>()
      s.add(m[4])
      exported.set(m[2], s)
    }
  }
  localConsts.set(f, mine)
}

function resolve(file: string, ident: string): string[] | null {
  const own = localConsts.get(file)?.get(ident)
  if (own !== undefined) return [own]
  const ex = exported.get(ident)
  return ex && ex.size ? [...ex] : null
}

// Files whose storage call takes the key in a variable, and the constants
// their callers pass.
const VARIABLE_KEYS: Record<string, { vars: string[]; consts: string[] }> = {
  'src/client/localKeys.ts': { vars: ['k'], consts: [] },
  'src/client/browserPurge.ts': { vars: ['k'], consts: [] },
  'src/client/accountSettings.ts': {
    vars: ['scoped', 'base'],
    consts: ['ROOM_LIST_SETTINGS_KEY', 'CHAT_BACKGROUND_KEY'],
  },
  'src/ui/provenancePref.ts': {
    vars: ['key'],
    consts: ['PROVENANCE_ON_KEY', 'PROVENANCE_DWELL_KEY', 'PROVENANCE_SHEEN_PREVIEW_KEY'],
  },
  'src/formant-dock.js': { vars: ['key'], consts: ['SOUND_PREF_KEY', 'ANIMATIONS_KEY'] },
  'src/client/keyRescueRun.ts': { vars: ['key'], consts: ['KEY_RESCUE_DONE_PREFIX'] },
}

const CALL_RE = /\b(?:localStorage|storage)\??\.(?:setItem|getItem|removeItem)\(\s*([^,)]+?)\s*[,)]/g
const keys = new Map<string, string>() // key -> first file seen
const unresolved: string[] = []
for (const f of files) {
  const rel = relative(root, f)
  const allowed = VARIABLE_KEYS[rel]
  for (const m of texts.get(f)!.matchAll(CALL_RE)) {
    const expr = m[1]
    const lit = /^(['"])([^'"]+)\1$/.exec(expr)
    if (lit) {
      if (!keys.has(lit[2])) keys.set(lit[2], rel)
      continue
    }
    // An identifier, or a ternary between identifiers.
    const idents = expr.split(/[?:]/).map((s) => s.trim()).filter((s) => /^[A-Za-z_$][\w$]*$/.test(s))
    const keyIdents = idents.filter((id) => !(allowed?.vars.includes(id)))
    if (idents.length === 0) { unresolved.push(`${rel}: ${expr}`); continue }
    for (const id of keyIdents) {
      if (expr.includes('?') && id === idents[0]) continue // the ternary's condition
      const r = resolve(f, id)
      if (!r) unresolved.push(`${rel}: ${id}`)
      else for (const k of r) if (!keys.has(k)) keys.set(k, rel)
    }
  }
  for (const c of allowed?.consts ?? []) {
    const r = resolve(f, c)
    if (!r) unresolved.push(`${rel}: ${c} (passed to a variable key)`)
    else for (const k of r) if (!keys.has(k)) keys.set(k, rel)
  }
}

console.log('\n-- every key the code uses is declared --')
check('every storage key resolves to a string', unresolved.length === 0, unresolved)
// The scan must have seen the keys it is meant to see, or a broken pattern
// would pass by finding nothing.
for (const known of ['matrix-client:session', 'net.41chan.server_shape', 'net.41chan.provenance_mode', 'fourier-dock-corner', 'fourier-dock-animations', 'net.41chan.room_list_device', 'net.41chan.chat_background']) {
  check(`scan finds ${known}`, keys.has(known))
}
check('scan finds at least 30 keys', keys.size >= 30, keys.size)
if (declarationFor) {
  const undeclared = [...keys].filter(([k]) => !declarationFor!(k)).map(([k, f]) => `${k} (${f})`)
  check('every key has a declared fate', undeclared.length === 0, undeclared)
}

console.log('\n-- the SDK store still writes the declared prefix --')
{
  const sdk = readFileSync(join(root, 'node_modules/matrix-js-sdk/lib/store/memory.js'), 'utf8')
  check('matrix-js-sdk memory store prefixes keys mxjssdk_memory_filter_', sdk.includes('"mxjssdk_memory_filter_"'))
  const build = readFileSync(join(srcDir, 'client/buildClient.ts'), 'utf8')
  check('buildClient hands the store localStorage', /localStorage/.test(build))
}

console.log('\n-- which endings clear the account keys --')
{
  const se = (await import('../src/client/sessionEnd.ts')) as Record<string, unknown>
  const plan = se.planSessionEnd as ((reason: string) => Record<string, unknown>) | undefined
  check('planSessionEnd exists', typeof plan === 'function')
  if (typeof plan === 'function') {
    for (const r of ['logout', 'revoked', 'purge']) check(`${r} clears account keys`, plan(r).clearAccountLocalKeys === true, plan(r))
    for (const r of ['foreign_tokens']) check(`${r} keeps account keys`, plan(r).clearAccountLocalKeys === false, plan(r))
  }
}

console.log('\n-- clearAccountKeys removes the account keys and only those --')
if (clearAccountKeys) {
  const m = new Map<string, string>([
    ['matrix-client:session', '{}'],
    ['mxjssdk_memory_filter_FILTER_SYNC_@u:example.test', 'f1'],
    ['net.41chan.server_shape', '{}'],
    ['net.41chan.chat_background', '{}'],
    ['net.41chan.chat_background:@u:example.test', '{}'],
    ['net.41chan.room_list_settings', '{}'],
    ['net.41chan.room_list_settings:@u:example.test', '{}'],
    ['net.41chan.room_list_device', '{}'],
    ['net.41chan.spatial_local', '{}'],
    ['net.41chan.link_previews', 'on'],
    ['net.41chan.qq_opt_in', '1'],
    ['fourier-dock-corner', 'br'],
    ['someone-else', 'x'],
  ])
  const store = {
    get length() { return m.size },
    key(i: number) { return [...m.keys()][i] ?? null },
    removeItem(k: string) { m.delete(k) },
  }
  const { removed, failed } = clearAccountKeys(store)
  check('four account entries removed', removed.length === 4, removed)
  check('nothing failed', failed.length === 0, failed)
  check('settings, device and unknown keys kept', [...m.keys()].sort().join() === [
    'fourier-dock-corner', 'net.41chan.link_previews', 'net.41chan.qq_opt_in', 'someone-else',
    'net.41chan.chat_background', 'net.41chan.chat_background:@u:example.test',
    'net.41chan.room_list_settings', 'net.41chan.room_list_settings:@u:example.test', 'net.41chan.room_list_device',
  ].sort().join(), [...m.keys()])

  const stuck = new Map<string, string>([['net.41chan.server_shape', '{}'], ['net.41chan.spatial_local', '{}']])
  const failing = {
    get length() { return stuck.size },
    key(i: number) { return [...stuck.keys()][i] ?? null },
    removeItem(k: string) { if (k === 'net.41chan.spatial_local') throw new Error('quota'); stuck.delete(k) },
  }
  const r2 = clearAccountKeys(failing)
  check('a key that will not go is reported, the rest still removed', r2.failed.join() === 'net.41chan.spatial_local' && r2.removed.join() === 'net.41chan.server_shape', r2)
}

console.log('\n-- endSession acts on the plan --')
{
  const src = readFileSync(join(srcDir, 'client/ClientContext.tsx'), 'utf8')
  check('ClientContext clears account keys under plan.clearAccountLocalKeys',
    /if \(plan\.clearAccountLocalKeys\)[\s\S]{0,200}clearAccountKeys\(window\.localStorage\)/.test(src))
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
