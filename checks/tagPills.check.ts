// The tag pill redesign (Developer, 2026-12-06; mockups fourier-basis
// docs/design/mockups/tag-pills-soft-tiles.png and -compact-outline.png): the
// tile's shape in canon's tokens and mediatags.css reading them, the border as a remembered view setting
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

const tokens = read('src/formant-tokens.css')
const token = (name: string) => {
  const m = tokens.match(new RegExp('\\n\\s*' + name.replace(/-/g, '\\-') + ':\\s*([^;]+);'))
  return m ? m[1].trim() : ''
}

console.log('1. canon holds the tile (formant tokens.css, hydrated)')
{
  const want: Record<string, string> = {
    '--mod-tag-tile-h': '22px', '--mod-tag-tile-edge': '1px', '--mod-tag-tile-pad-x': '5px',
    '--mod-tag-tile-radius': '4px', '--mod-tag-tile-radius-outline': '3px',
    '--mod-tag-tile-font-size': '13px', '--mod-tag-tile-font-weight': '700', '--mod-tag-tile-gap': '4px',
    '--mod-tag-tile-fill-mix': '12%', '--mod-tag-tile-edge-mix': '30%',
  }
  for (const [name, v] of Object.entries(want)) check(`${name} is ${v}`, token(name) === v, token(name))
  check('6px from the outer edge to the text: edge plus inside', parseFloat(token('--mod-tag-tile-edge')) + parseFloat(token('--mod-tag-tile-pad-x')) === 6)
}

console.log('2. the pill reads the tokens, never its own numbers')
{
  const pill = rule('.mod-pill')
  check('height from the token, border box', /\n\s*height:\s*var\(--mod-tag-tile-h\);/.test(pill) && /box-sizing:\s*border-box/.test(pill), pill)
  check('corners, type, padding and edge from the tokens',
    /border-radius:\s*var\(--mod-tag-tile-radius\);/.test(pill) && /font-size:\s*var\(--mod-tag-tile-font-size\);/.test(pill)
    && /font-weight:\s*var\(--mod-tag-tile-font-weight\);/.test(pill) && /padding:\s*0 var\(--mod-tag-tile-pad-x\);/.test(pill)
    && /border:\s*var\(--mod-tag-tile-edge\) solid transparent;/.test(pill), pill)
  check('the text line fills the tile inside its edges', /line-height:\s*calc\(var\(--mod-tag-tile-h\) - 2 \* var\(--mod-tag-tile-edge\)\);/.test(pill))
  // The dot-to-text gap is the one px left: inside the tile, not its size, and
  // the booru draws its own dot. Anything else in px would be a second source.
  check('no other px size in the pill rule', !/:\s*\d+px/.test(pill.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*gap:\s*5px;/, '')), pill)
  check('the dot still leads the name', /<i className=\{'mod-pill-dot'[\s\S]{0,400}<span className="mod-pill-name">/.test(read('src/ui/MediaTags.tsx')))
  check('the tile gap between pills and rows', /\.mtags-foot \{[^}]*gap:\s*var\(--mod-tag-tile-gap\);/.test(css))
  const bubble = rule('.mtags-bubble')
  const rem = parseFloat((bubble.match(/\n\s*height:\s*([\d.]+)rem;/) || [])[1] ?? 'NaN')
  check('the line under a picture is exactly one tile tall (D-tc01: rem here, px in canon)', rem * 16 === parseFloat(token('--mod-tag-tile-h')), { rem, tile: token('--mod-tag-tile-h') })
}

console.log('3. soft tiles by default, the outline as a setting')
{
  for (const cat of ['artist', 'copyright', 'character', 'general', 'meta']) {
    const base = rule('.mod-pill--cat-' + cat)
    check(`${cat}: its fill at the tile mix, no edge colour by default`,
      base.includes(`var(--mod-tag-${cat}-fg) var(--mod-tag-tile-fill-mix), var(--mod-surface)`) && !/border-color/.test(base), base)
    check(`${cat}: the edge comes on with the setting`,
      css.includes(`:where(:root[data-tc-tag-border='on']) .mod-pill--cat-${cat} { border-color: color-mix(in srgb, var(--mod-tag-${cat}-fg) var(--mod-tag-tile-edge-mix), transparent); }`))
  }
  check('the outline corners with the setting', css.includes(":where(:root[data-tc-tag-border='on']) .mod-pill { border-radius: var(--mod-tag-tile-radius-outline); }"))
  // No forced reflow: nothing the setting changes may touch geometry.
  const on = css.split('\n').filter((l) => l.includes("data-tc-tag-border='on'"))
  check('the setting changes only edge colour and corners, never size',
    on.length === 6 && on.every((l) => !/(width|height|padding|margin|font|border:|gap)/.test(l.replace(/border-(color|radius)/g, '').replace(/--mod-tag-tile-[a-z-]+/g, ''))), on)
  check('the setting is :where()-wrapped, so hover rules still win the edge',
    on.every((l) => l.startsWith(":where(:root[data-tc-tag-border='on'])")))
  check('the lamps are untouched: no lamp rule under the setting', !on.some((l) => /dot/.test(l)))
}

console.log('4. remembered in account data')
{
  check('the client namespace', TAG_PILL_EVENT === 'net.41chan.tc.tag_pills' && TAG_PILL_ECHO.type === TAG_PILL_EVENT)
  check('nothing stored is soft tiles', TAG_PILL_ECHO.empty === false)
  check('border: true reads on', TAG_PILL_ECHO.parse({ border: true }) === true)
  check('anything else in an object reads off', TAG_PILL_ECHO.parse({ border: 'yes' }) === false && TAG_PILL_ECHO.parse({}) === false)
  check('a stored non-object is refused for echoSync to report', TAG_PILL_ECHO.parse('x') === null && TAG_PILL_ECHO.parse(null) === null)
  check('it writes what it reads', TAG_PILL_ECHO.parse(TAG_PILL_ECHO.content(true)) === true && TAG_PILL_ECHO.parse(TAG_PILL_ECHO.content(false)) === false)
}

console.log('5. wiring')
{
  const hook = read('src/ui/tagPillBorder.ts')
  check('the root attribute is the one the stylesheet reads', TAG_BORDER_ATTR === 'tcTagBorder' && /data\[TAG_BORDER_ATTR\] = 'on'/.test(hook) && /delete data\[TAG_BORDER_ATTR\]/.test(hook))
  check('App mounts it beside the interface vars', /<InterfaceVars client=\{client\} \/>\}\n\s*\{client && <TagPillBorderVar client=\{client\} \/>\}/.test(read('src/App.tsx')))
  const io = read('src/ui/InterfaceOptions.tsx')
  check('Interface Options offers the toggle, outside the reset-all prefs', /useTagPillBorder\(client\)/.test(io) && /checked=\{tagBorder\}/.test(io) && /setTagBorder\(e\.target\.checked\)/.test(io))
}

if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
console.log('ALL CHECKS PASSED')
