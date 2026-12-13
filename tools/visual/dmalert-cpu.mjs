// What the Direct Messages alerts cost at idle, in Firefox (board #1373; memory
// infinite-animations-cost-a-core). Renders tools/visual/dmalert.html with the
// tree's own stylesheets, alerts off and then both on, and reads the CPU time
// every Firefox process spent over the same window from /proc. Proves the cost
// of THIS markup and stylesheet in headless Firefox; not the live app.
//   PLAYWRIGHT_FROM=<a package.json with playwright-core> node tools/visual/dmalert-cpu.mjs [seconds]
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const pw = createRequire(process.env.PLAYWRIGHT_FROM)('playwright-core')
const here = fileURLToPath(new URL('.', import.meta.url))
const secs = Number(process.argv[2] ?? 20)
const tmp = here + '.dmalert-run.html'
writeFileSync(tmp, readFileSync(here + 'dmalert.html', 'utf8').replace('<!--#head-->', readFileSync(here + '_head.html', 'utf8')))
const tick = 100 // USER_HZ on Linux
const stat = (pid) => { try { return readFileSync(`/proc/${pid}/stat`, 'utf8') } catch { return null } }
const parent = (s) => Number(s.slice(s.lastIndexOf(')') + 2).split(' ')[1])
const cpu = (s) => { const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return Number(f[11]) + Number(f[12]) }
function descendants(root) {
  const all = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map((d) => [Number(d), stat(d)]).filter(([, s]) => s)
  const out = new Set([root]); let grew = true
  while (grew) { grew = false; for (const [pid, s] of all) if (!out.has(pid) && out.has(parent(s))) { out.add(pid); grew = true } }
  out.delete(root); return [...out]
}
const ticks = () => descendants(process.pid).reduce((n, p) => { const s = stat(p); return n + (s ? cpu(s) : 0) }, 0)
const browser = await pw.firefox.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 200 } })
  const res = {}
  for (const on of [0, 1]) {
    await page.goto('file://' + tmp + '?on=' + on)
    await page.waitForTimeout(3000)
    const attrs = await page.evaluate(() => Object.keys(document.getElementById('head').dataset).join(','))
    const a = ticks(); await page.waitForTimeout(secs * 1000); const b = ticks()
    res[on ? 'both alerts on' : 'alerts off'] = { attrs: attrs || '(none)', percentOfACore: Math.round(((b - a) / tick / secs) * 1000) / 10 }
  }
  console.log(JSON.stringify(res, null, 1))
} finally {
  await browser.close()
  rmSync(tmp, { force: true })
}
