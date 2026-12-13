// The temporary all-caps / all-lowercase comparison (#1367 item 7,
// ui/caseCompare.ts): on only when asked for, and only the two values.
import { readFileSync } from 'node:fs'
import { caseCompare } from '../src/ui/caseCompare.ts'

let failures = 0
function check(name: string, ok: boolean) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) failures++
}
check('no parameter, nothing kept: off', caseCompare('', null) === null)
check('?case=upper', caseCompare('?case=upper', null) === 'upper')
check('?case=lower', caseCompare('?case=lower', null) === 'lower')
check('anything else is off', caseCompare('?case=title', null) === null && caseCompare('?case=', 'x') === null)
check('kept for the tab when the URL has none', caseCompare('', 'lower') === 'lower')
check('the URL wins over what was kept', caseCompare('?case=upper', 'lower') === 'upper')
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
check('topics are never transformed', /:root\[data-tc-case\] :is\(\.tc-room-header-topic/.test(css))
console.log(failures ? `\n${failures} FAILED` : '\ncaseCompare: all ok')
if (failures) process.exit(1)
