// The key rescue, live, where there is nothing to rescue (client/keyRescueRun.ts
// rescueWith): a fresh browser at an origin, tcprobe signed in, and the rescue
// must not start -- it must not list this browser's stores, must not show
// "Looking in this browser's earlier sign-ins" anywhere, and must not record a
// look as done. Against the build an origin SERVES: nothing is routed.
//
//   PLAYWRIGHT_CORE=<dir> node tools/probe/key-rescue-none-live.mjs <https://origin/> firefox|chromium [commit]
//
// Steps:
//   served   the origin's release.json names a commit (and the one given, if
//            one was)
//   signin   tcprobe signs in and the page settles
//   quiet    from the first script on the page until now: no call to
//            indexedDB.databases(), no "Looking in this browser" text ever
//            shown, no done record in localStorage
//   line     Settings -> Encryption, the "Earlier sign-ins in this browser"
//            line says why it did not look (no connected key backup), and the
//            page is still quiet after opening it
//   control  the probe lists the stores once and shows the text once itself,
//            and each counter moves by exactly one: the zeros above were
//            counted, not missed
// Never presses Look again and never changes anything in the account's
// encryption. Signs out in every outcome; the sign-out's own clearing of the
// browser is not counted (the counts are read before it). Prints booleans,
// counts and which sentence the line shows: no address, token or page text
// beyond the client's own line. Exit 0 when every step holds, 1 when one does
// not, 2 when it could not run.
import { createRequire } from 'node:module'
import { signIn, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', wantCommit = null] = process.argv.slice(2)
if (!base || !/^https:\/\/[^/]+\/$/.test(base) || !['firefox', 'chromium'].includes(engine)) {
  console.error('usage: key-rescue-none-live.mjs <https://origin/> firefox|chromium [commit]'); process.exit(2)
}

const browser = await pw[engine].launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
console.log(`engine: ${engine} ${browser.version()}`)
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
// Counted in the top page only, from before the app's first script.
await context.addInitScript(() => {
  if (window.top !== window) return
  const w = window
  w.__krDatabases = 0
  w.__krLooking = 0
  const f = w.IDBFactory && w.IDBFactory.prototype
  if (f && typeof f.databases === 'function') {
    const real = f.databases
    f.databases = function (...a) { w.__krDatabases++; return real.apply(this, a) }
  }
  const LOOK = /Looking in this browser/
  const seen = (n) => {
    const t = n && (n.nodeType === 3 ? n.data : n.textContent)
    if (t && LOOK.test(t)) w.__krLooking++
  }
  const watch = () => new MutationObserver((rs) => {
    for (const r of rs) {
      if (r.type === 'characterData') seen(r.target)
      else for (const n of r.addedNodes) seen(n)
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  if (document.documentElement) watch()
  else document.addEventListener('readystatechange', watch, { once: true })
})
const page = await context.newPage()

const RESCUE_LINE = "#tc-manage-page-encryption .tc-settings-rotate:has(h4:text-is('Earlier sign-ins in this browser')) p[role='status']"
const NO_BACKUP = /once this sign-in is connected to your key backup/
const quiet = () => page.evaluate((prefix) => {
  let done = 0
  for (let i = 0; i < localStorage.length; i++) if ((localStorage.key(i) ?? '').startsWith(prefix)) done++
  return { databasesCalls: window.__krDatabases ?? -1, lookingShown: window.__krLooking ?? -1, doneRecords: done }
}, 'tc-key-rescue-done::')
const isQuiet = (q) => q.databasesCalls === 0 && q.lookingShown === 0 && q.doneRecords === 0

async function openEncryption() {
  if (!(await page.locator('.tc-anchored-pop.tc-manage-session').count())) {
    let btn = page.locator('button.tc-manage-session-btn')
    if (!(await btn.first().isVisible().catch(() => false))) {
      const tab = page.locator(".tc-pulltab[data-target='sidebar']")
      if (await tab.count()) await tab.first().click()
      await page.waitForTimeout(500)
      btn = page.locator('button.tc-manage-session-btn')
    }
    await btn.first().click({ timeout: 15000 })
  }
  await page.locator('#tc-manage-tab-encryption').click({ timeout: 15000 })
  await page.locator('#tc-manage-page-encryption .tc-settings-headline').waitFor({ timeout: 30000 })
}

const steps = {}
let ran = false
try {
  const rel = await (await fetch(new URL('release.json', base), { cache: 'no-store' })).json().catch(() => null)
  steps.served = { pass: !!rel?.commit && (!wantCommit || rel.commit === wantCommit), commit: rel?.commit ?? null, version: rel?.version ?? null }
  if (!steps.served.pass) throw new Error('the origin does not serve the build asked for')

  await signIn(page, base, 15000)
  const signedIn = await page.evaluate(() => localStorage.getItem('matrix-client:session') !== null)
  steps.signin = { pass: signedIn, session: signedIn }
  if (!signedIn) throw new Error('tcprobe did not sign in')

  const q1 = await quiet()
  steps.quiet = { pass: isQuiet(q1), ...q1 }

  await openEncryption()
  await page.locator(RESCUE_LINE).first().waitFor({ timeout: 15000 })
  await page.waitForTimeout(3000)
  const text = ((await page.locator(RESCUE_LINE).first().textContent()) ?? '').trim()
  const says = NO_BACKUP.test(text) ? 'no-backup' : text === 'Not looked in yet.' ? 'not-looked-yet' : /^Looking in/.test(text) ? 'looking' : 'other'
  const q2 = await quiet()
  steps.line = { pass: says === 'no-backup' && isQuiet(q2), says, ...(says === 'other' ? { text: text.slice(0, 160) } : {}), ...q2 }

  // A zero above means something only if the counters can count: the probe
  // itself lists the stores once and shows the text once, and each must move
  // its counter by exactly one.
  await page.evaluate(async () => {
    await indexedDB.databases()
    const d = document.createElement('div')
    d.hidden = true
    d.textContent = 'Looking in this browser (probe control)'
    document.body.appendChild(d)
    await new Promise((r) => setTimeout(r, 200))
    d.remove()
  })
  const q3 = await quiet()
  steps.control = { pass: q3.databasesCalls === q2.databasesCalls + 1 && q3.lookingShown === q2.lookingShown + 1, databasesCounted: q3.databasesCalls - q2.databasesCalls, lookingCounted: q3.lookingShown - q2.lookingShown }
  ran = true
} catch (e) {
  console.log('stopped:', String(e?.message ?? e).replace(/https?:\/\/\S+/g, '<url>').split('\n')[0].slice(0, 160))
} finally {
  try { await signOut(page) } catch { console.log('sign-out: FAILED') }
  await browser.close()
}

for (const [k, v] of Object.entries(steps)) console.log(`${v.pass ? 'PASS' : 'FAIL'} ${k}`, JSON.stringify(v))
const expected = ['served', 'signin', 'quiet', 'line', 'control']
const failedStep = Object.values(steps).some((v) => !v.pass)
if (!ran && !failedStep) { console.log(`NOT MEASURED: ran ${Object.keys(steps).join(',') || 'nothing'}`); process.exit(2) }
const ok = ran && expected.every((k) => steps[k]?.pass)
console.log(ok ? 'PASS rescue stays out' : 'FAIL rescue stays out')
process.exit(ok ? 0 : 1)
