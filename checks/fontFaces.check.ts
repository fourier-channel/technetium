// One face (Developer 2026-12-13, board #1373: "Go with Plex for
// everything"). IBM Plex Sans for the chrome and message text, Plex Mono the
// only mono, both read through formant's tokens (--mod-face, --mod-face-data),
// self-hosted from the bundle. Space Grotesk and Inter survive only as name
// faces a person chose for their look.
import { readFileSync, readdirSync } from 'node:fs'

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
const index = read('index.css')

console.log('== the tokens')
check('--tc-ui-font is formant\'s --mod-face', /--tc-ui-font: var\(--mod-face\);/.test(index))
check('--sans and --heading are --mod-face', /--sans: var\(--mod-face\);/.test(index) && /--heading: var\(--mod-face\);/.test(index))
check('Compound\'s two font tokens point at Plex',
  /--cpd-font-family-sans: var\(--mod-face\);/.test(index) && /--cpd-font-family-mono: var\(--mod-face-data\);/.test(index))
const formant = read('formant-tokens.css')
check('formant still names Plex for both', /--mod-face:\s+"IBM Plex Sans"/.test(formant) && /--mod-face-data:\s+"IBM Plex Mono"/.test(formant))

console.log('== one mono: no other mono token is read or defined')
const strays = files.flatMap((f) => {
  const s = read(f)
  return [...s.matchAll(/var\(--(?:mono|tc-mono|mod-mono)\b|--(?:mono|tc-mono):|cpd-font-family-mono,/g)].map((m) => `${f}: ${m[0]}`)
})
check('none', strays.length === 0, strays)

console.log('== no other face named, outside the look\'s name faces')
const named = files.flatMap((f) => read(f).split('\n')
  .filter((l) => /Inconsolata|'Inter'|"Inter"|Space Grotesk/.test(l))
  .filter((l) => !/^\[data-name-font='(grotesk|inter)'\]/.test(l))
  .filter((l) => !(f === 'client/look.ts' && /\{ id: '(grotesk|inter)', label:/.test(l)))
  .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
  .map((l) => `${f}: ${l.trim()}`))
check('none', named.length === 0, named)

console.log('== the shell and message text inherit it')
check('the app shell takes --tc-ui-font, not a literal sans-serif',
  /className="tc-screen" style=\{\{[^}]*fontFamily: 'var\(--tc-ui-font\)'/.test(read('App.tsx')))
check('no inline sans-serif is left on the shell', !/fontFamily: 'sans-serif'/.test(read('App.tsx')))

check('form controls inherit the family (and only the family)', /:where\(button, input, select, textarea\) \{ font-family: inherit; \}/.test(index))

console.log('== the files: self-hosted from the bundle, Plex in, Inconsolata out')
const main = read('main.tsx')
for (const w of ['400', '400-italic', '500', '600', '700']) check(`Plex Sans ${w}`, main.includes(`import '@fontsource/ibm-plex-sans/${w}.css'`))
for (const w of ['400', '500', '600']) check(`Plex Mono ${w}`, main.includes(`import '@fontsource/ibm-plex-mono/${w}.css'`))
check('Inconsolata is not loaded', !/@fontsource\/inconsolata/.test(main))
check('no font host', !files.some((f) => /fonts\.googleapis|fonts\.gstatic/.test(read(f))))

console.log(failures ? `\n${failures} FAILED` : '\nfontFaces: all ok')
if (failures) process.exit(1)
