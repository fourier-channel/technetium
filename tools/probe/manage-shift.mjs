// Does anything in Manage session move while it loads? (board post 3703)
//
// Signs the probe account in, opens Manage session, and from the first frame
// the popup exists until it has settled, records the box of every pressable
// control in it (buttons, links, inputs, anything with role=button), plus
// the popup's own box and its body's scroll extent. Settled means no
// "Reading" left in the popup and no box changed for 3 s (deadline 25 s).
// Then it signs out (tcprobe signOut), whatever happened before.
//
// A control that appears later (the encryption options, once their read
// lands) is measured from the frame it appears in: what matters is that
// nothing moves under a pointer already aimed at it.
//
// THE PAGES (board posts 3709-3711). Once the load has settled it walks the
// three pages by their tabs (devices, encryption, this sign-in, and back
// again) with the sampler still running, so a control that moves on a page
// switch is a mover like any other. On each page it records whether the page
// scrolls (scrollHeight over clientHeight: there must be no scrollbar) and
// its slack: the height the page has left over its content, in px and in
// device rows -- what index.css --tc-ms-h is set from. Then the keyboard: Tab
// from one tab reaches the next, Enter and Space choose, aria-selected and
// the shown page follow, each page is labelled by its tab.
//
// fake=N (a dev origin only: it needs the dev build's window.mxClient) adds N
// MADE-UP devices to the client's answer before the popup opens -- in this
// page's memory only, nothing is sent and no device is made -- and pages the
// device list with Next to the end and Previous back, proving every device is
// reached once and nothing scrolls. Real devices are never added to make a
// list long. shots=DIR saves a picture of the popup on each page.
//
// enc=worst (dev origin only, same in-memory rule) makes the client answer
// the encryption questions the way the TALLEST encryption page needs: this
// device unverified with others to verify against, its keys only in secret
// storage, no key backup -- three details and three things left to do, with
// the recovery-key box and Set up recovery (found by enumerating every fact
// combination through ui/encryptionSummary.ts). It only changes what reads
// return; nothing that writes is pressed. After the walk it opens the Set up
// recovery confirmation (state only; "Yes, set it up" is never pressed) and
// measures that too. Pair it with fake=2: "others to verify against" needs
// more than one device, and made-up ones are how the probe gets them.
//
// Prints one `manage-shift:` line of JSON, then a verdict. Exit 0: every
// control and the popup held still, and no page scrolled. Exit 1: something
// moved or scrolled, or the pager or keyboard failed; each is named. Exit 2:
// not measured (sign-in failed, no popup).
//
// Only geometry and our own control labels (cut to 32 characters) are
// printed: no message text, no address, no token. A row on the devices page
// is labelled by our own "Verify" only; device names are never printed.
//
// usage: PLAYWRIGHT_CORE=<dir> node tools/probe/manage-shift.mjs <origin/> firefox|chromium WxH [fake=N] [enc=worst] [shots=DIR]
import { createRequire } from 'node:module'
import { signIn, signInFramed, signOut } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', size = '1366x682', ...opts] = process.argv.slice(2)
const opt = Object.fromEntries(opts.map((o) => o.split('=')))
const fake = opt.fake ? Number(opt.fake) : 0
const mutations = [] // any session mutation the page sent; a probe run must have none
const shots = opt.shots ?? null
const encWorst = opt.enc === 'worst'
const dims = /^(\d+)x(\d+)$/.exec(size)
if (!base || !base.endsWith('/') || !['firefox', 'chromium'].includes(engine) || !dims) {
  console.error('usage: manage-shift.mjs <origin with trailing slash> firefox|chromium WxH [fake=N] [enc=worst] [shots=DIR]'); process.exit(2)
}
if (!Number.isInteger(fake) || fake < 0 || fake > 500 || opts.some((o) => !/^(fake|shots)=./.test(o) && o !== 'enc=worst')) {
  console.error('options: fake=N (0..500, a dev origin), enc=worst (a dev origin), shots=DIR'); process.exit(2)
}
const viewport = { width: +dims[1], height: +dims[2] }
const phone = viewport.width <= 760
const quiet = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }
const launch = engine === 'firefox' ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 }, ...quiet } : { headless: true, ...quiet }
const context = { viewport, isMobile: phone && engine === 'chromium', hasTouch: phone && engine === 'chromium' }

const browser = await pw[engine].launch(launch)
const page = await (await browser.newContext(context)).newPage()
let report = null
let unmeasured = null
let confirmFocus = null
try {
  report = await (async () => {
    // The dev server cannot frame the sign-in server (it is not one of the
    // origins the sign-in server lets frame it), so there it signs in through
    // the redirect, as a dev session does.
    if (/^http:\/\/127\.0\.0\.1:\d+\/$/.test(base)) await signIn(page, base, 3000)
    else await signInFramed(page, base, 3000)
    const manage = page.locator('button.tc-manage-session-btn')
    if (!(await manage.isVisible().catch(() => false))) {
      // On a phone the room list is one slot behind its tab, and the tab is
      // drawn only once the layout has settled, which on the dev server can
      // be later than the sign-in's settle: wait for one or the other.
      const tab = page.locator(".tc-pulltab[data-target='sidebar']")
      await manage.or(tab.first()).first().waitFor({ state: 'visible', timeout: 15000 })
      if (!(await manage.isVisible().catch(() => false)) && await tab.count()) await tab.first().click()
      await manage.waitFor({ state: 'visible', timeout: 10000 })
    }
    // The page first finishes arriving: its fonts loaded and the dock at
    // rest for 1.5 s. Both settle on their own after sign-in whether or not
    // the popup is open (measured: the dock takes its corner about 1.3 s in,
    // a late font resizes every pill by 2 px), and the popup is placed clear
    // of the dock, so opening before that measures the page's arrival, not
    // Manage session. The wait is printed, so a slow arrival is seen.
    const arrival = await page.evaluate(async () => {
      const t0 = performance.now()
      await document.fonts.ready
      const fonts = Math.round(performance.now() - t0)
      const key = () => {
        const d = document.querySelector('fourier-dock'); if (!d) return '-'
        return [d, ...(d.shadowRoot?.querySelectorAll('.panel, .corners, .volume') ?? [])].map((el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}` }).join(';')
      }
      let last = key(); let since = performance.now()
      while (performance.now() - since < 1500 && performance.now() - t0 < 15000) {
        await new Promise((r) => setTimeout(r, 100))
        const k = key(); if (k !== last) { last = k; since = performance.now() }
      }
      return { fonts, dockStill: performance.now() - since >= 1500, waited: Math.round(performance.now() - t0) }
    })
    console.log(`arrival: fonts ready after ${arrival.fonts} ms; dock ${arrival.dockStill ? 'still' : 'STILL MOVING'} after ${arrival.waited} ms`)
    // The sampler runs in the page, every animation frame, from before the
    // click: the first frame the popup exists is the first sample.
    await page.evaluate(() => {
      const S = { t0: performance.now(), controls: new Map(), pop: null, body: null, lastChange: 0, readingGone: null, firstFrame: null, frames: 0 }
      window.__manageShift = S
      const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] }
      const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
      const track = (rec, now, b, t) => {
        if (!rec.first) { rec.first = b; rec.last = b; rec.at = t; return }
        if (same(rec.last, b)) return
        rec.changes.push({ t, box: b }); rec.last = b; S.lastChange = now
        for (let i = 0; i < 4; i++) rec.max[i] = Math.max(rec.max[i], Math.abs(b[i] - rec.first[i]))
      }
      const fresh = () => ({ first: null, last: null, at: null, changes: [], max: [0, 0, 0, 0] })
      const tick = () => {
        const now = performance.now(); const t = Math.round(now - S.t0)
        const pop = document.querySelector('.tc-anchored-pop.tc-manage-session')
        if (pop) {
          S.frames++
          if (S.firstFrame === null) { S.firstFrame = t; S.lastChange = now }
          S.pop ??= fresh(); track(S.pop, now, box(pop), t)
          // The dock, as AnchoredPopup reads it (ui/dockBox.ts): the popup is
          // placed clear of it, so a dock that arrives or moves late moves it.
          const dock = document.querySelector('fourier-dock')
          if (dock) {
            const rs = [dock, ...(dock.shadowRoot?.querySelectorAll('.panel, .corners, .volume') ?? [])].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
            if (rs.length) { S.dock ??= fresh(); track(S.dock, now, [Math.round(Math.min(...rs.map((r) => r.left))), Math.round(Math.min(...rs.map((r) => r.top))), Math.round(Math.max(...rs.map((r) => r.right))), Math.round(Math.max(...rs.map((r) => r.bottom)))], t) }
          }
          const body = pop.querySelector('.tc-manage-session-body')
          if (body) S.body = { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight }
          const seen = new Map()
          for (const el of pop.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
            const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue
            const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 32)
            const k0 = `${el.tagName.toLowerCase()}:${label}`
            const n = (seen.get(k0) ?? 0) + 1; seen.set(k0, n)
            const key = n > 1 ? `${k0}#${n}` : k0
            if (!S.controls.has(key)) S.controls.set(key, fresh())
            track(S.controls.get(key), now, box(el), t)
          }
          if (S.readingGone === null && !/Reading/.test(pop.textContent ?? '')) S.readingGone = t
          else if (S.readingGone !== null && /Reading/.test(pop.textContent ?? '')) S.readingGone = null
        }
        if (!S.stop) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    if (fake) {
      const ok = await page.evaluate((n) => {
        const c = window.mxClient; const cr = c?.getCrypto?.(); const uid = c?.getUserId?.()
        if (!cr || !uid) return false
        const info = cr.getUserDeviceInfo.bind(cr); const status = cr.getDeviceVerificationStatus.bind(cr)
        cr.getUserDeviceInfo = async (users, fresh) => {
          const map = await info(users, fresh); const mine = map.get(uid)
          if (mine) for (let i = 0; i < n; i++) { const id = 'MADEUP' + String(i).padStart(4, '0'); mine.set(id, { deviceId: id, displayName: `Made-up device ${i + 1}` }) }
          return map
        }
        cr.getDeviceVerificationStatus = async (u, id) => (id.startsWith('MADEUP') ? null : status(u, id))
        return true
      }, fake)
      if (!ok) throw new Error('fake=N needs a dev origin: no window.mxClient or no crypto')
      // Each made-up device is a made-up session too, so the sessions line
      // and its buttons match the list (board post 3833). The account's own
      // listing is fetched and the made-up ones appended; any mutation (a
      // sign-out) is refused here, so the probe can never end a session.
      await page.route('**/graphql', async (route) => {
        const body = route.request().postData() ?? ''
        // Only the client's own sign-out mutations are refused; MAS's sign-in
        // page sends its own (endBrowserSession) and passes untouched.
        if (!/compatSessions|endCompatSession|endOauth2Session/.test(body)) return route.continue()
        if (/mutation/.test(body)) {
          const op = (/mutation[^{]*\{\s*(\w+)/.exec(JSON.parse(body).query ?? '') ?? [])[1] ?? 'unknown'
          const focus = await page.evaluate(() => (document.activeElement?.textContent ?? '').trim().slice(0, 40)).catch(() => '?')
          console.log(`REFUSED a mutation ${op} (focus on "${focus}"): the probe must never press one`); mutations.push(op); return route.abort()
        }
        const res = await route.fetch()
        if (!/compatSessions/.test(body)) return route.fulfill({ response: res })
        const json = await res.json()
        const page_ = json?.data?.viewer?.compatSessions
        if (page_ && !JSON.parse(body).variables?.after) {
          for (let i = 0; i < fake; i++) { const id = 'MADEUP' + String(i).padStart(4, '0'); page_.edges.push({ node: { id: `madeup-${i}`, deviceId: id, humanName: `Made-up device ${i + 1}`, userAgent: null, lastActiveAt: null, createdAt: '2026-01-01T00:00:00Z' } }) }
        }
        return route.fulfill({ response: res, json })
      })
    }
    if (encWorst) {
      const ok = await page.evaluate(() => {
        const c = window.mxClient; const cr = c?.getCrypto?.(); const uid = c?.getUserId?.(); const did = c?.getDeviceId?.()
        if (!cr || !uid || !did) return false
        const xs = cr.getCrossSigningStatus.bind(cr); const dv = cr.getDeviceVerificationStatus.bind(cr)
        cr.getCrossSigningStatus = async () => ({ ...(await xs()), privateKeysInSecretStorage: true, privateKeysCachedLocally: { masterKey: false, selfSigningKey: false, userSigningKey: false } })
        cr.getKeyBackupInfo = async () => null
        cr.getDeviceVerificationStatus = async (u, id) => {
          const real = await dv(u, id)
          return u === uid && id === did ? { ...(real ?? {}), crossSigningVerified: false, isVerified: () => false } : real
        }
        return true
      })
      if (!ok) throw new Error('enc=worst needs a dev origin: no window.mxClient or no crypto')
    }
    // A phone's one slot can be taken back by the room timeline while the
    // page arrives, unmounting the room list: bring it back if so, and say so.
    if (!(await manage.isVisible().catch(() => false))) {
      console.log('arrival: the room list left its slot while the page arrived; brought back by its tab')
      const tab = page.locator(".tc-pulltab[data-target='sidebar']")
      await tab.first().click()
      await manage.waitFor({ state: 'visible', timeout: 10000 })
      await page.waitForTimeout(1500)
    }
    if ((await manage.getAttribute('aria-expanded')) !== 'true') await manage.click()
    const deadline = Date.now() + 25000
    let settled = false
    while (Date.now() < deadline) {
      settled = await page.evaluate(() => { const S = window.__manageShift; return S.firstFrame !== null && S.readingGone !== null && performance.now() - S.lastChange > 3000 })
      if (settled) break
      await page.waitForTimeout(250)
    }
    const loadSettled = settled
    // The walk. Each page is measured once it has held still for 1.2 s.
    const measure = (id) => page.evaluate((id) => {
      const pg = document.getElementById(`tc-manage-page-${id}`)
      const tab = document.getElementById(`tc-manage-tab-${id}`)
      if (!pg || !tab) return { id, missing: true }
      const room = pg.querySelector('.tc-device-room')
      const rows = room ? [...room.querySelectorAll('li')] : []
      const rowH = rows[0] ? rows[0].getBoundingClientRect().height : 32
      const pager = pg.querySelector('.tc-device-pager')
      const paging = !!pager && !pager.hasAttribute('data-idle')
      // Content height: every child at its natural size; the device room,
      // which takes what is left, counted at the rows it shows.
      let need = 0
      for (const el of pg.children) {
        const cs = getComputedStyle(el)
        if (cs.display === 'none') continue
        const h = el === room ? rows.length * rowH : el.getBoundingClientRect().height
        need += h + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom)
      }
      const cs = getComputedStyle(pg)
      const avail = pg.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      const body = document.querySelector('.tc-manage-session-body')
      // Board post 3833: the first line sits one distance under the tabs on
      // every page; the lowest thing drawn keeps a gap above the foot; no tab
      // label wraps and the tab row does not overflow.
      const list = document.querySelector('.tc-manage-session-tabs')
      const foot = document.querySelector('.tc-manage-session-foot')
      const seen = (n) => { const r = n.getBoundingClientRect(); const st = getComputedStyle(n.parentElement); return r.height > 0 && st.visibility !== 'hidden' }
      const walker = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT)
      let firstTop = null, lowest = null
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.textContent.trim() || !t.parentElement || !seen(t.parentElement)) continue
        const rg = document.createRange(); rg.selectNodeContents(t)
        // The first line's place is its block's top (the line box), not the
        // glyph box, which moves with font size inside the same line.
        if (firstTop === null) { let b = t.parentElement; while (b && b !== pg && getComputedStyle(b).display.startsWith('inline')) b = b.parentElement; const bs = getComputedStyle(b); firstTop = b.getBoundingClientRect().top + parseFloat(bs.paddingTop) + parseFloat(bs.borderTopWidth) }
        for (const r of rg.getClientRects()) { if (r.height <= 0) continue; lowest = Math.max(lowest ?? -1e9, r.bottom) }
      }
      for (const b of pg.querySelectorAll('button, input, select')) { if (seen(b)) lowest = Math.max(lowest ?? -1e9, b.getBoundingClientRect().bottom) }
      const lines = (el) => { const rg = document.createRange(); rg.selectNodeContents(el); return new Set([...rg.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size }
      const tabsWrap = list ? [...list.querySelectorAll('[role=tab]')].filter((t) => lines(t) > 1).map((t) => t.textContent) : []
      const tabsOverflow = list ? list.scrollWidth > list.clientWidth + 0.5 : null
      const firstGap = list && firstTop !== null ? Math.round((firstTop - list.getBoundingClientRect().bottom) * 10) / 10 : null
      const footGap = foot && lowest !== null ? Math.round((foot.getBoundingClientRect().top - lowest) * 10) / 10 : null
      return {
        firstGap, footGap, tabsWrap, tabsOverflow,
        id, shown: !pg.hidden && pg.getBoundingClientRect().height > 0, selected: tab.getAttribute('aria-selected'),
        scrollHeight: pg.scrollHeight, clientHeight: pg.clientHeight, scrolls: pg.scrollHeight > pg.clientHeight,
        bodyScrolls: body ? body.scrollHeight > body.clientHeight : null, bodyHeight: body ? Math.round(body.getBoundingClientRect().height) : null,
        need: Math.round(need), slack: Math.round(avail - need), slackRows: +((avail - need) / rowH).toFixed(1),
        rowH: Math.round(rowH * 10) / 10, rowsShown: rows.length, paging, pagerLabel: pager?.querySelector('span')?.textContent ?? null,
        roomClips: room ? rows.length * rowH > room.clientHeight + 0.5 : false,
      }
    }, id)
    const walk = []
    for (const id of ['devices', 'encryption', 'session', 'encryption', 'devices', 'session']) {
      await page.locator(`#tc-manage-tab-${id}`).click()
      await page.waitForTimeout(1200)
      walk.push(await measure(id))
      if (shots && walk.length <= 3) await page.locator('.tc-anchored-pop.tc-manage-session').screenshot({ path: `${shots}/manage-${engine}-${size}-${id}${fake ? `-fake${fake}` : ''}${encWorst ? '-worst' : ''}.png` })
    }
    if (encWorst) {
      await page.locator('#tc-manage-tab-encryption').click()
      await page.locator('#tc-manage-page-encryption').getByRole('button', { name: 'Set up recovery' }).click()
      await page.waitForTimeout(1200)
      const m = await measure('encryption'); m.confirming = true; walk.push(m)
      const focusName = () => page.evaluate(() => (document.activeElement?.textContent ?? '').trim())
      const focusOpen = await focusName()
      if (shots) await page.locator('.tc-anchored-pop.tc-manage-session').screenshot({ path: `${shots}/manage-${engine}-${size}-encryption-worst-confirm.png` })
      await page.locator('#tc-manage-page-encryption').getByRole('button', { name: 'Cancel' }).click()
      await page.waitForTimeout(600)
      // The confirm takes over the page, so the button that opened it is gone:
      // focus must land on Cancel, and come back to that button on Cancel.
      const focusBack = await focusName()
      const focusOk = focusOpen === 'Cancel' && focusBack === 'Set up recovery'
      confirmFocus = { open: focusOpen, back: focusBack, ok: focusOk }
      // Back where the walk ended, so the keyboard sequence starts from the same page.
      await page.locator('#tc-manage-tab-session').click()
      await page.waitForTimeout(600)
    }
    // The pager, through made-up devices only.
    let pager = null
    if (fake) {
      await page.locator('#tc-manage-tab-devices').click()
      await page.waitForTimeout(800)
      const ids = async () => page.evaluate(() => [...document.querySelectorAll('#tc-manage-page-devices .tc-device-room li')].map((li) => li.getAttribute('data-device-id')))
      const seen = []; const steps = []
      const next = page.locator('#tc-manage-page-devices .tc-device-pager button', { hasText: 'Next' })
      const prev = page.locator('#tc-manage-page-devices .tc-device-pager button', { hasText: 'Previous' })
      for (let i = 0; i < 200; i++) {
        const m = await measure('devices'); const shown = await ids()
        seen.push(...shown); steps.push({ label: m.pagerLabel, rows: shown.length, scrolls: m.scrolls, clips: m.roomClips })
        if (shots && i === 1) await page.locator('.tc-anchored-pop.tc-manage-session').screenshot({ path: `${shots}/manage-${engine}-${size}-devices-fake${fake}-page2.png` })
        if (await next.isDisabled()) break
        await next.click(); await page.waitForTimeout(250)
      }
      let back = 0
      while (!(await prev.isDisabled()) && back < 200) { await prev.click(); await page.waitForTimeout(150); back++ }
      const total = await page.evaluate(() => document.querySelectorAll('#tc-manage-page-devices li').length)
      const madeUp = seen.filter((d) => d?.startsWith('MADEUP')).length
      pager = { steps, back, distinct: new Set(seen).size, seenRows: seen.length, madeUp, firstAfterBack: (await ids())[0]?.startsWith('MADEUP') ? 'made-up' : 'real', rowsOnFirstPage: total }
      await page.locator('#tc-manage-tab-session').click(); await page.waitForTimeout(600)
    }
    // The keyboard, the way the Options tabs work: Tab to the next tab,
    // Enter or Space to choose it.
    const key = []
    const state = () => page.evaluate(() => ({
      focus: document.activeElement?.id ?? null,
      selected: [...document.querySelectorAll('.tc-manage-session-tabs [role=tab]')].filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.id),
      shown: [...document.querySelectorAll('.tc-manage-session-page')].filter((p) => !p.hidden).map((p) => p.id),
    }))
    await page.locator('#tc-manage-tab-session').focus()
    key.push({ did: 'focus first tab', ...(await state()) })
    await page.keyboard.press('Tab'); key.push({ did: 'Tab', ...(await state()) })
    await page.keyboard.press('Enter'); await page.waitForTimeout(300); key.push({ did: 'Enter', ...(await state()) })
    await page.keyboard.press('Tab'); key.push({ did: 'Tab', ...(await state()) })
    await page.keyboard.press(' '); await page.waitForTimeout(300); key.push({ did: 'Space', ...(await state()) })
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(300)
    key.push({ did: 'Shift+Tab x2, Enter', ...(await state()) })
    const aria = await page.evaluate(() => {
      const list = document.querySelector('.tc-manage-session-tabs')
      const tabs = [...list.querySelectorAll('[role=tab]')]
      return {
        tablist: list.getAttribute('role'), label: list.getAttribute('aria-label'),
        tabs: tabs.map((t) => ({ id: t.id, name: t.textContent, controls: t.getAttribute('aria-controls'), tag: t.tagName })),
        panels: tabs.map((t) => { const p = document.getElementById(t.getAttribute('aria-controls')); return { id: p?.id, role: p?.getAttribute('role'), labelledby: p?.getAttribute('aria-labelledby') } }),
      }
    })
    let snapshot = null
    try { snapshot = await page.locator('.tc-manage-session-tabs').ariaSnapshot() } catch { snapshot = null }
    await page.waitForTimeout(1500)
    return page.evaluate(({ settled, walk, pager, key, aria, snapshot }) => {
      const S = window.__manageShift; S.stop = true
      const out = (rec) => ({ appeared: rec.at, first: rec.first, max: rec.max, changes: rec.changes.slice(0, 12) })
      return {
        settled, walk, pager, key, aria, snapshot, firstFrame: S.firstFrame, readingGone: S.readingGone, frames: S.frames, body: S.body,
        pop: S.pop && out(S.pop),
        dock: S.dock && out(S.dock),
        controls: [...S.controls].map(([key, rec]) => ({ key, ...out(rec) })),
      }
    }, { settled: loadSettled, walk, pager, key, aria, snapshot })
  })()
} catch (e) {
  unmeasured = String(e?.message ?? e).split('\n')[0].slice(0, 240)
}
try { console.log('signed out', JSON.stringify(await signOut(page))) } catch (e) { console.log('sign-out FAILED:', String(e?.message ?? e).split('\n')[0].slice(0, 240)); unmeasured ??= 'sign-out failed' }
await browser.close().catch(() => {})
if (unmeasured && !report) { console.log('manage-shift: unmeasured:', unmeasured); process.exit(2) }

console.log(`engine: ${engine}; viewport ${size}`)
console.log(`dock: ${report.dock ? `at ${JSON.stringify(report.dock.first)} from ${report.dock.appeared} ms, changes ${JSON.stringify(report.dock.changes)}` : 'none drawn'}`)
console.log('manage-shift: ' + JSON.stringify(report))
if (!report || report.firstFrame === null) { console.log('VERDICT unmeasured: the popup never appeared'); process.exit(2) }
const moved = (r) => r.max.some((d) => d > 0)
// With made-up devices the pager turns rows over, so a row's Verify takes
// another row's place: those are the pager working, not a shift. Everything
// else -- Done, the tabs, Log out, the pager's own buttons, the popup -- is
// held to 0 px in every run.
const rowControl = (c) => fake && /^button:Verify(#\d+)?$/.test(c.key)
const movers = [...(report.pop && moved(report.pop) ? [{ key: 'the popup itself', ...report.pop }] : []), ...report.controls.filter((c) => moved(c) && !rowControl(c))]
const faults = []
if (confirmFocus) {
  console.log(`confirm focus: ${confirmFocus.ok ? 'ok ' : 'BAD'} on open "${confirmFocus.open}", after Cancel "${confirmFocus.back}"`)
  if (!confirmFocus.ok) faults.push('confirm focus: not on Cancel when opened, or not back on Set up recovery after Cancel')
}
for (const w of report.walk) {
  console.log(`page ${w.id}: shown ${w.shown} selected ${w.selected}; scroll ${w.scrollHeight}/${w.clientHeight}${w.scrolls ? ' SCROLLS' : ''}; need ${w.need} slack ${w.slack} px = ${w.slackRows} rows of ${w.rowH}; rows ${w.rowsShown}${w.paging ? ` paging "${w.pagerLabel}"` : ''}${w.roomClips ? ' ROOM CLIPS A ROW' : ''}; body ${w.bodyHeight}`)
  if (w.missing || !w.shown || w.selected !== 'true') faults.push(`page ${w.id} not shown with its tab selected`)
  if (w.scrolls || w.bodyScrolls) faults.push(`page ${w.id} scrolls`)
  if (w.roomClips) faults.push(`page ${w.id} clips a device row`)
  console.log(`  page ${w.id}: first line ${w.firstGap} px under the tabs; ${w.footGap} px above the foot; tabs wrap [${w.tabsWrap.join(', ')}] overflow ${w.tabsOverflow}`)
  if (w.tabsWrap.length) faults.push(`a tab label wraps: ${w.tabsWrap.join(', ')}`)
  if (w.tabsOverflow) faults.push('the tab row overflows')
  if (w.footGap !== null && w.footGap < 6) faults.push(`page ${w.id}: ${w.footGap} px above the foot, under 6`)
}
const bodies = new Set(report.walk.map((w) => w.bodyHeight))
if (mutations.length) faults.push(`a session mutation was sent (refused): ${mutations.join(', ')}`)
const gaps = new Set(report.walk.filter((w) => !w.confirming && w.firstGap !== null).map((w) => Math.round(w.firstGap)))
if (gaps.size !== 1) faults.push(`the first line is not one distance under the tabs: ${[...gaps].join(', ')} px`)
if (bodies.size !== 1) faults.push(`the body is not one height across pages: ${[...bodies].join(', ')}`)
if (report.pager) {
  const p = report.pager
  console.log(`pager: ${JSON.stringify(p)}`)
  if (p.distinct !== p.seenRows) faults.push('the pager showed a device twice')
  if (p.madeUp !== fake) faults.push(`the pager reached ${p.madeUp} of ${fake} made-up devices`)
  // A list that fits must not page; one that does not must. rowsOnFirstPage
  // is what the room holds, so the probe asks the page, not a guess.
  const total = fake + 1
  if (total > p.rowsOnFirstPage && p.steps.length < 2) faults.push(`the list did not page: ${total} devices, ${p.rowsOnFirstPage} fit`)
  if (total <= p.rowsOnFirstPage && p.steps.length > 1) faults.push(`the list paged although all ${total} devices fit`)
  if (p.steps.some((x) => x.scrolls || x.clips)) faults.push('a pager step scrolled or clipped')
  if (p.firstAfterBack !== 'real') faults.push('Previous did not come back to the first page')
}
const k = report.key
const expect = [
  ['focus first tab', 'tc-manage-tab-session', 'tc-manage-tab-session'],
  ['Tab', 'tc-manage-tab-devices', 'tc-manage-tab-session'],
  ['Enter', 'tc-manage-tab-devices', 'tc-manage-tab-devices'],
  ['Tab', 'tc-manage-tab-encryption', 'tc-manage-tab-devices'],
  ['Space', 'tc-manage-tab-encryption', 'tc-manage-tab-encryption'],
  ['Shift+Tab x2, Enter', 'tc-manage-tab-session', 'tc-manage-tab-session'],
]
expect.forEach(([did, focus, sel], i) => {
  const got = k[i]; const shown = sel.replace('-tab-', '-page-')
  const ok = got && got.focus === focus && got.selected.length === 1 && got.selected[0] === sel && got.shown.length === 1 && got.shown[0] === shown
  console.log(`  key ${ok ? 'ok ' : 'BAD'} ${did}: focus ${got?.focus} selected ${got?.selected} shown ${got?.shown}`)
  if (!ok) faults.push(`keyboard: ${did}`)
})
const a = report.aria
const ariaOk = a.tablist === 'tablist' && a.tabs.length === 3 && a.tabs.every((t, i) => t.tag === 'BUTTON' && a.panels[i].role === 'tabpanel' && a.panels[i].labelledby === t.id)
console.log(`aria: ${ariaOk ? 'ok' : 'BAD'} ${JSON.stringify(a)}`)
if (report.snapshot) console.log('aria snapshot:\n' + report.snapshot)
if (!ariaOk) faults.push('aria: a tab and its page do not name each other')
console.log(`body: scrollHeight ${report.body?.scrollHeight} in clientHeight ${report.body?.clientHeight}; reading ended at ${report.readingGone} ms; settled ${report.settled}`)
for (const c of report.controls) console.log(`  ${moved(c) ? 'MOVED' : 'still'}  ${c.key}  appeared ${c.appeared} ms  at ${JSON.stringify(c.first)}${moved(c) ? `  max dx,dy,dw,dh ${JSON.stringify(c.max)}  changes ${JSON.stringify(c.changes)}` : ''}`)
if (!report.settled) console.log('NOTE: not settled within 25 s; movement after the cut is not measured')
if (movers.length || faults.length) {
  if (movers.length) console.log(`VERDICT moved: ${movers.map((m) => `${m.key} ${JSON.stringify(m.max)}`).join('; ')}`)
  if (faults.length) console.log(`VERDICT faults: ${faults.join('; ')}`)
  process.exit(1)
}
console.log(`VERDICT still: ${report.controls.length} controls and the popup held still from first frame through the page walk${fake ? ` and ${report.pager.steps.length} pager pages` : ''}; no page scrolled; the keyboard and the tab names are as the Options tabs`)
