// avatarspin.html in headless Firefox -- the Developer's engine -- through
// Playwright, with the SAME in-page measurement avatarspin.mjs runs in
// Chromium (read out of that file, so the two cannot drift) and the same four
// expectations per case. Run with PLAYWRIGHT_FROM pointing at a package.json
// whose node_modules hold playwright-core (fourier-sampling's does):
//   PLAYWRIGHT_FROM=~/fourier-sampling/package.json node tools/visual/avatarspin-firefox.mjs [out.png]
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const pw = createRequire(process.env.PLAYWRIGHT_FROM)('playwright-core')
const here = dirname(fileURLToPath(import.meta.url))
const tmp = `${here}/.avatarspin-ff.${process.pid}.html`
writeFileSync(tmp, readFileSync(`${here}/avatarspin.html`, 'utf8').replace('<!--#head-->', readFileSync(`${here}/_head.html`, 'utf8')))
const src = readFileSync(`${here}/avatarspin.mjs`, 'utf8')
const expr = /const cases = await ev\(`([\s\S]*?)`\)\n/.exec(src)[1]
let fails = 0
const expect = (n, ok, got) => { console.log((ok ? '  ok   ' : '  FAIL ') + n + (got !== undefined ? '  ' + got : '')); if (!ok) fails++ }
const browser = await pw.firefox.launch()
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 240 }, deviceScaleFactor: 2 })
  await page.goto('file://' + tmp, { waitUntil: 'load' })
  console.log('  engine ' + (await browser.version()))
  const cases = await page.evaluate(expr)
  expect('nine avatars, three masks by three plays', cases.length === 9, cases.length)
  for (const c of cases) {
    expect(`${c.name}: the mask, its edge and the box do not move`, c.faceT === 'none' && c.bodyT === 'none' && c.boxT === 'none', [c.faceT, c.bodyT, c.boxT].join(' | '))
    expect(`${c.name}: the mask's box is where it was at rest`, c.still)
    expect(`${c.name}: the picture is what moves`, c.picT !== 'none', c.picT)
    expect(`${c.name}: only the picture (and the well) animate`, c.targets.length > 0 && c.targets.every((t) => t === 'tc-av-pic' || t === 'tc-av-hole'), c.targets.join(','))
  }
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] })
} finally {
  await browser.close()
  rmSync(tmp, { force: true })
}
console.log(fails ? `\n${fails} FAILED` : '\navatarspin (firefox): all ok')
process.exit(fails ? 1 : 0)
