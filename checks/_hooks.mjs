// Lets `npm run check` load the app's source modules unchanged.
//
// The tree uses bundler-style extensionless relative imports ("./eventPreview"),
// which Vite and tsc resolve but bare Node does not. Rather than making source
// files carry .ts extensions purely to satisfy the harness, this registers a
// resolve hook that appends .ts when an extensionless relative specifier has a
// matching file. Node's own resolution is left alone for everything else.
//
// registerHooks is synchronous and in-thread, so a single --import applies it
// before the check module is loaded.
import { createRequire, registerHooks } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const EXTENSIONS = ['.ts', '.tsx']

// Vite injects `import.meta.env` at build time; Node has no such thing, so any
// source module that reads it throws on import. `import.meta` cannot be
// patched from outside a module, so the source is rewritten as it loads to
// read a global instead. Values come from checks that need them; the default
// is an empty object, which is what a module reading an optional VITE_* var
// expects to fall back from.
globalThis.__TC_ENV__ ??= { DEV: false, PROD: true, MODE: 'test' }

// A .tsx module carries JSX, which Node's type stripping does not compile.
// It goes through the same transformer the build uses (Vite's oxc, reached
// through Vite so the version is the one Vite runs), with React's automatic
// runtime, so a check can render a component exactly as the app ships it.
// Loaded on first use: most checks never import a component.
let tsxTransform = null
function compileTsx(path, source) {
  if (!tsxTransform) {
    const fromVite = createRequire(createRequire(import.meta.url).resolve('vite'))
    tsxTransform = fromVite('rolldown/experimental').transformSync
  }
  const out = tsxTransform(path, source, { lang: 'tsx', jsx: { runtime: 'automatic' } })
  if (out.errors?.length) {
    throw new Error(`checks/_hooks.mjs: ${path} did not compile: ${out.errors.map((e) => e.message).join('; ')}. Fix: npx --no-install tsc --noEmit -p tsconfig.app.json names the line.`)
  }
  return out.code
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../')
    const hasExt = /\.[cm]?[jt]sx?$/.test(specifier)
    if (isRelative && !hasExt && context.parentURL?.startsWith('file:')) {
      const base = dirname(fileURLToPath(context.parentURL))
      for (const ext of EXTENSIONS) {
        const candidate = resolvePath(base, specifier + ext)
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true }
        }
      }
    }
    return nextResolve(specifier, context)
  },

  load(url, context, nextLoad) {
    // A component's `import './x.css'` is for the bundler: it has no value to
    // import, and a check has no stylesheet to apply it to. It loads as an
    // empty module; whether the CSS makes the shape is tools/visual's job.
    if (url.startsWith('file:') && url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: '' }
    }
    if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
      const path = fileURLToPath(url)
      const raw = readFileSync(path, 'utf8')
      const source = raw.includes('import.meta.env') ? raw.replaceAll('import.meta.env', 'globalThis.__TC_ENV__') : raw
      if (url.endsWith('.tsx')) {
        return { format: 'module', shortCircuit: true, source: compileTsx(path, source) }
      }
      if (raw.includes('import.meta.env')) {
        return {
          format: 'module-typescript',
          shortCircuit: true,
          source,
        }
      }
    }
    return nextLoad(url, context)
  },
})
