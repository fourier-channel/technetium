// Drive deletedialog-react.html at a phone's size in a real engine and say
// whether the Delete dialog for a 20-picture gallery fits with nothing in it
// scrolling, twelve tiles a page.
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/visual/deletedialog.mjs http://127.0.0.1:PORT firefox|chromium [w] [h]
//
// The page must be served by a dev server running THIS tree (vite compiles the
// TSX). playwright-core is not a dependency of this repo (see roomdrag.mjs).
// Exit 0 only when every observation held.
import { createRequire } from 'node:module'
const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', w = '360', h = '640'] = process.argv.slice(2)
if (!base) { console.error('usage: deletedialog.mjs <base-url> [firefox|chromium] [w] [h]'); process.exit(2) }

let failures = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra)))
  if (!cond) failures++
}

const browser = await pw[engine].launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) } })
  page.on('pageerror', (e) => { console.log('  page error: ' + e.message); failures++ })
  await page.goto(`${base}/tools/visual/deletedialog-react.html`)
  await page.waitForFunction(() => document.getElementById('result')?.textContent !== 'running', null, { timeout: 20000 })
  const r = JSON.parse(await page.locator('#result').textContent())
  console.log(`engine: ${engine} ${browser.version()} at ${r.w}x${r.h}`)
  check('three cases ran', r.results.length === 3, r.results.length)
  for (const c of r.results) {
    check(`${c.name}: the dialog drew`, !c.error, c.error)
    check(`${c.name}: the box fits the screen`, c.fits === true, c.box)
    check(`${c.name}: nothing in it scrolls`, Array.isArray(c.scrollers) && c.scrollers.length === 0, c.scrollers)
    check(`${c.name}: twelve tiles, paged "1-12 of 20"`, c.tiles === 12 && c.pager === true, [c.tiles, c.pager])
    check(`${c.name}: its words`, c.words === true)
    check(`${c.name}: the page itself does not scroll`, c.docScrolls === false)
  }
} finally {
  await browser.close()
}
process.exit(failures ? 1 : 0)
