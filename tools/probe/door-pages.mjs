// The keys box on the door holds its place, and the sign-in frame does not
// move, across the sign-in server's other pages: after a failed try, the
// create-account page and the error page. Board post 4297. keys-steady.mjs
// covers login -> consent; this covers the pages a person reaches without an
// account, so it signs nobody in or out.
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//     node tools/probe/door-pages.mjs <origin with trailing slash> firefox|chromium [WxH[:none],...]
//
// DOOR_PAGES_DIST=<dir> answers the page's own origin from a local build
// (serveDist.mjs); the sign-in server is the real one either way.
//
// A fresh browser per size, the door opted in. Pages, in order:
//   login     the form up (the reference)
//   failed    a made-up username and password submitted (no such account)
//   register  the frame's create-account link followed
//   error     the frame sent to a path the sign-in server does not have
// On each it records the keys box's rectangle, the frame's rectangle, the
// column's scroll and the page name the column carries. Geometry and page
// names only: no text from either page is read or printed.
//
// FAIL at a size when, on any page after login: the box is absent where
// login showed it (or present, for `:none`); the box is not wholly inside the
// viewport; the box or the frame moves by more than 1px from login; the
// column is scrolled; the column does not carry the page's name. Exit 0 PASS,
// 1 FAIL, 2 usage, 3 UNMEASURED (a page was not reached: nothing is known
// for it).
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { serveDist } from './serveDist.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory (see the header)'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const dist = process.env.DOOR_PAGES_DIST || null
const [base, engine = 'firefox', sizeArg = '390x950,760x1200,761x813,2560x1440'] = process.argv.slice(2)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: door-pages.mjs <origin with trailing slash> firefox|chromium [WxH[:none],...]'); process.exit(2)
}
const sizes = sizeArg.split(',').map((s) => {
  const m = /^(\d+)x(\d+)(:none)?$/.exec(s.trim())
  if (!m) { console.error(`bad size ${s}`); process.exit(2) }
  return { w: +m[1], h: +m[2], none: !!m[3] }
})
const MOVE_MAX = 1 // px

const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
  : { headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const browser = await pw[engine].launch(launch)
console.log(`engine: ${engine} ${browser.version()}${dist ? ` (page from ${dist})` : ''}`)

async function frameOf(page) {
  const fh = await page.locator('iframe.tc-door-frame').elementHandle()
  return fh.contentFrame()
}

/** In the page: the keys box, the frame, the column. */
async function stage(page) {
  const host = await page.evaluate(() => {
    const keys = document.querySelector(".tc-door-panel[data-panel='keys']")
    const kr = keys && getComputedStyle(keys).display !== 'none' ? keys.getBoundingClientRect() : null
    const col = document.querySelector('.tc-door-panels')
    const fr = document.querySelector('iframe.tc-door-frame')?.getBoundingClientRect()
    return {
      page: col?.dataset.page ?? null,
      keys: kr && kr.height > 0 ? { x: kr.x, y: kr.y, w: kr.width, h: kr.height } : null,
      columnScrollTop: col ? Math.round(col.scrollTop) : null,
      frame: fr ? { x: fr.x, y: fr.y, w: fr.width, h: fr.height } : null,
      parts: col ? [...col.children].map((c) => { const r = c.getBoundingClientRect(); return `${c.className.split(' ')[0]}${c.dataset.panel ? `:${c.dataset.panel}` : ''} ${Math.round(r.y)}+${Math.round(r.height)}` }).join(', ') : null,
    }
  })
  // Inside the frame: how far it is scrolled and where its first submit
  // button ends, for the record (MAS's own content, not the door's).
  const inner = await (await frameOf(page)).evaluate(() => {
    const se = document.scrollingElement || document.documentElement
    const b = document.querySelector('button[type=submit], input[type=submit], form button')
    const r = b ? b.getBoundingClientRect() : null
    return { scrollTop: Math.round(se.scrollTop), clientHeight: se.clientHeight, scrollHeight: se.scrollHeight, submitBottom: r ? Math.round(r.bottom) : null }
  }).catch(() => null)
  return { ...host, inner }
}

/** Wait for the frame to post a page name after `mark`; the name, or null. */
async function nextMasPage(page, mark, want = null, timeout = 20000) {
  return page.waitForFunction(([m, w]) => {
    const got = (window.__tcMasPages ?? []).slice(m).map((x) => x.page)
    return w ? (got.includes(w) ? w : false) : (got.length ? got[got.length - 1] : false)
  }, [mark, want], { timeout }).then((h) => h.jsonValue(), () => null)
}
const marker = (page) => page.evaluate(() => (window.__tcMasPages ?? []).length)

const r1 = (n) => Math.round(n)
const rect = (k) => (k ? `${r1(k.x)},${r1(k.y)} ${r1(k.w)}x${r1(k.h)}` : 'absent')
const moved = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h))

let fail = false
let unmeasured = false
for (const { w, h, none } of sizes) {
  const size = `${w}x${h}${none ? ':none' : ''}`
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  if (dist) await serveDist(ctx, new URL(base).origin, dist)
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.__tcMasPages = []
    addEventListener('message', (e) => {
      const d = e.data
      if (d && typeof d === 'object' && d.source === '41chan-mas') {
        window.__tcMasPages.push({ page: typeof d.page === 'string' && /^[a-z]{1,16}$/.test(d.page) ? d.page : '(not a name)' })
      }
    })
  })
  const seen = {}
  const notes = []
  try {
    await page.goto(base)
    await page.evaluate(() => localStorage.setItem('net.41chan.door_opt_in', '1'))
    await page.reload()
    await page.waitForSelector('iframe.tc-door-frame', { timeout: 30000 })
    await page.frameLocator('iframe.tc-door-frame').locator('input[name="username"]').waitFor({ timeout: 30000 })
    // Read once the form is up: before that the frame can still be blank.
    const masOrigin = new URL((await frameOf(page)).url()).origin
    await page.waitForTimeout(2000)
    seen.login = await stage(page)

    // failed: a made-up account that does not exist; never the test account.
    {
      const fr = page.frameLocator('iframe.tc-door-frame')
      await fr.locator('input[name="username"]').click(); await page.keyboard.insertText(`tcnobody${randomBytes(5).toString('hex')}`)
      await fr.locator('input[name="password"]').click(); await page.keyboard.insertText(randomBytes(12).toString('hex'))
      const mark = await marker(page)
      await page.keyboard.press('Enter')
      const got = await nextMasPage(page, mark)
      if (!got) throw new Error('the failed try posted no page name')
      await page.waitForTimeout(1500)
      const signedIn = await page.evaluate(() => localStorage.getItem('matrix-client:session') !== null)
      if (signedIn) throw new Error('the made-up account signed in')
      seen.failed = { ...(await stage(page)), posted: got }
    }

    // register: the frame's own create-account link.
    {
      const fr = await frameOf(page)
      const href = await fr.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).find((x) => /\/register/.test(x)) ?? null)
      if (!href) throw new Error('no create-account link in the frame')
      const mark = await marker(page)
      await fr.click(`a[href="${href}"]`)
      const got = await nextMasPage(page, mark, 'register')
      if (!got) throw new Error('the create-account page posted no register name')
      await page.waitForTimeout(1500)
      seen.register = { ...(await stage(page)), posted: got }
    }

    // error: a path the sign-in server does not have.
    {
      const fr = await frameOf(page)
      const mark = await marker(page)
      await fr.goto(`${masOrigin}/tc-door-probe-${randomBytes(4).toString('hex')}`).catch((e) => notes.push(`goto: ${String(e?.message ?? e).split('\n')[0]}`))
      const got = await nextMasPage(page, mark, 'error')
      if (!got) throw new Error('the error page posted no error name')
      await page.waitForTimeout(1500)
      seen.error = { ...(await stage(page)), posted: got }
    }
  } catch (e) {
    unmeasured = true
    const mas = await page.evaluate(() => (window.__tcMasPages ?? []).map((x) => x.page)).catch(() => null)
    console.log(`UNMEASURED ${size}: ${String(e?.message ?? e).split('\n')[0]} (stages ${Object.keys(seen).join(',') || 'none'}; MAS pages ${JSON.stringify(mas)})`)
  }

  const L = seen.login
  if (L) {
    const why = []
    if (none && L.keys) why.push('login: the box shows where it must not')
    if (!none && !L.keys) why.push('login: the box is absent')
    for (const name of ['failed', 'register', 'error']) {
      const P = seen[name]
      if (!P) continue
      const expectPage = name === 'failed' ? 'login' : name
      if (P.page !== expectPage) why.push(`${name}: the column says page=${P.page} (posted ${P.posted})`)
      if (none) { if (P.keys) why.push(`${name}: the box shows where it must not`) } else if (!P.keys) why.push(`${name}: the box is absent`)
      if (P.keys) {
        const k = P.keys
        if (k.x < -0.5 || k.y < -0.5 || k.x + k.w > w + 0.5 || k.y + k.h > h + 0.5) why.push(`${name}: the box is not wholly in view (${rect(k)} of ${w}x${h})`)
        if (L.keys) { const d = moved(L.keys, k); if (d > MOVE_MAX) why.push(`${name}: the box moves ${r1(d)}px`) }
      }
      if (L.frame && P.frame) { const d = moved(L.frame, P.frame); if (d > MOVE_MAX) why.push(`${name}: the frame moves ${r1(d)}px`) }
      if (P.columnScrollTop !== 0) why.push(`${name}: the column is scrolled ${P.columnScrollTop}px`)
    }
    const line = ['login', 'failed', 'register', 'error'].filter((n) => seen[n]).map((n) => {
      const P = seen[n]
      const i = P.inner
      return `${n} box ${rect(P.keys)} frame ${rect(P.frame)}${i ? ` (inside: view ${i.clientHeight}, content ${i.scrollHeight}, submit ends ${i.submitBottom ?? 'none'})` : ''}`
    }).join('; ')
    if (why.length) { fail = true; console.log(`FAIL ${size}: ${why.join('; ')}\n  ${line}`) } else console.log(`${Object.keys(seen).length === 4 ? 'PASS' : 'PARTIAL'} ${size}: ${line}`)
    if (why.length) for (const n of Object.keys(seen)) console.log(`  ${n} parts: ${seen[n].parts}`)
  }
  for (const n of notes) console.log(`  note ${size}: ${n}`)
  await ctx.close()
}
await browser.close()
console.log(`RESULT ${fail ? 'FAIL' : unmeasured ? 'UNMEASURED' : 'PASS'}`)
process.exit(fail ? 1 : unmeasured ? 3 : 0)
