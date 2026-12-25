// A link preview hands the URL to the homeserver and makes it fetch that URL
// as the row is drawn. In an encrypted room that is message text the server
// was never given, so an encrypted room, or one whose encryption is not yet
// known, never previews. The decision is previewLinkFor; the message row must
// go through it rather than through firstLink.
//
// Dynamic import, so the tree before previewLinkFor existed fails by name
// instead of crashing the loader.
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log('  ok   ' + name)
  } else {
    failures++
    console.log('  FAIL ' + name, extra ?? '')
  }
}

const mod = (await import('../src/client/urlPreview.ts')) as Record<string, unknown>
const previewLinkFor = mod.previewLinkFor as
  | ((body: unknown, enc: boolean | undefined) => string | null)
  | undefined

console.log('\n-- previewLinkFor --')
check('previewLinkFor exists', typeof previewLinkFor === 'function')
if (typeof previewLinkFor === 'function') {
  const body = 'look https://example.test/page and more'
  check('readable room previews its first link', previewLinkFor(body, false) === 'https://example.test/page')
  check('encrypted room previews nothing', previewLinkFor(body, true) === null)
  check('unknown encryption previews nothing', previewLinkFor(body, undefined) === null)
  check('non-string body previews nothing', previewLinkFor(42, false) === null)
  check('no link previews nothing', previewLinkFor('no link here', false) === null)
  check('non-http scheme previews nothing', previewLinkFor('ftp://example.test/x', false) === null)
}

console.log('\n-- the message row goes through it --')
{
  const src = readFileSync(new URL('../src/ui/Timeline.tsx', import.meta.url), 'utf8')
  check('Timeline imports previewLinkFor', /import\s*\{[^}]*\bpreviewLinkFor\b[^}]*\}\s*from '..\/client\/urlPreview'/.test(src))
  check('Timeline does not call firstLink', !/\bfirstLink\s*\(/.test(src))
  check(
    'Timeline passes the room encryption state',
    /previewLinkFor\([^)]*,\s*previewRoomEncrypted\s*\)/.test(src) &&
      /previewRoomEncrypted\s*=\s*client\?\.getRoom\(.*\)\?\.hasEncryptionStateEvent\(\)/.test(src),
  )
  const mounts = (src.match(/<LinkPreview\b/g) ?? []).length
  check('one LinkPreview mount, fed by previewUrl', mounts === 1 && /<LinkPreview[^>]*url=\{previewUrl\}/.test(src), mounts)
}

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
