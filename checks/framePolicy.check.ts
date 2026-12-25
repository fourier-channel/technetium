// Checks that the page tells the browser what its frames may show: the booru
// and the sign-in page, nothing else.
//
// Without it, a link on a booru page navigates the booru panel in place to a
// page someone else chose, drawn inside this client with no address bar. The
// policy is a Content-Security-Policy meta tag the build writes into
// index.html from src/client/framePolicy.ts. This check proves the policy for
// the default and overridden env, that a bad env value stops the build with a
// remedy, that vite.config.ts writes the tag into the page, and that every
// frame in src is one the policy names -- a new <iframe> fails here until it
// is accounted for.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const ROOT = new URL('../', import.meta.url).pathname
const SRC = join(ROOT, 'src')

let mod: typeof import('../src/client/framePolicy.ts') | null = null
try {
  mod = await import('../src/client/framePolicy.ts')
} catch (err) {
  check('framePolicy.ts exists and loads', false, (err as Error).message)
}

console.log('\n-- the policy --')
if (mod) {
  const { framePolicy, frameOrigins, DEFAULT_BOORU_URL, DEFAULT_AUTH_ORIGIN } = mod
  check("default policy names this page, the booru and the sign-in origin only",
    framePolicy({}) === "frame-src 'self' https://booru.41chan.net https://auth.41chan.net", framePolicy({}))
  // The Door's frame comes back to the redirect address on this page's own
  // origin and posts the code from there; callbackFrom accepts it only from
  // that origin. Without 'self' the browser refuses the return and the framed
  // sign-in waits forever (seen on a preview, 2026-12-25).
  const ctx = readFileSync(join(ROOT, 'src/client/ClientContext.tsx'), 'utf8')
  const fsi = readFileSync(join(ROOT, 'src/client/framedSignIn.ts'), 'utf8')
  check('the sign-in return lands on this page\'s own origin',
    /const REDIRECT_URI = window\.location\.origin \+ '\/'/.test(ctx) && /if \(ev\.origin !== ownOrigin\) return null/.test(fsi))
  check("so the policy lets a frame show this page's own origin",
    framePolicy({}).split(' ').includes("'self'"), framePolicy({}))
  check('defaults are the production hosts',
    DEFAULT_BOORU_URL === 'https://booru.41chan.net/' && DEFAULT_AUTH_ORIGIN === 'https://auth.41chan.net')
  check('an empty env value falls back to the default',
    framePolicy({ VITE_BOORU_URL: '', VITE_AUTH_ORIGIN: '' }) === framePolicy({}))
  const moved = frameOrigins({ VITE_BOORU_URL: 'https://booru.example.test/posts?x=1', VITE_AUTH_ORIGIN: 'https://id.example.test/path' })
  check('a repointed booru and issuer move the policy, path dropped',
    JSON.stringify(moved) === JSON.stringify(['https://booru.example.test', 'https://id.example.test']), moved)
  check('one origin serving both is listed once',
    JSON.stringify(frameOrigins({ VITE_BOORU_URL: 'https://one.test/', VITE_AUTH_ORIGIN: 'https://one.test' })) === '["https://one.test"]')
  check('a local dev host over http is allowed',
    frameOrigins({ VITE_BOORU_URL: 'http://localhost:3000/' })[0] === 'http://localhost:3000')
  check('the policy is one directive and never a wildcard',
    !/[*;]|'unsafe|data:|blob:|https:(?!\/\/)/.test(framePolicy({})))
  const refuses = (env: Record<string, string>, varName: string) => {
    try { framePolicy(env); return false } catch (err) {
      const m = (err as Error).message
      return m.includes(varName) && /remove it to use the default/.test(m)
    }
  }
  check('a non-URL booru value stops the build, naming the var and the fix', refuses({ VITE_BOORU_URL: 'booru' }, 'VITE_BOORU_URL'))
  check('a javascript: value is refused', refuses({ VITE_AUTH_ORIGIN: 'javascript:alert(1)' }, 'VITE_AUTH_ORIGIN'))
  check('plain http to a public host is refused', refuses({ VITE_BOORU_URL: 'http://booru.example.test/' }, 'VITE_BOORU_URL'))
  check('a value carrying a second directive is refused', refuses({ VITE_BOORU_URL: 'https://a.test; script-src *' }, 'VITE_BOORU_URL'))
}

console.log('\n-- the build writes it into the page --')
try {
  const cfg = await import('../vite.config.ts')
  const plugin = cfg.framePolicyPlugin({})
  check('vite.config.ts exports the frame-policy plugin', plugin?.name === 'tc-frame-policy')
  const t = plugin.transformIndexHtml as { order?: string; handler: (html: string, ctx: unknown) => unknown }
  const tags = t.handler(readFileSync(join(ROOT, 'index.html'), 'utf8'), {}) as { tag: string; attrs: Record<string, string>; injectTo: string }[]
  const meta = Array.isArray(tags) ? tags.find((x) => x.tag === 'meta' && x.attrs['http-equiv'] === 'Content-Security-Policy') : undefined
  check('the plugin writes a CSP meta tag carrying the policy',
    !!meta && meta.attrs.content === "frame-src 'self' https://booru.41chan.net https://auth.41chan.net", tags)
  check('the tag goes first in the head, before anything can frame', meta?.injectTo === 'head-prepend' && t.order === 'pre')
  const factory = cfg.default as unknown as (e: { mode: string; command: string }) => { plugins: unknown[] }
  const built = typeof factory === 'function' ? factory({ mode: 'production', command: 'build' }) : (factory as { plugins: unknown[] })
  const names = (built.plugins.flat(3) as { name?: string }[]).map((p) => p?.name)
  check('the production config registers the plugin', names.includes('tc-frame-policy'), names)
} catch (err) {
  check('vite.config.ts loads and exports framePolicyPlugin', false, (err as Error).message)
}
check('index.html carries no second, hand-written policy',
  !/Content-Security-Policy/i.test(readFileSync(join(ROOT, 'index.html'), 'utf8')))

console.log('\n-- every frame in src is one the policy names --')
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(p)
  }
  return out
}
const framing = walk(SRC)
  .filter((f) => /<iframe\b|createElement\(\s*['"]iframe['"]|<frame\b/.test(readFileSync(f, 'utf8')))
  .map((f) => relative(SRC, f)).sort()
check('frames exist only in BooruFrame and the Door',
  JSON.stringify(framing) === JSON.stringify(['onboarding/Door.tsx', 'ui/BooruFrame.tsx']), framing)
if (mod) {
  const def = mod.DEFAULT_BOORU_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  for (const f of ['ui/BooruFrame.tsx', 'client/booruUrl.ts']) {
    const text = readFileSync(join(SRC, f), 'utf8')
    check(`${f} falls back to the same booru the policy names`,
      new RegExp(`VITE_BOORU_URL as string \\| undefined\\)\\s*\\?\\?\\s*'${def}'`).test(text))
  }
  const door = readFileSync(join(SRC, 'onboarding/Door.tsx'), 'utf8')
  check('the Door shows its own-window offer when the frame is refused',
    /s === 'framing' \? 'stuck'/.test(door) && /could not be shown here/.test(door))
}

if (failures) { console.log(`\n${failures} failure(s)`); process.exit(1) }
