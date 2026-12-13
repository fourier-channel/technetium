// The Direct Messages section's shape. Developer 2026-12-13, board #1373: "Make
// sure the DM panel gets the pill makeover" -- the tag tile's corner every
// pill wears (--tc-pill-radius), with its 1px border. This replaces the
// 2026-10-05 ruling that made it a stadium shut and a rounded rectangle open:
// with a 4px corner it is the same shape shut and open, and the corner can
// never cut into the faces, which was the stadium's problem. The value lives
// in index.css and is used in DmList.tsx; this reads both (D-tc01).
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const css = read('src/index.css')
const nav = read('src/ui/DmList.tsx')

const head = /--tc-dm-head-h:\s*(\d+)px;/.exec(css)
check('the header height is defined once, in pixels', !!head && css.match(/--tc-dm-head-h:/g)?.length === 1, head?.[0])
check('the stadium radius is gone, not left standing', !/--tc-dm-radius/.test(css) && !/--tc-dm-radius/.test(nav))

const sectionAt = nav.indexOf('Direct Messages: a top pill')
const section = nav.slice(sectionAt, nav.indexOf('</button>', sectionAt))
check('the section takes the pill\'s corner', /borderRadius: 'var\(--tc-pill-radius\)'/.test(section), section.slice(0, 300))
check('with the pill\'s 1px line', /border: '1px solid var\(--tc-pill-line\)'/.test(section))
check('the header row is that fixed height, border-box, no vertical padding to add to it',
  /boxSizing: 'border-box',\s*\n\s*height: 'var\(--tc-dm-head-h\)',\s*\n\s*padding: '0 10px'/.test(section))
check('the filter is a pill too', /className="tc-head-pill tc-dm-filter"/.test(nav))

if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\ndm shape: all checks passed')
