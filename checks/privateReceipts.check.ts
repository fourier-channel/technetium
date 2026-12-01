// Checks that every read receipt Technetium sends is PRIVATE (E2EE_EVERYWHERE
// sections 10 and 11, P0, 2026-12-01: "Technetium sends m.read.private. The
// server still sees when, not to others").
//
// Read from source: the send needs a live client, and the property is about
// WHICH call sites exist, which is what a second implementation would break.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const root = new URL('../', import.meta.url).pathname
const read = (p: string) => readFileSync(join(root, p), 'utf8')
function walk(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((n) => {
    const rel = dir + '/' + n
    return statSync(join(root, rel)).isDirectory() ? walk(rel) : /\.(ts|tsx)$/.test(n) ? [rel] : []
  })
}
const files = walk('src').map((f) => ({ f, s: read(f) }))
const where = (re: RegExp) => files.filter(({ s }) => re.test(s)).map(({ f }) => f)

console.log('== the SDK names the private receipt as the spec does')
check('ReceiptType.ReadPrivate is "m.read.private"',
  /ReadPrivate = "m\.read\.private"/.test(read('node_modules/matrix-js-sdk/lib/@types/read_receipts.d.ts')))

console.log('\n== one send, and it is private')
{
  const sends = files.flatMap(({ f, s }) => (s.match(/\.sendReadReceipt\(/g) ?? []).map(() => f))
  check('exactly one sendReadReceipt call in src, in client/receipts.ts', sends.length === 1 && sends[0] === 'src/client/receipts.ts', sends)
  const receipts = read('src/client/receipts.ts')
  check('it sends ReceiptType.ReadPrivate, unthreaded',
    /return client\.sendReadReceipt\(target, ReceiptType\.ReadPrivate, true\)/.test(receipts))
  check('no other receipt route is used anywhere (sendReceipt, setRoomReadMarkers)',
    where(/\.sendReceipt\(|\.setRoomReadMarkers\(/).length === 0, where(/\.sendReceipt\(|\.setRoomReadMarkers\(/))
  check('no public receipt type is named anywhere', where(/ReceiptType\.Read\b(?!Private)|['"]m\.read['"]/).length === 0,
    where(/ReceiptType\.Read\b(?!Private)|['"]m\.read['"]/))
}

console.log('\n== both readers go through it')
check('opening a room marks it read privately (useReadMarker)',
  /void sendPrivateReadReceipt\(client, target\)/.test(read('src/client/useReadMarker.ts')))
check('"Mark as read" does too (markRoomRead)',
  /await sendPrivateReadReceipt\(client, target\)/.test(read('src/client/receipts.ts')))
check('and a failed send is still reported, not swallowed (G-tc05)',
  /sendPrivateReadReceipt\(client, target\)\n(\s*\/\/.*\n)*\s*\.catch\(\(err\) => reportIgnored\('read receipt: send', err\)\)/.test(read('src/client/useReadMarker.ts')))

if (failures) { console.log(`\n${failures} FAILED`); process.exit(1) }
console.log('\nprivate receipts: all ok')
