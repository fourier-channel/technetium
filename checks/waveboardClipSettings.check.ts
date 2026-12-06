// The Clips tab's settings (src/waveboard/clipSettings.ts): the size estimate
// errs high and refuses above the upload limit, the quality is clamped to the
// engine's ranges, times parse as people type them, and the two routes are
// on the configured origin. Plus the tab's wiring, by source.
//
// WHAT THIS CANNOT SEE: the tab in a browser with the extension (a live run).
import { readFileSync } from 'node:fs'
import {
  estimateBytes, sizeRefusal, clampQuality, parseTime, relayUrl, cutUrl, MAX_CLIP_BYTES, QUALITY_DEFAULT,
} from '../src/waveboard/clipSettings.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('1. the estimate')
check('60 s of 128 kbps audio is about 1 MB', Math.abs(estimateBytes('audio', 60, QUALITY_DEFAULT) - 998400) < 2000, estimateBytes('audio', 60, QUALITY_DEFAULT))
check('errs high: never below the raw bitrate', estimateBytes('video', 10, QUALITY_DEFAULT) >= (2628 * 1000 * 10) / 8)
check('video counts both streams', estimateBytes('video', 10, QUALITY_DEFAULT) > estimateBytes('audio', 10, QUALITY_DEFAULT))
check('zero length is zero', estimateBytes('audio', 0, QUALITY_DEFAULT) === 0 && estimateBytes('audio', -3, QUALITY_DEFAULT) === 0)
check('60 s at max video quality is refused', sizeRefusal('video', 60, clampQuality({ video_kbps: 8000, audio_kbps: 256 })) !== null)
check('60 s at default video fits', sizeRefusal('video', 60, QUALITY_DEFAULT) === null)
check('the refusal names the limit', /50\.0 MB/.test(sizeRefusal('video', 60, clampQuality({ video_kbps: 8000 })) ?? ''))
check('limit is 50 MiB', MAX_CLIP_BYTES === 50 * 1024 * 1024)

console.log('2. quality clamped to the engine ranges')
const c = clampQuality({ audio_kbps: 9999, video_kbps: 1, height: 2000 })
check('clamped', c.audio_kbps === 256 && c.video_kbps === 100 && c.height === 720, c)
check('NaN falls back to default', clampQuality({ audio_kbps: NaN }).audio_kbps === 128)

console.log('3. times')
check('seconds', parseTime('83.5') === 83.5)
check('m:ss', parseTime('1:23.5') === 83.5)
check('h:mm:ss', parseTime('1:02:03') === 3723)
check('0:07', parseTime('0:07') === 7)
check('bad seconds field', parseTime('1:75') === null)
check('junk', parseTime('abc') === null && parseTime('') === null && parseTime('-3') === null && parseTime('1::2') === null)

console.log('4. routes')
check('relay is wss on the origin', relayUrl('https://mxc.example') === 'wss://mxc.example/waveboard/relay')
check('cut on the origin', cutUrl('https://mxc.example/') === 'https://mxc.example/waveboard/cut')
check('default origin is the gated media host', relayUrl() === 'wss://mxc.41chan.net/waveboard/relay')

console.log('5. wiring')
const tab = readFileSync(new URL('../src/waveboard/ClipsTab.tsx', import.meta.url), 'utf8')
const panel = readFileSync(new URL('../src/waveboard/WaveboardPanel.tsx', import.meta.url), 'utf8')
check('panel mounts the Clips tab', /tab === 'clips' && <ClipsTab onPost=\{onPostClip\} \/>/.test(panel))
check('the cut carries the Bearer', /Authorization: `Bearer \$\{token\}`/.test(tab))
check('the session cookie is ensured before the socket', tab.indexOf('ensureBooruSession(token)') > 0 && tab.indexOf('ensureBooruSession(token)') < tab.indexOf('planSlice('))
check('every YouTube fetch goes through the extension', /planSlice\([\s\S]*?\}, extensionRelay, onProgress\)/.test(tab) && /fetchPlanned\(plan, extensionRelay/.test(tab) && !/fetch\(['"`]https:\/\/[a-z.]*youtube/.test(tab))
check('no extension: says so, offers nothing', /hasExt === false/.test(tab))

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
