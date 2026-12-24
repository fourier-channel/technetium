// Log out appears once, where it stays (#3691). In Firefox at 1366x682 the
// button moved 66 px and then 339 px in its first 0.43 s on screen, as the
// booru and Encryption sections above it finished reading, and a click aimed
// at it landed on whatever slid under it. The rule is ui/logOutSettle.ts; the
// wiring that feeds it is held here by reading the source, since the
// components themselves cannot load without a DOM.
import { readFileSync } from 'node:fs'
import { LOG_OUT_WAIT_CAP_MS, logOutShown } from '../src/ui/logOutSettle.ts'

let failures = 0
function check(name: string, ok: boolean) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) failures++
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

console.log('== the rule')
for (const booruRead of [false, true]) {
  for (const encryptionRead of [false, true]) {
    for (const capped of [false, true]) {
      const want = capped || (booruRead && encryptionRead)
      check(`booru ${booruRead}, encryption ${encryptionRead}, capped ${capped} -> ${want ? 'shown' : 'withheld'}`,
        logOutShown({ booruRead, encryptionRead, capped }) === want)
    }
  }
}
check('the cap is a few seconds: long enough for both reads, never a wait without end',
  LOG_OUT_WAIT_CAP_MS >= 1_000 && LOG_OUT_WAIT_CAP_MS <= 5_000)

console.log('== the wiring')
const ms = read('src/ui/ManageSession.tsx')
const enc = read('src/ui/EncryptionOptions.tsx')
check('the dropdown decides with logOutShown', /const shown = logOutShown\(\{ booruRead, encryptionRead, capped \}\)/.test(ms))
check('the cap starts when the dropdown opens', /setTimeout\(\(\) => setCapped\(true\), LOG_OUT_WAIT_CAP_MS\)/.test(ms))
check('the cap timer is cleared on close', /return \(\) => clearTimeout\(t\)/.test(ms))
check('the booru section reports its read', /<TokenLives onBooruRead=\{setBooruRead\} \/>/.test(ms))
check('the booru read is reported after its answer lands', /setBooru\(r\)\s*\n\s*onBooruRead\(true\)/.test(ms))
check('the encryption section reports its read', /<EncryptionOptions onRead=\{setEncryptionRead\} \/>/.test(ms))
check('EncryptionOptions tells its read from a microtask', /if \(read && onRead\) queueMicrotask\(\(\) => onRead\(true\)\)/.test(enc))
// Hidden, not removed: the foot keeps its height, and Playwright (and a
// person) cannot reach a visibility:hidden button.
const btn = ms.slice(ms.indexOf('<div className="tc-manage-session-foot">'), ms.indexOf('Log out\n'))
check('Log out is withheld by visibility, not unmounted', /style=\{shown \? undefined : \{ visibility: 'hidden' \}\}/.test(btn))
check('a withheld Log out takes no click', /disabled=\{!shown\}/.test(btn))
check('Log out is the last thing in the dropdown', ms.indexOf('<EncryptionOptions') < ms.indexOf('<div className="tc-manage-session-foot">'))

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nlog-out settle: all checks passed')
