// Answer a page's own origin from a local build (npm run build's dist/)
// instead of the network, so a change is measured at the origin the sign-in
// frame accepts before anything is published. Only same-origin requests are
// answered; the sign-in frame and everything else is the real one. Used by
// door-fit.mjs and keys-steady.mjs.
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' }

export async function serveDist(ctx, origin, distDir) {
  const dist = resolve(distDir)
  await ctx.route((u) => u.origin === origin, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname)
    let file = join(dist, path)
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
      // A navigation reached by a redirect from another origin (the sign-in
      // callback) is not routed, so its page is the served build and asks
      // for that build's hashed assets: let those through to the network so
      // the callback frame runs one consistent build. The page under test
      // was loaded directly and is still this dist.
      if (extname(path)) return route.fallback()
      file = join(dist, 'index.html')
    }
    return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) })
  })
}
