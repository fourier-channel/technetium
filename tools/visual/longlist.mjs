// tc.157: drive longlist-react.html in a real engine and say whether a long
// room list stretched the window.
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/visual/longlist.mjs http://127.0.0.1:PORT chromium|firefox
//
// The page must be served by a dev server running THIS tree (vite compiles the
// TSX). playwright-core is not a dependency of this repo (see roomdrag.mjs).
// Exit 0 only when every observation held.
import { createRequire } from 'node:module'
const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'chromium'] = process.argv.slice(2)
if (!base) { console.error('usage: longlist.mjs <base-url> [chromium|firefox]'); process.exit(2) }

let failures = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (extra === undefined ? '' : ' ' + JSON.stringify(extra)))
  if (!cond) failures++
}

const browser = await pw[engine].launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 700 } })
  page.on('pageerror', (e) => { console.log('  page error: ' + e.message); failures++ })
  await page.goto(`${base}/tools/visual/longlist-react.html`)
  await page.waitForFunction(() => document.getElementById('result')?.textContent !== 'running', null, { timeout: 15000 })
  const r = JSON.parse(await page.locator('#result').textContent())
  console.log(`engine: ${engine} ${browser.version()}`)
  check('the full list loaded (300 rooms)', r.rows === 300, r.rows)
  check('the room list scrolls inside its own pane', r.asideScrolls === true)
  check('window.scrollY stays 0', r.scrollY === 0, r.scrollY)
  check('document scrollHeight equals innerHeight', r.scrollHeight === r.innerHeight, [r.scrollHeight, r.innerHeight])
} finally {
  await browser.close()
}
process.exit(failures ? 1 : 0)
