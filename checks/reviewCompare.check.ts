// The temporary look-and-choose comparisons (#1367 items 6 and 7,
// ui/reviewCompare.ts): on only when asked for, and only the listed values.
import { readFileSync } from 'node:fs'
import { CASE, FONT, pickCompare } from '../src/ui/reviewCompare.ts'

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

console.log('== ?font=')
check('?font=plex', pickCompare(FONT, '?font=plex', null) === 'plex')
check('?font=grotesk', pickCompare(FONT, '?font=grotesk', null) === 'grotesk')
check('anything else is off', pickCompare(FONT, '?font=comic', null) === null && pickCompare(FONT, '', null) === null)
check('the two do not read each other', pickCompare(FONT, '?case=upper', null) === null && pickCompare(CASE, '?font=plex', null) === null)
check('each keeps its own tab key', CASE.key !== FONT.key && CASE.attr !== FONT.attr)

console.log('== the stylesheet')
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
check('topics are never case-transformed', /:root\[data-tc-case\] :is\(\.tc-room-header-topic/.test(css))
check('plex names IBM Plex Sans for the chrome and Plex Mono for data',
  /:root\[data-tc-font='plex'\] \{[^}]*--tc-ui-font: 'IBM Plex Sans'[^}]*--mod-mono: 'IBM Plex Mono'/.test(css))
check('the shell takes the chrome face over App.tsx\'s inline sans-serif',
  /:root\[data-tc-font\] \.tc-screen \{ font-family: var\(--tc-ui-font\) !important; \}/.test(css))
check('message text and the text box keep today\'s face in both',
  /:root\[data-tc-font\] :is\(\.tc-row-body, \.tc-bubble, \.tc-composer-input\) \{ font-family: sans-serif !important; \}/.test(css))
const composer = readFileSync(new URL('../src/ui/Composer.tsx', import.meta.url), 'utf8')
check('(the !important is needed while the text box carries an inline font-family)', /fontFamily: 'inherit'/.test(composer))
const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
check('Plex is self-hosted from the bundle (fontsource), no other host',
  /import '@fontsource\/ibm-plex-sans\/400\.css'/.test(main) && /import '@fontsource\/ibm-plex-mono\/400\.css'/.test(main) && !/fonts\.googleapis/.test(main + css))
console.log(failures ? `\n${failures} FAILED` : '\nreviewCompare: all ok')
if (failures) process.exit(1)
