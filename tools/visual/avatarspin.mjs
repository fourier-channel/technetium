// The avatar's mask stays still while its picture plays (TC_PANELS 1, board
// #1896): avatarspin.html against this tree's stylesheets, each avatar frozen
// at 40% of its run, in headless Chromium over CDP. Run by avatarspin.sh;
// exits 1 on any miss.
// What it proves: for the markup AvatarDisc emits, the stylesheet moves the
// picture and leaves the face (mask) and body (edge) untransformed, with the
// face's box where it was at rest. Not that a live timeline triggers a play.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const [shell, url, png] = process.argv.slice(2)
const profile = mkdtempSync(join(tmpdir(), 'tc-avspin-'))
const chrome = spawn(shell, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=900,240', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
let fails = 0
try {
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100))
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r))
  let id = 0; const pending = new Map()
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result.result.value
  const expect = (n, ok, got) => { console.log((ok ? '  ok   ' : '  FAIL ') + n + (got !== undefined ? '  ' + got : '')); if (!ok) fails++ }
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 240, deviceScaleFactor: 2, mobile: false })
  await send('Page.navigate', { url })
  for (let i = 0; i < 50 && (await ev('document.readyState')) !== 'complete'; i++) await new Promise((r) => setTimeout(r, 100))
  const cases = await ev(`(async () => {
    const rest = new Map()
    for (const box of document.querySelectorAll('.tc-av')) {
      const face = box.querySelector('.tc-av-face').getBoundingClientRect()
      rest.set(box.dataset.case, [face.left, face.top, face.width, face.height])
    }
    // Freeze every run at 40%: mid-turn for spin and flip, deep in the swallow
    // for the black hole.
    for (const a of document.getAnimations()) { a.pause(); a.currentTime = a.effect.getComputedTiming().duration * 0.4 }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    return [...document.querySelectorAll('.tc-av')].map((box) => {
      const face = box.querySelector('.tc-av-face'), body = box.querySelector('.tc-av-body'), pic = box.querySelector('.tc-av-pic')
      const r = face.getBoundingClientRect()
      return {
        name: box.dataset.case,
        faceT: getComputedStyle(face).transform, bodyT: getComputedStyle(body).transform, boxT: getComputedStyle(box).transform,
        picT: getComputedStyle(pic).transform,
        still: JSON.stringify([r.left, r.top, r.width, r.height]) === JSON.stringify(rest.get(box.dataset.case)),
        targets: document.getAnimations().filter((a) => box.contains(a.effect.target)).map((a) => a.effect.target.className),
      }
    })
  })()`)
  expect('nine avatars, three masks by three plays', cases.length === 9, cases.length)
  for (const c of cases) {
    expect(`${c.name}: the mask, its edge and the box do not move`, c.faceT === 'none' && c.bodyT === 'none' && c.boxT === 'none', [c.faceT, c.bodyT, c.boxT].join(' | '))
    expect(`${c.name}: the mask's box is where it was at rest`, c.still)
    expect(`${c.name}: the picture is what moves`, c.picT !== 'none', c.picT)
    expect(`${c.name}: only the picture (and the well) animate`, c.targets.length > 0 && c.targets.every((t) => t === 'tc-av-pic' || t === 'tc-av-hole'), c.targets.join(','))
  }
  if (png) {
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(png, Buffer.from(shot.result.data, 'base64'))
    console.log('  wrote ' + png)
  }
  ws.close()
} finally {
  chrome.kill()
  rmSync(profile, { recursive: true, force: true })
}
console.log(fails ? `\n${fails} FAILED` : '\navatarspin: all ok')
process.exit(fails ? 1 : 0)
