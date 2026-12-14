// The DM window side by side (TC_PANELS 3), measured in headless Firefox --
// the Developer's engine -- through Playwright: dmside.html against this
// tree's stylesheets. Run with PLAYWRIGHT_FROM pointing at a package.json
// whose node_modules hold playwright-core (fourier-sampling's does):
//   PLAYWRIGHT_FROM=~/fourier-sampling/package.json node tools/visual/dmside-firefox.mjs [out.png]
// What it proves: for the markup DmDock emits side by side, the stylesheet
// stands it to the right of the chat, top to bottom, in view when shown and
// slid out to the right when not. Not that App emits this markup (dmMount
// and tabRide checks hold the wiring), and not a live homeserver.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const pw = createRequire(process.env.PLAYWRIGHT_FROM)('playwright-core')
const here = dirname(fileURLToPath(import.meta.url))
const tmp = join(here, `.dmside-ff.${process.pid}.html`)
writeFileSync(tmp, readFileSync(join(here, 'dmside.html'), 'utf8').replace('<!--#head-->', readFileSync(join(here, '_head.html'), 'utf8')))
let fails = 0
const expect = (n, ok, got) => { console.log((ok ? '  ok   ' : '  FAIL ') + n + (got !== undefined ? '  ' + got : '')); if (!ok) fails++ }
const browser = await pw.firefox.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1040, height: 480 } })
  await page.goto('file://' + tmp, { waitUntil: 'load' })
  console.log('  engine firefox ' + browser.version())
  const shown = await page.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect()
    const row = r('row'), dock = r('dock'), col = r('col')
    const grip = document.querySelector('.tc-dmdock-grip').getBoundingClientRect()
    return { row: [row.left, row.right, row.top, row.bottom], dock: [dock.left, dock.right, dock.top, dock.bottom], col: [col.left, col.right],
      inner: getComputedStyle(document.querySelector('.tc-dmdock-inner')).transform, grip: [grip.left, grip.width, grip.height] }
  })
  const near = (a, b) => Math.abs(a - b) < 1.5
  expect('shown: the DM window is on the RIGHT of the chat', shown.dock[0] >= shown.col[1] - 1 && near(shown.dock[1], shown.row[1] - 1), JSON.stringify({ dock: shown.dock, col: shown.col }))
  expect('shown: it stands top to bottom', near(shown.dock[2], shown.row[2] + 1) && near(shown.dock[3], shown.row[3] - 1), JSON.stringify(shown.dock))
  expect('shown: it is its share of the row wide', near(shown.dock[1] - shown.dock[0], 0.405 * 1000), shown.dock[1] - shown.dock[0])
  expect('shown: it is in view, not slid away', shown.inner === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(shown.inner), shown.inner)
  expect('shown: its divider is its left edge, full height', near(shown.grip[0], shown.dock[0] + 1) && shown.grip[1] > 3 && shown.grip[2] > 300, JSON.stringify(shown.grip))
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] })
  const hidden = await page.evaluate(async () => {
    const d = document.getElementById('dock')
    d.querySelector('.tc-dmdock-inner').style.transition = 'none'
    d.style.transition = 'none'
    // The width is kept, so the slide is measured over the whole window: at
    // width 0 a slide of 0 would pass anything.
    d.dataset.shown = 'false'
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const m = new DOMMatrix(getComputedStyle(d.querySelector('.tc-dmdock-inner')).transform)
    return { width: d.getBoundingClientRect().width, tx: m.m41, innerW: d.querySelector('.tc-dmdock-inner').getBoundingClientRect().width }
  })
  expect('hidden: it slides out to the RIGHT, by its own width', hidden.innerW > 300 && near(hidden.tx, hidden.innerW), JSON.stringify(hidden))
} finally {
  await browser.close()
  rmSync(tmp, { force: true })
}
console.log(fails ? `\n${fails} FAILED` : '\ndmside (firefox): all ok')
process.exit(fails ? 1 : 0)
