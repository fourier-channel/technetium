// Posting a Waveboard clip into the chat (src/waveboard/clipPost.ts) and the
// Clips tab's remembered settings (src/waveboard/clipPrefs.ts): the event a
// clip makes, how any row reads an m.audio / m.video back, the engine-format
// check that stands in for the picture strip, the send path with that check
// and without it, and the wiring by source.
//
// WHAT THIS CANNOT SEE: a clip posted to a live room and played back from it
// (a live run), or what the media gate answers another reader.
import { readFileSync } from 'node:fs'
import { sendAttachment, AttachmentStageError, type ReadyUpload } from '../src/client/attachmentUpload.ts'
import { IdentityRefusal } from '../src/client/identityStrip.ts'
import {
  clipContent, clipOf, clipFileName, clipRef, clearEngineClip, engineClipRefusal, formatClipLength, CLIP_MIME,
} from '../src/waveboard/clipPost.ts'
import { CLIP_PREFS_DEFAULT, CLIP_PREFS_ECHO, parseClipPrefs } from '../src/waveboard/clipPrefs.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const OGG = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3])
const MP4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const clip = { kind: 'audio' as const, video: 'jNQXAC9IVRw', begin: 3, end: 7.25 }

console.log('1. the event a clip makes')
{
  const c = clipContent({ clip, contentUri: 'mxc://41chan.net/abc', encrypted: null, size: 53099 })
  const info = c.info as Record<string, unknown>
  check('m.audio with url, no file', c.msgtype === 'm.audio' && c.url === 'mxc://41chan.net/abc' && !('file' in c), c)
  check('reference: integers, an id, never a URL', JSON.stringify(c['net.41chan.clip']) === JSON.stringify({ provider: 'youtube', video_id: 'jNQXAC9IVRw', start_ms: 3000, end_ms: 7250 }))
  check('info: type, size, duration in whole ms', info.mimetype === 'audio/ogg' && info.size === 53099 && info.duration === 4250)
  check('no float anywhere in the content (G-bf04)', !/\d\.\d/.test(JSON.stringify(c)))
  check('body is the file name', c.body === 'clip-jNQXAC9IVRw-3000-7250.ogg' && clipFileName(clip) === c.body)
  const enc = { key: { kty: 'oct', key_ops: ['encrypt', 'decrypt'], alg: 'A256CTR', k: 'k', ext: true }, iv: 'iv', hashes: { sha256: 'h' }, v: 'v2' as const }
  const e = clipContent({ clip: { ...clip, kind: 'video', w: 320.4, h: 240 }, contentUri: 'mxc://41chan.net/enc', encrypted: enc as never, size: 9 })
  check('encrypted: file carries the url, no plaintext url', !('url' in e) && (e.file as { url?: string }).url === 'mxc://41chan.net/enc', e)
  check('video: m.video, mp4, whole w and h', e.msgtype === 'm.video' && (e.info as Record<string, unknown>).mimetype === 'video/mp4' && (e.info as Record<string, unknown>).w === 320 && (e.info as Record<string, unknown>).h === 240)
  check('clipRef rounds to ms', clipRef({ video: 'abcdefghijk', begin: 1.0004, end: 2.9996 }).start_ms === 1000 && clipRef({ video: 'abcdefghijk', begin: 1, end: 2.9996 }).end_ms === 3000)
}

console.log('2. how a row reads it back')
{
  const c = clipContent({ clip, contentUri: 'mxc://41chan.net/abc', encrypted: null, size: 1 })
  const v = clipOf(c)
  check('round trip', !!v && v.kind === 'audio' && v.mxc === 'mxc://41chan.net/abc' && v.file === null && v.durationMs === 4250 && v.ref?.video_id === 'jNQXAC9IVRw', v)
  check('anyone\'s m.video without a reference still plays', clipOf({ msgtype: 'm.video', url: 'mxc://x/y', body: 'v.mp4' })?.ref === null)
  check('a reference with a URL for an id is dropped', clipOf({ ...c, 'net.41chan.clip': { provider: 'youtube', video_id: 'https://evil', start_ms: 0, end_ms: 1 } })?.ref === null)
  check('a float time drops the reference', clipOf({ ...c, 'net.41chan.clip': { provider: 'youtube', video_id: 'jNQXAC9IVRw', start_ms: 0.5, end_ms: 1000 } })?.ref === null)
  check('end before start drops it', clipOf({ ...c, 'net.41chan.clip': { provider: 'youtube', video_id: 'jNQXAC9IVRw', start_ms: 5, end_ms: 5 } })?.ref === null)
  check('not a clip kind -> null', clipOf({ msgtype: 'm.image', url: 'mxc://x/y' }) === null && clipOf({ msgtype: 'm.text', body: 'hi' }) === null)
  check('no media -> null', clipOf({ msgtype: 'm.audio', body: 'x' }) === null && clipOf({ msgtype: 'm.audio', url: 'https://x/y' }) === null)
  check('encrypted read', clipOf({ msgtype: 'm.audio', file: { url: 'mxc://x/e', v: 'v2' } })?.file?.url === 'mxc://x/e')
  check('length words', formatClipLength(4250) === '4 s' && formatClipLength(65000) === '1:05')
}

console.log('3. the engine-format check in place of the picture strip')
{
  check('Ogg as audio/ogg passes', engineClipRefusal(OGG, CLIP_MIME.audio) === null)
  check('MP4 as video/mp4 passes', engineClipRefusal(MP4, CLIP_MIME.video) === null)
  check('a PNG called audio is refused', engineClipRefusal(PNG, CLIP_MIME.audio) !== null)
  check('Ogg called video is refused', engineClipRefusal(OGG, CLIP_MIME.video) !== null)
  check('any other type is refused', engineClipRefusal(OGG, 'image/png') !== null)
  let refused: unknown = null
  try { await clearEngineClip(new File([PNG], 'x.ogg', { type: 'audio/ogg' })) } catch (e) { refused = e }
  check('clearEngineClip refuses with the poster\'s sentence', refused instanceof IdentityRefusal && /make the clip again/.test((refused as Error).message))
  const f = new File([OGG], 'c.ogg', { type: 'audio/ogg' })
  check('clearEngineClip passes the engine\'s file unchanged', (await clearEngineClip(f)).file === f)
}

console.log('4. the one send path, with and without the clip check')
{
  const bodies: Blob[] = []
  const sent: ReadyUpload[] = []
  const io = {
    async uploadContent(body: Blob) { bodies.push(body); return { content_uri: 'mxc://test/clip' } },
    async makeThumbnail() { return null },
  }
  const file = new File([OGG], 'c.ogg', { type: 'audio/ogg' })
  await sendAttachment({ id: 'c1', file, encrypt: false, stash: new Map(), io, clear: clearEngineClip, sendEvent: async (u) => { sent.push(u) } })
  check('a clip with the clip check uploads its own bytes and sends', bodies[0] === file && sent[0]?.contentUri === 'mxc://test/clip' && sent[0]?.size === OGG.length)
  let err: unknown = null
  try { await sendAttachment({ id: 'c2', file, encrypt: false, stash: new Map(), io, sendEvent: async () => {} }) } catch (e) { err = e }
  check('the same clip WITHOUT it is refused by the picture strip (control: the default is unchanged)',
    err instanceof AttachmentStageError && err.stage === 'prepare' && err.cause instanceof IdentityRefusal && bodies.length === 1)
  const bad = new File([PNG], 'c.ogg', { type: 'audio/ogg' })
  err = null
  try { await sendAttachment({ id: 'c3', file: bad, encrypt: true, stash: new Map(), io, clear: clearEngineClip, sendEvent: async () => {} }) } catch (e) { err = e }
  check('a non-engine file is refused before anything leaves, even encrypted', err instanceof AttachmentStageError && err.stage === 'prepare' && bodies.length === 1)
}

console.log('5. remembered settings')
{
  check('absent content reads as unreadable (echoSync then uses the default)', parseClipPrefs(undefined) === null && parseClipPrefs('x') === null)
  check('defaults are sound at 128/2500/720', CLIP_PREFS_DEFAULT.kind === 'audio' && CLIP_PREFS_DEFAULT.quality.audio_kbps === 128)
  const p = parseClipPrefs({ kind: 'video', quality: { audio_kbps: 999, video_kbps: 50, height: 361 } })
  check('clamped to the engine ranges; an unoffered height is the default', !!p && p.kind === 'video' && p.quality.audio_kbps === 256 && p.quality.video_kbps === 100 && p.quality.height === 720, p)
  check('an unknown kind reads as sound', parseClipPrefs({ kind: 'gif' })?.kind === 'audio')
  const content = CLIP_PREFS_ECHO.content({ kind: 'video', quality: { audio_kbps: 96, video_kbps: 1200, height: 480 } })
  check('content round-trips', JSON.stringify(parseClipPrefs(content)) === JSON.stringify({ kind: 'video', quality: { audio_kbps: 96, video_kbps: 1200, height: 480 } }))
  check('same() compares every field', CLIP_PREFS_ECHO.same(CLIP_PREFS_DEFAULT, { ...CLIP_PREFS_DEFAULT }) && !CLIP_PREFS_ECHO.same(CLIP_PREFS_DEFAULT, { ...CLIP_PREFS_DEFAULT, quality: { ...CLIP_PREFS_DEFAULT.quality, height: 480 } }))
  check('the event type is the client\'s namespace', CLIP_PREFS_ECHO.type === 'net.41chan.tc.waveboard_clip')
}

console.log('6. wiring')
{
  const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
  const composer = src('ui/Composer.tsx'), panel = src('waveboard/WaveboardPanel.tsx'), tab = src('waveboard/ClipsTab.tsx')
  const timeline = src('ui/Timeline.tsx'), player = src('ui/ClipPlayer.tsx')
  check('composer posts through sendAttachment with the clip check', /const postClip = async[\s\S]*?sendAttachment\(\{[\s\S]*?clear: clearEngineClip,[\s\S]*?clipContent\(/.test(composer))
  check('composer encrypts in an encrypted room and keeps the thread', /const postClip[\s\S]*?encrypt: room\.hasEncryptionStateEvent\(\)[\s\S]*?threadId \?\? null/.test(composer))
  check('a retried post resumes: the clip\'s own id', /const id = clip\.id/.test(composer))
  check('composer hands postClip to the panel, the panel to the tab', /onPostClip=\{postClip\}/.test(composer) && /<ClipsTab onPost=\{onPostClip\} \/>/.test(panel))
  check('the tab reads kind and quality from account data', /useClipPrefs\(client\)/.test(tab) && !/useState<ClipKind>/.test(tab))
  check('the tab offers a reset', /setPrefs\(\(\) => CLIP_PREFS_DEFAULT\)/.test(tab))
  const order = timeline.indexOf('} else if (clip) {')
  check('timeline plays a clip before any booru-reference drawing', order > 0 && order < timeline.indexOf('} else if (ref) {', order))
  check('both drawings render clips', (timeline.match(/clip: \(view\) => <ClipPlayer/g) || []).length === 2)
  const loadAt = player.indexOf('const load = async')
  check('the player fetches only when play is pressed', loadAt > 0 && player.indexOf('fetchMediaSrc(') > loadAt && player.indexOf('fetchEncryptedMediaSrc(') > loadAt && !/useEffect\([^)]*fetch/.test(player))
  check('no link to the source site', !/href=/.test(player))
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
