// A tag event (net.41chan.media.tags) is believed only when the bridge sent it
// as real room state, and its writer-chosen updated_at never dates it later
// than the server received it. The client keeps one tag store for every room,
// keyed by picture, so an event believed from anyone else would retag that
// picture everywhere it is shown. Made-up events only.
import { readFileSync } from 'node:fs'
import type { MatrixEvent } from 'matrix-js-sdk'
import { tagWriterTrusted, trustedTagJson, trustedTagStateKey } from '../src/client/tagTrust.ts'
import { BUR_SENDERS } from '../src/client/booruBur.ts'
import { MEDIA_TAGS_EVENT, parseTagContent } from '../src/client/mediaTags.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const BRIDGE = BUR_SENDERS[0]
const MXC = 'mxc://example.test/madeUpMediaId01'

// A fake event shaped like the SDK's: the wire view is what the server sent;
// getType/getStateKey answer from the decrypted payload when there is one.
function fake(o: {
  sender?: string
  wireType?: string
  wireStateKey?: string | undefined
  clearType?: string
  clearStateKey?: string
}): MatrixEvent {
  const wireType = o.wireType ?? MEDIA_TAGS_EVENT
  return {
    getSender: () => o.sender ?? BRIDGE,
    getWireType: () => wireType,
    getWireStateKey: () => o.wireStateKey,
    isState: () => o.wireStateKey !== undefined,
    getType: () => o.clearType ?? wireType,
    getStateKey: () => o.clearStateKey ?? o.wireStateKey,
  } as unknown as MatrixEvent
}

console.log('the sender list')
check('the bridge account is trusted', tagWriterTrusted(BRIDGE))
check('another account is not', !tagWriterTrusted('@someone:example.test'))
check('no sender is not', !tagWriterTrusted(undefined) && !tagWriterTrusted(''))
check('the list is the BUR list: one fact', BUR_SENDERS.length > 0 && BUR_SENDERS.every(tagWriterTrusted))

console.log('a live event')
check('the bridge, as state: its key', trustedTagStateKey(fake({ wireStateKey: MXC })) === MXC)
check('another sender, as state: refused', trustedTagStateKey(fake({ sender: '@someone:example.test', wireStateKey: MXC })) === null)
check(
  'an encrypted message claiming the tag type and a key: refused',
  trustedTagStateKey(fake({ wireType: 'm.room.encrypted', wireStateKey: undefined, clearType: MEDIA_TAGS_EVENT, clearStateKey: MXC })) === null,
)
check(
  'the bridge, but a message not state: refused',
  trustedTagStateKey(fake({ wireStateKey: undefined, clearStateKey: MXC })) === null,
)
check('another type from the bridge: refused', trustedTagStateKey(fake({ wireType: 'm.room.topic', wireStateKey: MXC })) === null)
check('an empty state key: refused', trustedTagStateKey(fake({ wireStateKey: '' })) === null)

console.log('an event read whole from the state endpoint')
const good = { type: MEDIA_TAGS_EVENT, sender: BRIDGE, state_key: MXC, origin_server_ts: 1000, content: { tags: ['a'] } }
const j = trustedTagJson(good)
check('the bridge: key, content and the server clock', j?.stateKey === MXC && j?.ts === 1000 && Array.isArray(j?.content.tags))
check('another sender: refused', trustedTagJson({ ...good, sender: '@someone:example.test' }) === null)
check('content alone (no sender to judge): refused', trustedTagJson({ tags: ['a'] }) === null)
check('another type: refused', trustedTagJson({ ...good, type: 'm.room.topic' }) === null)
check('no state key: refused', trustedTagJson({ ...good, state_key: undefined }) === null)
check('no server clock: refused', trustedTagJson({ ...good, origin_server_ts: undefined }) === null)
check('not an object: refused', trustedTagJson(null) === null && trustedTagJson('x') === null)

console.log('the clock')
const future = parseTagContent({ tags: ['a'], updated_at: 9_999_999_999_999 }, 'madeUpMediaId01', 1000)
check('a future updated_at is held to the arrival time', future?.ts === 1000, future?.ts)
const earlier = parseTagContent({ tags: ['a'], updated_at: 400 }, 'madeUpMediaId01', 1000)
check('an earlier updated_at stands (the booru edit time)', earlier?.ts === 400, earlier?.ts)
const none = parseTagContent({ tags: ['a'] }, 'madeUpMediaId01', 1000)
check('no updated_at: the arrival time', none?.ts === 1000, none?.ts)

console.log('every reader goes through the rule')
const hook = readFileSync(new URL('../src/client/useMediaTags.ts', import.meta.url), 'utf8')
const versions = readFileSync(new URL('../src/client/fileVersions.ts', import.meta.url), 'utf8')
const body = (src: string, start: string) => {
  const i = src.indexOf(start)
  return i < 0 ? '' : src.slice(i, src.indexOf('\n}\n', i))
}
const ingest = body(hook, 'function ingestEvent(')
check('ingestEvent asks trustedTagStateKey', /trustedTagStateKey\(ev\)/.test(ingest))
check('ingestEvent reads no payload type or key', !/getType\(\)|getStateKey\(\)/.test(ingest))
const fetch = body(hook, 'export function fetchTags(')
check('fetchTags asks for the whole event', /format:\s*'event'/.test(fetch))
check('fetchTags judges it with trustedTagJson', /trustedTagJson\(/.test(fetch))
check('fetchTags no longer reads content alone', !/getStateEvent[.(]/.test(fetch))
check('fetchTags dates a set by the server clock, not now', !/Date\.now\(\)/.test(fetch))
const take = body(versions, 'const take =')
check('fileVersions take() asks trustedTagStateKey', /trustedTagStateKey\(ev\)/.test(versions) && !/getStateKey\(\)/.test(versions))
check('fileVersions take() was found', take.length > 0)

if (failures) {
  console.log(`\n${failures} FAIL`)
  process.exit(1)
}
