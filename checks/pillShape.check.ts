// Every pressable pill in Tc wears ONE corner, the tag tile's (Developer
// 2026-12-13, board #1367: "update with the newer style that is more
// rectangular, but keep the border active"), read through --tc-pill-radius so
// it is one token, never a literal (the booru's gate refuses a literal 999px).
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`)
  if (!ok) {
    failures++
    if (detail !== undefined) console.log('       ', JSON.stringify(detail))
  }
}
const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const index = read('index.css')
const tags = read('mediatags.css')
const rule = (css: string, sel: string) => {
  // At the start of a line: '.tc-pill {' is also the tail of '.tc-head-pill {'.
  const i = css.indexOf(`\n${sel} {`)
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}

console.log('== the token')
check('--tc-pill-radius is the tag tile corner', /--tc-pill-radius: var\(--mod-tag-tile-radius\);/.test(index))

console.log('== the pills read it')
const css: Array<[string, string]> = [
  [index, '.tc-pill'], [index, '.tc-head-pill'], [index, '.tc-room-header-count'], [index, '.tc-chrome-btn'],
  [index, '.tc-booru-frame-signin'], [index, '.tc-blocklist-pill'], [index, '.tc-perm-flag'], [index, '.tc-picker-note'],
  [tags, '.mtags-expose'], [tags, '.mtags-chip'], [tags, '.mtags-add'], [tags, '.mtags-edit'],
]
for (const [src, sel] of css) {
  const r = rule(src, sel)
  check(`${sel} uses var(--tc-pill-radius)`, /border-radius: var\(--tc-pill-radius\)/.test(r), r.slice(0, 120))
}
for (const f of ['NavTree.tsx', 'AvatarPill.tsx', 'ProfileCard.tsx', 'DmList.tsx', 'RoomShieldBadge.tsx']) {
  const src = read(`ui/${f}`)
  check(`${f} has no stadium pill left`, !/borderRadius: 999,|border-radius: 999px/.test(src))
}

console.log(failures ? `\n${failures} FAILED` : '\npillShape: all ok')
if (failures) process.exit(1)
