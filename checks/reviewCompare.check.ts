// The temporary look-and-choose comparison (#1367 item 7,
// ui/reviewCompare.ts): on only when asked for, and only the listed values.
import { readFileSync } from 'node:fs'
import { CASE, pickCompare } from '../src/ui/reviewCompare.ts'

let failures = 0
function check(name: string, ok: boolean) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) failures++
}
console.log('== ?case=')
check('no parameter, nothing kept: off', pickCompare(CASE, '', null) === null)
check('?case=upper', pickCompare(CASE, '?case=upper', null) === 'upper')
check('?case=lower', pickCompare(CASE, '?case=lower', null) === 'lower')
check('anything else is off', pickCompare(CASE, '?case=title', null) === null && pickCompare(CASE, '?case=', 'x') === null)
check('kept for the tab when the URL has none', pickCompare(CASE, '', 'lower') === 'lower')
check('the URL wins over what was kept', pickCompare(CASE, '?case=upper', 'lower') === 'upper')

console.log('== the stylesheet')
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
check('topics are never case-transformed', /:root\[data-tc-case\] :is\(\.tc-room-header-topic/.test(css))
console.log(failures ? `\n${failures} FAILED` : '\nreviewCompare: all ok')
if (failures) process.exit(1)
