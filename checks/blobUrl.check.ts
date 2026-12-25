// Every blob: URL is made by src/client/blobUrl.ts, and its type is on a
// closed list of formats a browser draws or plays; anything else -- svg, html,
// xml included -- is application/octet-stream. A blob URL is in our origin,
// so its type decides what runs when it is opened as a page.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveObjectURL } from 'node:buffer'
import { INERT_TYPE, blobUrl, extensionOf, inertType } from '../src/client/blobUrl.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('\n-- the closed list --')
{
  for (const t of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'audio/ogg', 'audio/mpeg']) {
    check(`${t} is kept`, inertType(t) === t, inertType(t))
  }
  for (const t of [
    'image/svg+xml', 'text/html', 'application/xhtml+xml', 'text/xml', 'application/xml',
    'text/javascript', 'application/pdf', 'text/plain', 'multipart/x-mixed-replace', 'image/svg', '',
  ]) {
    check(`${t || '(empty)'} becomes ${INERT_TYPE}`, inertType(t) === INERT_TYPE, inertType(t))
  }
  check('no type at all becomes octet-stream', inertType(undefined) === INERT_TYPE && inertType(null) === INERT_TYPE)
  check('case and parameters do not smuggle a type in',
    inertType('IMAGE/SVG+XML; charset=utf-8') === INERT_TYPE && inertType(' Text/HTML ') === INERT_TYPE)
  check('parameters on a kept type are dropped, the type kept', inertType('video/webm; codecs="vp9"') === 'video/webm')
  check('a type that only starts like a kept one is refused', inertType('image/pngx') === INERT_TYPE && inertType('image/png+xml') === INERT_TYPE)
}

console.log('\n-- the blob the URL points at --')
{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'
  const typeAt = (url: string) => resolveObjectURL(url)?.type
  const a = blobUrl(new Blob([svg], { type: 'image/svg+xml' }), 'image/svg+xml')
  check('a Blob that arrived as image/svg+xml leaves as octet-stream', typeAt(a) === INERT_TYPE, typeAt(a))
  const b = blobUrl(new TextEncoder().encode('<script>1</script>'), 'text/html')
  check('bytes said to be text/html leave as octet-stream', typeAt(b) === INERT_TYPE, typeAt(b))
  const c = blobUrl(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/svg+xml' }), 'image/png')
  check('the claimed type decides, not the Blob it came in', typeAt(c) === 'image/png', typeAt(c))
  for (const u of [a, b, c]) URL.revokeObjectURL(u)
}

console.log('\n-- a saved file\'s extension --')
{
  check('svg names no extension', extensionOf('image/svg+xml') === undefined)
  check('html names no extension', extensionOf('text/html') === undefined)
  check('jpeg is .jpg', extensionOf('image/jpeg') === 'jpg')
  check('png is .png', extensionOf('image/png') === 'png')
}

console.log('\n-- nothing else makes a blob URL --')
{
  const files: string[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(n)) files.push(p)
    }
  }
  walk('src')
  // Comments may name it; code may not, not even to alias it.
  const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  const makers = files.filter((f) => f !== join('src', 'client', 'blobUrl.ts') && /\bcreateObjectURL\b/.test(code(readFileSync(f, 'utf8'))))
  check('found the tree', files.length > 100, files.length)
  check('createObjectURL appears in src/client/blobUrl.ts only', makers.length === 0, makers)
  const media = code(readFileSync('src/client/media.ts', 'utf8'))
  const plain = /export async function fetchMediaSrc[\s\S]*?\n}\n/.exec(media)?.[0] ?? ''
  const enc = /export async function fetchEncryptedMediaSrc[\s\S]*?\n}\n/.exec(media)?.[0] ?? ''
  check('the plain path types its blob from the answer through blobUrl',
    /blobUrl\(await resp\.blob\(\), resp\.headers\.get\('content-type'\)\)/.test(plain), plain.length)
  check('the encrypted path types its blob from the event through blobUrl', /blobUrl\(plain, mimetype\)/.test(enc), enc.length)
}

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
