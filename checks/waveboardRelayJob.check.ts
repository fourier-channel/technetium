// The page's half of a clip job (src/waveboard/relayJob.ts) against a fake
// engine socket and a fake extension: start goes first and carries an id,
// never a URL; every req and pot is answered through the extension with the
// same id; plan resolves, fail rejects with the engine's reason; ranges are
// fetched in order and concatenated per stream; the cut form is RELAY.md's.
//
// WHAT THIS CANNOT SEE: the real engine and a real browser socket (a live
// run proves those), and the Clips tab that will call this.
import { parseYouTubeId, sliceRefusal, planSlice, fetchPlanned, cutForm, type SocketLike, type Relay, type PlanFrame } from '../src/waveboard/relayJob.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

console.log('1. the id, never a URL')
check('watch link', parseYouTubeId('https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3') === 'jNQXAC9IVRw')
check('share link', parseYouTubeId('https://youtu.be/jNQXAC9IVRw?si=x') === 'jNQXAC9IVRw')
check('shorts', parseYouTubeId('https://youtube.com/shorts/jNQXAC9IVRw') === 'jNQXAC9IVRw')
check('mobile', parseYouTubeId('https://m.youtube.com/watch?v=jNQXAC9IVRw') === 'jNQXAC9IVRw')
check('bare id', parseYouTubeId(' jNQXAC9IVRw ') === 'jNQXAC9IVRw')
check('lookalike host refused', parseYouTubeId('https://youtube.com.evil.net/watch?v=jNQXAC9IVRw') === null)
check('playlist only refused', parseYouTubeId('https://www.youtube.com/playlist?list=PL123') === null)
check('bad id refused', parseYouTubeId('https://youtu.be/short') === null && parseYouTubeId('javascript:alert(1)') === null)

console.log('2. the slice')
check('ok slice', sliceRefusal(3.25, 9) === null)
check('backwards', sliceRefusal(9, 3) !== null)
check('negative', sliceRefusal(-1, 3) !== null)
check('over 60 s', sliceRefusal(0, 61) !== null)
check('NaN', sliceRefusal(NaN, 3) !== null)

function fakeSocket(script: (frame: Record<string, unknown>, s: FakeSocket) => void) {
  const s: FakeSocket = { sent: [], closed: false, onopen: null, onmessage: null, onclose: null, onerror: null,
    send(d: string) { const f = JSON.parse(d); s.sent.push(f); script(f, s) },
    close() { s.closed = true },
    push(f: Record<string, unknown>) { s.onmessage?.({ data: JSON.stringify(f) }) } }
  queueMicrotask(() => s.onopen?.({}))
  return s
}
type FakeSocket = SocketLike & { sent: Record<string, unknown>[], closed: boolean, push(f: Record<string, unknown>): void }

const asked: unknown[] = []
const relay: Relay = {
  req: async (f) => { asked.push(['req', f.id, f.url]); return { t: 'res', id: f.id, status: 200, headers: [], body: '' } },
  pot: async (f) => { asked.push(['pot', f.id]); return { t: 'pot_res', id: f.id, token: 'tok' } },
  range: async (url, a, b) => { asked.push(['range', url, a, b]); return new Uint8Array([a, b]) },
}
const PLAN: PlanFrame = { t: 'plan', job: 'J1', begin: 3.25, end: 9, streams: [
  { role: 'video', itag: 136, mime: 'video/mp4', url: 'https://rr1---sn-x.googlevideo.com/v', ranges: [[0, 1], [10, 11]] },
  { role: 'audio', itag: 140, mime: 'audio/mp4', url: 'https://rr1---sn-x.googlevideo.com/a', ranges: [[2, 3]] },
] }

console.log('3. a whole plan')
{
  let sock!: FakeSocket
  const stages: string[] = []
  const plan = await planSlice(() => (sock = fakeSocket((f, s) => {
    if (f.t === 'start') queueMicrotask(() => { s.push({ t: 'req', id: 1, method: 'GET', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', headers: {}, body: null }); s.push({ t: 'pot', id: 2, context: 'gvs', video_id: 'jNQXAC9IVRw', visitor_data: null }) })
    if (f.t === 'pot_res') queueMicrotask(() => s.push(PLAN))
  })), { video: 'jNQXAC9IVRw', begin: 3.25, end: 9, kind: 'video' }, relay, (p) => stages.push(p.stage))
  const start = sock.sent[0]
  check('start is first, v1, id only', start.t === 'start' && start.v === 1 && start.video === 'jNQXAC9IVRw' && !JSON.stringify(start).includes('http'), start)
  check('no cookies asked', start.cookies === false)
  check('req answered with its id', sock.sent.some((f) => f.t === 'res' && f.id === 1))
  check('pot answered with its id', sock.sent.some((f) => f.t === 'pot_res' && f.id === 2))
  check('plan resolves', plan.job === 'J1')
  check('socket closed after plan', sock.closed)
  check('progress: connecting then planning', stages[0] === 'connecting' && stages.includes('planning'))
}

console.log('4. fail and a dropped socket reject with words')
{
  let msg = ''
  try {
    await planSlice(() => fakeSocket((f, s) => { if (f.t === 'start') queueMicrotask(() => s.push({ t: 'fail', reason: 'the video is a live stream' })) }), { video: 'jNQXAC9IVRw', begin: 0, end: 5, kind: 'audio' }, relay)
  } catch (e) { msg = String((e as Error).message) }
  check('fail carries the engine reason', msg === 'the video is a live stream', msg)
  let msg2 = ''
  try {
    await planSlice(() => fakeSocket((f, s) => { if (f.t === 'start') queueMicrotask(() => s.onclose?.({ code: 1011, reason: 'over limit' })) }), { video: 'jNQXAC9IVRw', begin: 0, end: 5, kind: 'audio' }, relay)
  } catch (e) { msg2 = String((e as Error).message) }
  check('close before plan rejects', /closed the connection: over limit/.test(msg2), msg2)
}

console.log('5. ranges in order, one file per stream, and the cut form')
{
  asked.length = 0
  const streams = await fetchPlanned(PLAN, relay)
  check('ranges fetched in plan order', JSON.stringify(asked) === JSON.stringify([['range', PLAN.streams[0].url, 0, 1], ['range', PLAN.streams[0].url, 10, 11], ['range', PLAN.streams[1].url, 2, 3]]), asked)
  const v = new Uint8Array(await streams.get('video')!.arrayBuffer())
  check('video concatenated', JSON.stringify([...v]) === '[0,1,10,11]')
  check('mime kept', streams.get('audio')!.type === 'audio/mp4')
  const form = cutForm(PLAN, streams, 'audio')
  check('cut form fields', form.get('job') === 'J1' && form.get('kind') === 'audio' && form.get('begin') === '3.25' && form.get('end') === '9' && form.get('video') instanceof Blob && form.get('audio') instanceof Blob)
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
