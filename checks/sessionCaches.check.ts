// Checks that a session's end empties the module caches that hold what the
// account could see.
//
// Every store below lives at module scope, so it outlives the React tree: a
// second account signing in in the same document (the framed door panel) would
// otherwise be handed the first account's pictures, tags, withheld state and
// link previews. sessionCaches.ts is the one list of such stores and the one
// reset; this check walks src for module-scope Maps and Sets so a new store
// cannot be added without being declared there, either emptied at session end
// or kept with a reason.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const SRC = new URL('../src/', import.meta.url).pathname

let mod: typeof import('../src/client/sessionCaches.ts') | null = null
try {
  mod = await import('../src/client/sessionCaches.ts')
} catch (err) {
  check('sessionCaches.ts exists and loads', false, (err as Error).message)
}

// --- the walk ---------------------------------------------------------------
console.log('\n-- every module-scope store is declared --')
const STORE = /^(?:export )?(?:const|let)\s+([a-z]\w*)\b[^=\n]*=\s*(?:new\s+(?:WeakMap|WeakSet|Map|Set)\b|new[A-Z]\w*\(\))/gm
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p)
  }
  return out
}
const found: { file: string; name: string }[] = []
for (const p of walk(SRC)) {
  const text = readFileSync(p, 'utf8')
  for (const m of text.matchAll(STORE)) found.push({ file: relative(SRC, p), name: m[1] })
}
check('the walk finds stores at all', found.length > 20, found.length)
if (mod) {
  const { CACHE_DECLARATIONS, isListenerRegistry } = mod
  const declared = new Set(CACHE_DECLARATIONS.map((d) => `${d.file}:${d.name}`))
  const undeclared = found.filter((f) => !isListenerRegistry(f.name) && !declared.has(`${f.file}:${f.name}`))
  check('no module-scope store is undeclared', undeclared.length === 0, undeclared)
  const seen = new Set(found.map((f) => `${f.file}:${f.name}`))
  const stale = CACHE_DECLARATIONS.filter((d) => !seen.has(`${d.file}:${d.name}`))
  check('no declaration names a store that is gone', stale.length === 0, stale)
  const noWhy = CACHE_DECLARATIONS.filter((d) => d.why.trim().length < 20)
  check('every declaration says why', noWhy.length === 0, noWhy)
  const dup = CACHE_DECLARATIONS.filter((d, i, a) => a.findIndex((e) => e.file === d.file && e.name === d.name) !== i)
  check('no store is declared twice', dup.length === 0, dup)
  check('listener registries are recognised', isListenerRegistry('listeners') && isListenerRegistry('ruleListeners') && isListenerRegistry('subs'))
  check('a cache is not mistaken for a listener registry', !isListenerRegistry('blobs') && !isListenerRegistry('cache'))
}

// --- behaviour --------------------------------------------------------------
if (mod) {
  const { resetSessionCaches } = mod
  const media = await import('../src/client/media.ts')
  const tags = await import('../src/client/useMediaTags.ts')
  const withheld = await import('../src/client/withheldMedia.ts')
  const previews = await import('../src/client/urlPreview.ts')
  const blocklist = await import('../src/client/booruBlocklist.ts')
  const dm = await import('../src/client/dmNotice.ts')
  const { BOORU_MEDIA_SERVER } = await import('../src/client/booruRef.ts')

  console.log('\n-- media blobs --')
  {
    let fetches = 0
    let n = 0
    const revoked: string[] = []
    let gate: (() => void) | null = null
    ;(globalThis as any).fetch = async () => {
      fetches++
      if (gate === null) return new Response(new Uint8Array([1, 2, 3]))
      await new Promise<void>((r) => { gate = r })
      return new Response(new Uint8Array([1, 2, 3]))
    }
    ;(URL as any).createObjectURL = () => `blob:${++n}`
    ;(URL as any).revokeObjectURL = (u: string) => { revoked.push(u) }
    const client = {
      getHomeserverUrl: () => 'https://matrix.example.net/',
      getRoom: () => null,
      getAccessToken: () => 'tok',
      whoami: async () => ({}),
    } as any
    const MXC = 'mxc://example.net/aaa'
    const first = await media.fetchMediaSrc(client, MXC)
    await media.fetchMediaSrc(client, MXC)
    check('the same picture is fetched once while signed in', fetches === 1, fetches)
    check('the cache holds it', media.mediaCacheSize().blobs === 1, media.mediaCacheSize())
    resetSessionCaches()
    check('session end empties the blob cache', media.mediaCacheSize().blobs === 0 && media.mediaCacheSize().inFlight === 0, media.mediaCacheSize())
    check('session end revokes the blob url', revoked.includes(first.src), revoked)
    await media.fetchMediaSrc(client, MXC)
    check('the next account fetches it again', fetches === 2, fetches)
    resetSessionCaches()

    // A download in flight when the session ends is not filed for the next one.
    gate = () => {}
    const late = media.fetchMediaSrc(client, 'mxc://example.net/bbb')
    await new Promise((r) => setTimeout(r, 0))
    resetSessionCaches()
    const g = gate as unknown as () => void
    gate = null
    g()
    const answer = await late
    check('a late download is handed to its caller', answer.src.startsWith('blob:'), answer)
    check('a late download is not cached', media.mediaCacheSize().blobs === 0, media.mediaCacheSize())
    const before = fetches
    await media.fetchMediaSrc(client, 'mxc://example.net/bbb')
    check('the next account fetches what the last one was waiting for', fetches === before + 1, fetches - before)
    resetSessionCaches()
  }

  console.log('\n-- tags --')
  {
    tags.seedBooruRef(`mxc://${BOORU_MEDIA_SERVER}/0123456789abcdef0123456789abcdef.png`, 1)
    tags.fetchTags('!r:example.net', 'mxc://example.net/ccc')
    const sizes = tags.mediaTagCacheSizes()
    check('the tag store holds what was seen', Object.values(sizes).some((v) => v > 0), sizes)
    resetSessionCaches()
    const after = tags.mediaTagCacheSizes()
    check('session end empties every tag store', Object.values(after).every((v) => v === 0), after)
  }

  console.log('\n-- withheld pictures --')
  {
    withheld.withhold('ddd', (fn: () => void) => { fn(); return 0 as any })
    withheld.jail('eee')
    const s = withheld.withheldSize()
    check('the withheld store holds what was seen', s.phases + s.gone + s.rechecks > 0, s)
    resetSessionCaches()
    const t = withheld.withheldSize()
    check('session end empties the withheld store', t.phases === 0 && t.gone === 0 && t.rechecks === 0, t)
    check('nothing is reported gone after session end', withheld.goneMedia().size === 0)
  }

  console.log('\n-- link previews --')
  {
    let release: (() => void) | null = null
    let hold = false
    const client = {
      getUrlPreview: async () => {
        if (hold) await new Promise<void>((r) => { release = r })
        return { 'og:title': 'A title' }
      },
    } as any
    await previews.fetchPreview(client, 'https://example.net/a', 0)
    check('a preview is cached while signed in', previews.previewCacheSize() === 1, previews.previewCacheSize())
    resetSessionCaches()
    check('session end empties the preview cache', previews.previewCacheSize() === 0, previews.previewCacheSize())
    hold = true
    const late = previews.fetchPreview(client, 'https://example.net/b', 0)
    await new Promise((r) => setTimeout(r, 0))
    resetSessionCaches()
    ;(release as unknown as () => void)()
    await late
    check('a late preview is not cached', previews.previewCacheSize() === 0, previews.previewCacheSize())
  }

  console.log('\n-- blocked pictures --')
  {
    blocklist.setBlocked('fff', true)
    check('a blocked picture is held', blocklist.blockedMedia().size === 1, blocklist.blockedMedia().size)
    resetSessionCaches()
    check('session end empties the blocked set', blocklist.blockedMedia().size === 0, blocklist.blockedMedia().size)
  }

  console.log('\n-- conversation notices --')
  {
    dm.recordDmNotice('!dm:example.net', 'encrypt')
    check('a notice is held', dm.dmNoticeFor('!dm:example.net') === 'encrypt')
    resetSessionCaches()
    check('session end forgets the notice', dm.dmNoticeFor('!dm:example.net') === null)
  }
}

// --- the call site ----------------------------------------------------------
console.log('\n-- every session end runs the reset --')
{
  const ctx = readFileSync(join(SRC, 'client/ClientContext.tsx'), 'utf8')
  const start = ctx.indexOf('function endSession(')
  const body = start >= 0 ? ctx.slice(start, ctx.indexOf('\n  }\n', start) + 4) : ''
  const reset = body.indexOf('resetSessionCaches()')
  const waiting = body.indexOf("setStatus('awaiting_login')")
  check('endSession calls resetSessionCaches', reset >= 0)
  check('the reset runs before the sign-in screen shows', reset >= 0 && waiting > reset)
  // Unconditional: the reset is not inside a branch on the end reason.
  const before = body.slice(0, Math.max(reset, 0))
  const opens = (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length
  const tryOpens = (before.match(/try \{/g) ?? []).length - (before.match(/\} catch/g) ?? []).length
  check('the reset is not conditional on the reason', reset >= 0 && opens - tryOpens === 1, { opens, tryOpens })
}

if (failures) { console.log(`\n${failures} failure(s)`); process.exit(1) }
