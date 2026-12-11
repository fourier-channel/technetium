// QuickQueue's folder picker path (src/qq/pickedFolder.ts, board #1104), end
// to end in a real browser (Firefox by default), against the panel mounted by
// the harness page tools/visual/qq-react.html?nofsa=1 on the dev server.
//
//   PLAYWRIGHT_FROM=<a package.json beside playwright-core> \
//     node tools/probe/qq-picker.mjs [pictures=2000] [firefox|chromium] [harness url]
//
// It builds a folder of small PNGs, each with an A1111-style prompt, in dated
// subfolders, in a temp dir it removes at the end, then:
//  1. Pick a folder -> the browser's chooser -> the folder. Times the hand-over
//     (chooser set to the page's change event: the browser's own listing) and
//     the grid after it.
//  2. Scan -> Start -> done: every picture read, index kept in this browser
//     (said before Start), nothing written into the folder.
//  3. A subfolder's thumbnails paint; a picture opens full screen.
//  4. One picture rewritten, one added, the page reloaded: the folder is
//     remembered and asks to be chosen again; chosen, a Scan reads exactly the
//     two (one counted as changed).
// Prints facts and PASS or FAIL. What it does NOT prove: Firefox's own native
// folder dialog (Playwright answers the chooser), Firefox for Android, an SMB
// share, or anything against a homeserver.
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'

const pw = createRequire(process.env.PLAYWRIGHT_FROM || new URL('../../package.json', import.meta.url).pathname)('playwright-core')
const N = Number(process.argv[2] || 2000)
const engine = process.argv[3] || 'firefox'
const URL_ = process.argv[4] || 'http://127.0.0.1:5173/tools/visual/qq-react.html?nofsa=1'
const PER_FOLDER = 500

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function png(i, prompt) {
  const W = 48, H = 64
  const raw = Buffer.alloc((W * 3 + 1) * H)
  const [r, g, b] = [(i * 37) % 256, (i * 91) % 256, (i * 53) % 256]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set([r, g, b], y * (W * 3 + 1) + 1 + x * 3)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from(`parameters\0${prompt}`, 'latin1')),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}
const rel = (i) => `2026-12-${String(1 + Math.floor(i / PER_FOLDER)).padStart(3, '0')}/ComfyUI_${String(i).padStart(6, '0')}_.png`
const prompt = (i, v = '') => `1girl, lantern, snow, night sky${v}\nNegative prompt: blurry\nSteps: 20, Sampler: Euler a, Seed: ${i}`

const tmp = mkdtempSync(join(tmpdir(), 'qq-picker-'))
const root = join(tmp, 'Outputs')
const facts = []
let ok = true
const expect = (what, cond, detail) => { facts.push(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail === undefined ? '' : ` -- ${detail}`}`); if (!cond) ok = false }

try {
  const tb = performance.now()
  for (let i = 0; i < N; i++) {
    const p = join(root, rel(i))
    if (i % PER_FOLDER === 0) mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, png(i, prompt(i)))
  }
  writeFileSync(join(root, 'notes.txt'), 'not a picture')
  facts.push(`built ${N} pictures in ${readdirSync(root).length - 1} folders in ${Math.round(performance.now() - tb)} ms`)

  const browser = await pw[engine].launch()
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e.message)))

  const words = () => page.locator('.tc-qq-scan-words').textContent()
  const choose = async (button) => {
    await page.evaluate(() => {
      window.__changeAt = null
      document.querySelector('.tc-qq-picker').addEventListener('change', () => { window.__changeAt = performance.now() }, { capture: true, once: true })
    })
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: button }).click()])
    const setAt = await page.evaluate(() => performance.now())
    await chooser.setFiles(root)
    await page.waitForFunction(() => window.__changeAt !== null, null, { timeout: 600_000 })
    await page.locator('.tc-qq[data-view="ready"] .tc-qq-count').filter({ hasText: /picture|folder/ }).waitFor({ timeout: 600_000 })
    const [changeAt, gridAt] = await page.evaluate(() => [window.__changeAt, performance.now()])
    return { handOver: Math.round(changeAt - setAt), grid: Math.round(gridAt - changeAt) }
  }
  const scan = async () => {
    const t0 = Date.now()
    await page.locator('.tc-qq-head').getByRole('button', { name: 'Scan', exact: true }).click()
    const start = page.locator('.tc-qq-scan-actions').getByRole('button', { name: 'Start' })
    const close = page.locator('.tc-qq-scan-actions').getByRole('button', { name: 'Close' })
    await start.or(close).first().waitFor({ timeout: 600_000 })
    const notes = await page.locator('.tc-qq-scan .tc-qq-note').allTextContents()
    const before = await words()
    if (await start.isVisible()) await start.click()
    await close.waitFor({ timeout: 1_800_000 })
    const after = await words()
    const totals = await page.locator('.tc-qq-scan-totals').textContent()
    await close.click()
    return { ms: Date.now() - t0, notes, before, after, totals }
  }

  await page.goto(URL_)
  await page.locator('.tc-qq').waitFor()
  await page.waitForTimeout(500)
  const access = await page.locator('.tc-qq').getAttribute('data-access')
  expect('the panel offers the folder picker, not "cannot open folders"', access === 'picker', access)

  const t1 = await choose('Pick a folder')
  facts.push(`hand-over (chooser set -> change event): ${t1.handOver} ms; grid after it: ${t1.grid} ms`)
  const count = await page.locator('.tc-qq-count').textContent()
  expect('the root shows its dated folders', /folder/.test(count ?? ''), count)
  const listed = await page.locator('.tc-qq-listed').textContent()
  expect('offers Choose again, never List again (the snapshot is current)', /Choose again/.test(listed ?? '') && !/List again/.test(listed ?? ''), listed)

  const s1 = await scan()
  facts.push(`scan 1: ${s1.ms} ms; ${s1.after}`)
  expect('said before Start: kept in this browser, read only', s1.notes.some((n) => /never to write/.test(n) && /in this browser/.test(n)), s1.notes.join(' | '))
  expect('the Scan does not send the user to List again', !/List again/.test(s1.after ?? ''), s1.after)
  expect('every picture read', new RegExp(`${N.toLocaleString('en-US')} pictures read`).test(s1.after ?? ''), s1.after)
  expect('nothing written into the folder', readdirSync(root).every((n) => !n.startsWith('.')), readdirSync(root).join(','))

  await page.locator('.tc-qq-cell[data-kind="dir"]').first().click()
  await page.locator('.tc-qq-cell[data-kind="image"] img').nth(9).waitFor({ timeout: 20_000 })
  const thumbs = await page.locator('.tc-qq-cell[data-kind="image"] img').count()
  expect('a subfolder\'s thumbnails paint', thumbs >= 10, thumbs)
  await page.locator('.tc-qq-cell[data-kind="image"]').first().click()
  const img = page.locator('.mtags-stack > img[src^="blob:"]')
  await img.waitFor({ timeout: 10_000 })
  const nat = await img.evaluate((el) => (el.complete ? `${el.naturalWidth}x${el.naturalHeight}` : 'not decoded'))
  expect('a picture opens full screen from the picked file', nat === '48x64', nat)
  await page.keyboard.press('Escape')

  // A picture rewritten (new size and time) and one added, then a reload.
  await new Promise((r) => setTimeout(r, 1100))
  writeFileSync(join(root, rel(7)), png(7, prompt(7, ', rewritten with a longer prompt')))
  writeFileSync(join(root, rel(0).replace(/ComfyUI_\d+_/, 'ComfyUI_new_')), png(N + 1, prompt(N + 1)))
  await page.reload()
  await page.locator('.tc-qq').waitFor()
  const again = page.getByRole('button', { name: 'Choose Outputs again' })
  await again.waitFor({ timeout: 10_000 })
  const reopenNote = await page.locator('.tc-qq-ask .tc-qq-note').textContent()
  expect('after a reload: remembered, chosen again, and says why', /one visit/.test(reopenNote ?? ''), reopenNote)
  const t2 = await choose('Choose Outputs again')
  facts.push(`hand-over again: ${t2.handOver} ms; grid after it: ${t2.grid} ms`)
  const roots = await page.locator('.tc-qq-root').count()
  expect('the same folder, not a second one', roots === 1, roots)
  const s2 = await scan()
  facts.push(`scan 2: ${s2.ms} ms; ${s2.after}`)
  expect('only the added and the changed picture are read', /^Scan of "Outputs" finished: 2 pictures read \(1 was indexed but had changed\)/.test(s2.after ?? ''), s2.after)

  expect('no page errors', errors.length === 0, errors.join(' / '))
  await browser.close()
} catch (e) {
  expect('the run finished', false, String(e?.message ?? e).split('\n')[0])
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`engine: ${engine}; pictures: ${N}`)
for (const f of facts) console.log(f)
console.log(ok ? 'PASS' : 'FAIL')
process.exit(ok ? 0 : 1)
