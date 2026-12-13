// Every control on the chat box is one height (Developer 2026-12-13, board
// #1367 item 1): the emoji and attach buttons are squares of --tc-composer-h,
// and the text box rests at it too. The text box needs min-height as well as
// height: Composer.tsx's autosize writes scrollHeight inline, and one line
// measures under the bar, so height alone leaves the box 2px short.
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const css = readFileSync(new URL('../src/composer.css', import.meta.url), 'utf8')
const tsx = readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')
const rule = (sel: string) => {
  const i = css.indexOf(`\n${sel} {`)
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}

console.log('== the buttons')
const btn = rule('.tc-composer-attach,\n.tc-composer-emoji')
check('attach and emoji are squares of --tc-composer-h',
  /height: var\(--tc-composer-h\)/.test(btn) && /width: var\(--tc-composer-h\)/.test(btn), btn.slice(0, 160))
check('the emoji button carries the class', /className="tc-composer-emoji"/.test(tsx))

console.log('== the text box')
const input = rule('.tc-composer-input')
check('rests at --tc-composer-h', /\n\s*height: var\(--tc-composer-h\)/.test(input), input.slice(0, 160))
check('min-height holds it there against the autosize', /min-height: var\(--tc-composer-h\)/.test(input), input.slice(0, 160))
check('the autosize still writes scrollHeight (what min-height guards against)', /el\.style\.height = Math\.min\(el\.scrollHeight, max\)/.test(tsx))

console.log(failures ? `\n${failures} FAILED` : '\ncomposerHeight: all ok')
if (failures) process.exit(1)
