// The tag pill redesign (Developer, 2026-12-06; mockups fourier-basis
// docs/design/mockups/tag-pills-soft-tiles.png and -compact-outline.png): the
// tile's shape in mediatags.css, the border as a remembered view setting
// (src/ui/tagPillEcho.ts), and the wiring from account data to the stylesheet.
//
// WHAT THIS CANNOT SEE: how the pills look (tools/visual/tagline.html renders
// both variants), or the setting saved to a live account and read back.
import { readFileSync } from 'node:fs'
import { TAG_PILL_ECHO, TAG_PILL_EVENT, TAG_BORDER_ATTR } from '../src/ui/tagPillEcho.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}
const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const css = read('src/mediatags.css')
const rule = (sel: string) => {
  const i = css.indexOf('\n' + sel + ' {')
  return i < 0 ? '' : css.slice(i, css.indexOf('}', i))
}

console.log('1. the tile')
{
  const pill = rule('.mod-pill')
  check('22px tall, border box', /\n\s*height:\s*22px;/.test(pill) && /box-sizing:\s*border-box/.test(pill), pill)
  check('4px corners', /border-radius:\s*4px;/.test(pill))
  check('13px bold', /font-size:\s*13px;/.test(pill) && /font-weight:\s*700;/.test(pill))
  check('6px to the text: a 1px edge and 5px inside it', /padding:\s*0 5px;/.test(pill) && /border:\s*1px solid transparent;/.test(pill))
  check('the text fits the tile: 20px line inside the 1px edges', /line-height:\s*20px;/.test(pill))
  check('the dot still leads the name', /<i className=\{'mod-pill-dot'[\s\S]{0,400}<span className="mod-pill-name">/.test(read('src/ui/MediaTags.tsx')))
  check('4px between pills and rows', /\.mtags-foot \{[^}]*gap:\s*4px;/.test(css))
  const bubble = rule('.mtags-bubble')
  check('the line under a picture holds the 22px tile (1.375rem)', /\n\s*height:\s*1\.375rem;/.test(bubble), bubble)
}

console.log('2. soft tiles by default, the outline as a setting')
{
  for (const cat of ['artist', 'copyright', 'character', 'general', 'meta']) {
    const base = rule('.mod-pill--cat-' + cat)
    check(`${cat}: its fill stays, no edge colour by default`, /background:/.test(base) && !/border-color/.test(base), base)
    check(`${cat}: the edge comes on with the setting`,
      css.includes(`:where(:root[data-tc-tag-border='on']) .mod-pill--cat-${cat} { border-color: color-mix(in srgb, var(--mod-tag-${cat}-fg) 30%, transparent); }`))
  }
  check('3px corners with the outline', css.includes(":where(:root[data-tc-tag-border='on']) .mod-pill { border-radius: 3px; }"))
  // No forced reflow: nothing the setting changes may touch geometry.
  const on = css.split('\n').filter((l) => l.includes("data-tc-tag-border='on'"))
  check('the setting changes only edge colour and corners, never size',
    on.length === 6 && on.every((l) => !/(width|height|padding|margin|font|border:|gap)/.test(l.replace(/border-(color|radius)/g, ''))), on)
  check('the setting is :where()-wrapped, so hover rules still win the edge',
    on.every((l) => l.startsWith(":where(:root[data-tc-tag-border='on'])")))
  check('the lamps are untouched: no lamp rule under the setting', !on.some((l) => /dot/.test(l)))
}

console.log('3. remembered in account data')
{
  check('the client namespace', TAG_PILL_EVENT === 'net.41chan.tc.tag_pills' && TAG_PILL_ECHO.type === TAG_PILL_EVENT)
  check('nothing stored is soft tiles', TAG_PILL_ECHO.empty === false)
  check('border: true reads on', TAG_PILL_ECHO.parse({ border: true }) === true)
  check('anything else in an object reads off', TAG_PILL_ECHO.parse({ border: 'yes' }) === false && TAG_PILL_ECHO.parse({}) === false)
  check('a stored non-object is refused for echoSync to report', TAG_PILL_ECHO.parse('x') === null && TAG_PILL_ECHO.parse(null) === null)
  check('it writes what it reads', TAG_PILL_ECHO.parse(TAG_PILL_ECHO.content(true)) === true && TAG_PILL_ECHO.parse(TAG_PILL_ECHO.content(false)) === false)
}

console.log('4. wiring')
{
  const hook = read('src/ui/tagPillBorder.ts')
  check('the root attribute is the one the stylesheet reads', TAG_BORDER_ATTR === 'tcTagBorder' && /data\[TAG_BORDER_ATTR\] = 'on'/.test(hook) && /delete data\[TAG_BORDER_ATTR\]/.test(hook))
  check('App mounts it beside the interface vars', /<InterfaceVars client=\{client\} \/>\}\n\s*\{client && <TagPillBorderVar client=\{client\} \/>\}/.test(read('src/App.tsx')))
  const io = read('src/ui/InterfaceOptions.tsx')
  check('Interface Options offers the toggle, outside the reset-all prefs', /useTagPillBorder\(client\)/.test(io) && /checked=\{tagBorder\}/.test(io) && /setTagBorder\(e\.target\.checked\)/.test(io))
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
