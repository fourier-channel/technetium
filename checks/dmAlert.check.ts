// The Direct Messages button's alerts (Developer 2026-12-13, board #1373):
// Expand / Animate / Light, chosen by the person, running until the
// conversation is read. ui/dmStrip.ts dmAlert decides; index.css draws.
import { readFileSync } from 'node:fs'
import { dmAlert } from '../src/ui/dmStrip.ts'
import { DEFAULT_PREFS } from '../src/client/interfacePrefs.ts'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const both = { dmAnimate: true, dmLight: true }

console.log('== what runs')
check('nothing waiting: nothing, whatever is chosen', same(dmAlert(0, both, true), { jiggle: false, light: false, beat: false }))
check('waiting, both chosen: jiggle, lit and beating', same(dmAlert(2, both, true), { jiggle: true, light: true, beat: true }))
check('waiting, only Animate', same(dmAlert(1, { dmAnimate: true, dmLight: false }, true), { jiggle: true, light: false, beat: false }))
check('waiting, only Light', same(dmAlert(1, { dmAnimate: false, dmLight: true }, true), { jiggle: false, light: true, beat: true }))
check('reduced motion / animations off: no jiggle, the lamp lit and still',
  same(dmAlert(1, both, false), { jiggle: false, light: true, beat: false }))
check('defaults: Expand on (as before), Animate and Light off until chosen',
  DEFAULT_PREFS.dmExpand && !DEFAULT_PREFS.dmAnimate && !DEFAULT_PREFS.dmLight)

console.log('== the motion is canon\'s: tc-dm-jiggle is mod-hype-move, squeezed into a quarter')
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const formant = readFileSync(new URL('../src/formant-tokens.css', import.meta.url), 'utf8')
const frames = (src: string, name: string) => {
  const at = src.indexOf(`@keyframes ${name} {`)
  const body = src.slice(at, src.indexOf('\n}', at))
  return [...body.matchAll(/^\s+([\d%, ]+)\s*\{\s*transform:\s*([^;]+);/gm)].map((m) => ({
    stops: m[1].split(',').map((x) => parseFloat(x)),
    t: m[2].replace(/\s+/g, ' ').trim(),
  }))
}
const canon = frames(formant, 'mod-hype-move')
const ours = frames(css, 'tc-dm-jiggle')
check('canon has its eight stops', canon.length === 8, canon.length)
check('ours has the same transforms in the same order', canon.length === ours.length && canon.every((f, i) => f.t === ours[i].t),
  { canon: canon.map((f) => f.t), ours: ours.map((f) => f.t) })
check('each stop at a quarter of canon\'s', canon.every((f, i) => ours[i] && ours[i].stops[0] === f.stops[0] / 4))
check('and at rest from 25% to the end', ours.at(-1)?.stops.includes(100) === true)
check('the beat is four hype periods', /--tc-dm-alert-cycle: calc\(var\(--mod-hype-period\) \* 4\);/.test(css))

console.log('== the rules for an infinite animation')
const block = css.slice(css.lastIndexOf('/*', css.indexOf("The Direct Messages button's alerts")))
const glow = block.slice(block.indexOf('@keyframes tc-dm-glow'), block.indexOf('}\n', block.indexOf('@keyframes tc-dm-glow')) + 2)
check('the glow animates opacity only', /opacity/.test(glow) && !/transform|box-shadow|filter|background/.test(glow.replace(/@keyframes tc-dm-glow/, '')), glow)
check('the jiggle animates transform only', ours.length > 0 && !/opacity|box-shadow|filter/.test(block.slice(block.indexOf('@keyframes tc-dm-jiggle'), block.indexOf('@media', block.indexOf('@keyframes tc-dm-jiggle')))))
check('the orange is the palette\'s (--mod-active-fg), no literal colour', /var\(--mod-active-fg\)/.test(block) && !/#[0-9a-f]{3,6}\b|rgba?\(/i.test(block.slice(0, block.indexOf('@media')).replace(/\/\*[\s\S]*?\*\//g, '')))
check('reduced motion stops all three', /@media \(prefers-reduced-motion: reduce\) \{\s*\.tc-dm-head\[data-jiggle\],\s*\.tc-dm-head\[data-beat\]::after,\s*\.tc-dm-head\[data-beat\] \.tc-dm-lamp::after \{ animation: none; \}/.test(block))

console.log('== the button wears it')
const dl = readFileSync(new URL('../src/ui/DmList.tsx', import.meta.url), 'utf8')
check('data-jiggle / data-light / data-beat come from dmAlert',
  /const alert = dmAlert\(waitingIds\.length, io, animate\)/.test(dl) && /data-jiggle=\{alert\.jiggle \|\| undefined\}/.test(dl) && /data-beat=\{alert\.beat \|\| undefined\}/.test(dl))
check('the three choices are pills in the open section, written to account data',
  /\['dmExpand', 'Expand'/.test(dl) && /\['dmAnimate', 'Animate'/.test(dl) && /\['dmLight', 'Light'/.test(dl) && /updateIo\(\(p\) => \(\{ \.\.\.p, \[key\]: !p\[key\] \}\)\)/.test(dl))

console.log(failures ? `\n${failures} FAILED` : '\ndmAlert: all ok')
if (failures) process.exit(1)
