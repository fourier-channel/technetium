// The UI is lowercase (Developer 2026-12-13, board #1374). The chrome's own
// words are drawn in lower case; what people chose or wrote keeps its case.
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const src = new URL('../src/', import.meta.url)
const read = (p: string) => readFileSync(new URL(p, src), 'utf8')
const files: string[] = []
const walk = (dir: string) => {
  for (const e of readdirSync(new URL(dir, src), { withFileTypes: true })) {
    const rel = dir + e.name
    if (e.isDirectory()) walk(rel + '/')
    else if (/\.(css|tsx?)$/.test(e.name) && e.name !== 'formant-tokens.css') files.push(rel)
  }
}
walk('')
const css = read('index.css')
const at = css.indexOf('THE UI IS LOWERCASE')
const block = at < 0 ? '' : css.slice(at, css.indexOf('/* ----', at + 30))

console.log('== the chrome is lowercase')
check('the rule is there and lowercases', /text-transform: lowercase;/.test(block))
for (const sel of ['.tc-head-pill', '.tc-dm-head', '.tc-composer-send', '.tc-settings-head', '.tc-settings-tabs', '.tc-ix-menu-item'])
  check(`${sel} is named`, block.includes(sel))
const upper = files.flatMap((f) => read(f).split('\n').filter((l) => /text-transform:\s*uppercase|textTransform:\s*'uppercase'/.test(l)).map((l) => `${f}: ${l.trim()}`))
check('nothing is drawn in capitals by a transform', upper.length === 0, upper)

console.log('== what people chose keeps its case')
for (const sel of ['.tc-room-header-name', '.tc-room-header-topic', '.tc-titlebar-name', '.tc-me-name', '.tc-scroll', '.tc-row-body', '.tc-bubble', '.tc-composer-input', '.mtags-chip', '.tc-blocklist-pill'])
  check(`${sel} is not in the rule`, !block.includes(sel + ',') && !block.includes(sel + ')') && !block.includes(sel + ' '))

console.log('== the review aid is gone')
check('no ?case= code left', !existsSync(new URL('ui/reviewCompare.ts', src)) && !/data-tc-case|reviewCompare/.test(css + read('main.tsx')))

console.log(failures ? `\n${failures} FAILED` : '\nuiCase: all ok')
if (failures) process.exit(1)
