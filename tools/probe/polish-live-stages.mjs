// Stages of polish-live.mjs. Each answers a small JSON of facts.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Structure only: class names and counts, no words.
export async function shape(page) {
  await sleep(4000)
  return page.evaluate(() => {
    const cls = new Map()
    for (const el of document.querySelectorAll('[class]')) for (const c of el.classList) if (c.startsWith('tc-')) cls.set(c, (cls.get(c) ?? 0) + 1)
    const aria = [...document.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')).slice(0, 60)
    return { classes: [...cls.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([c, n]) => c + ':' + n).join(' '), buttons: aria.join(' | ') }
  })
}

// L29 / tc.133: a held drag of each divider, there and back, in steps.
// At each step: how far the wall moved against the hand, the resizing flag,
// and the name card's height and pill rows (they flipped at 300px before).
// Then a screenshot of the home screen (no room open: no timeline in it).
async function dragOne(page, idx, path) {
  const divs = await page.$$eval('.tc-divider', (ds) => ds.map((d) => { const r = d.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] }))
  const d = divs.sort((a, b) => a[0] - b[0])[idx]
  const x0 = d[0] + d[2] / 2, y = d[1] + 200 // well above the fold tab at the middle
  const wallAt = () => page.$$eval('.tc-divider', (ds, i) => ds.map((e) => e.getBoundingClientRect().x).sort((a, b) => a - b)[i], idx)
  const card = () => page.evaluate(() => {
    const c = document.querySelector('.tc-me-card'), a = document.querySelector('.tc-me-actions')
    const tops = a ? new Set([...a.children].map((e) => Math.round(e.getBoundingClientRect().top))).size : -1
    return [c ? Math.round(c.getBoundingClientRect().height * 10) / 10 : -1, tops, Math.round(document.querySelector('.tc-me')?.getBoundingClientRect().width ?? -1)]
  })
  const steps = []
  await page.mouse.move(x0, y)
  await page.mouse.down()
  for (const dx of path) {
    await page.mouse.move(x0 + dx, y, { steps: 3 })
    await sleep(100)
    const resizing = await page.evaluate(() => !!document.querySelector('[data-tc-resizing]'))
    steps.push([dx, Math.round((await wallAt()) - d[0]), resizing ? 1 : 0, ...(await card())])
  }
  await page.mouse.up()
  await sleep(400)
  const resizingAfter = await page.evaluate(() => !!document.querySelector('[data-tc-resizing]'))
  return { startX: Math.round(d[0]), steps, settled: Math.round((await wallAt()) - d[0]), resizingAfter }
}
export async function drag(page) {
  await sleep(4000)
  const shot = process.env.PROBE_SHOT
  if (shot) await page.screenshot({ path: shot + '-home.png' })
  const left = await dragOne(page, 0, [20, 40, 60, 80, 120, 200, 120, 60, 20, -20, -60, -120, 0])
  const right = await dragOne(page, 1, [-20, -60, -120, -200, -120, 0, 40, 0])
  if (shot) await page.screenshot({ path: shot + '-dragged.png' })
  return { cols: '[hand dx, wall dx, resizing, card h, pill rows, card w]', left, right }
}

// Who each joined room holds (user ids only) and whether the probe may post.
export async function rooms(page, ctx) {
  const out = []
  for (const r of ctx.rooms) {
    const m = await ctx.api('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(r.id)}/joined_members`)
    const pl = await ctx.api('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(r.id)}/state/m.room.power_levels/`)
    out.push({ room: r.id.slice(0, 6), members: Object.keys(m.body.joined ?? {}), myLevel: pl.body.users?.[ctx.uid] ?? pl.body.users_default ?? 0 })
  }
  return out
}

// The layout as drawn: every absolutely placed box at least 60px on a side,
// with its class and rect; and each joined room's name (a name, not text).
export async function panes(page, { rooms, api }) {
  await sleep(4000)
  const boxes = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect()
    return cs.position === 'absolute' && r.width >= 60 && r.height >= 60 && /tc-/.test(e.className || '')
  }).slice(0, 40).map((e) => { const r = e.getBoundingClientRect(); return [String(e.className).slice(0, 60), Math.round(r.x), Math.round(r.width), Math.round(r.y), Math.round(r.height)] }))
  const names = []
  for (const r of rooms) {
    const n = await api('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(r.id)}/state/m.room.name/`)
    names.push([r.id.slice(0, 6), n.status, n.body?.name ?? null])
  }
  return { boxes, names }
}

const rect = (r) => r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
// What appeared: new elements with a tc- class that were not there before.
async function snapshotClasses(page) {
  return page.evaluate(() => [...document.querySelectorAll('[class*="tc-"]')].map((e) => String(e.className)))
}
async function appeared(page, before) {
  const now = await snapshotClasses(page), had = new Set(before)
  return [...new Set(now.filter((c) => !had.has(c)))].slice(0, 12).map((c) => c.slice(0, 70))
}
async function clickText(page, re, opts = {}) {
  const h = await page.evaluateHandle((src) => {
    const rx = new RegExp(src, 'i')
    // the smallest visible element whose own text matches: the row, not its container
    const hits = [...document.querySelectorAll('button, [role="button"], a, li, div, span')].filter((e) => rx.test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0)
    hits.sort((a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.width * x.height - y.width * y.height })
    return hits[0] || null
  }, re.source)
  const el = h.asElement()
  if (!el) return null
  const r = await el.boundingBox()
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, opts)
  return r
}

// L13-L17 header and tab title; L20/L21 the settings box; L23 a person's
// left and right click in the member list; L30 the DM section opened.
// Screenshots show no room timeline: the home screen, the settings box, the
// person popups over the home screen.
export async function ui(page) {
  await sleep(4000)
  const shot = process.env.PROBE_SHOT
  const out = {}
  out.head = await page.evaluate(() => {
    const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] }
    const card = document.querySelector('.tc-me-card'), acts = document.querySelector('.tc-me-actions')
    const pills = acts ? [...acts.children].map((c) => [c.textContent.trim(), r(c), getComputedStyle(c).borderRadius]) : null
    const icon = document.querySelector('link[rel~="icon"]')
    return { title: document.title, icon: icon && icon.getAttribute('href'), card: r(card), cardBorder: card && getComputedStyle(card).borderTopWidth, pills }
  })
  // L30: the DM section, shut then opened
  let b = await snapshotClasses(page)
  out.dmOpen = await clickText(page, /direct messages\s*\d*$/) ? await appeared(page, b) : 'no dm section'
  out.dmRows = await page.evaluate(() => document.querySelectorAll('.tc-dm-row, [class*="tc-dm"] li, [class*="tc-dm"] button').length)
  if (shot) await page.screenshot({ path: shot + '-dm.png' })
  // L23: a person, left then right (Escape between)
  for (const [name, button] of [['left', 'left'], ['right', 'right']]) {
    b = await snapshotClasses(page)
    const r = await clickText(page, /Parity$/, { button })
    await sleep(800)
    out['person_' + name] = r ? await appeared(page, b) : 'no member row'
    if (shot) await page.screenshot({ path: `${shot}-person-${name}.png` })
    await page.keyboard.press('Escape'); await sleep(400)
  }
  // L20/L21: the settings box from the "options" pill
  b = await snapshotClasses(page)
  const r = await clickText(page, /^options$/)
  await sleep(1200)
  out.settingsNew = r ? await appeared(page, b) : 'no options pill'
  out.settings = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"], .tc-settings, [class*="tc-settings"]')
    if (!d) return null
    const cs = getComputedStyle(d), bb = d.getBoundingClientRect()
    const tabs = [...d.querySelectorAll('[role="tab"], [class*="tab"] button')].map((t) => t.textContent.trim()).slice(0, 12)
    return { cls: String(d.className).slice(0, 60), box: [Math.round(bb.width), Math.round(bb.height)], bg: cs.backgroundColor, radius: cs.borderRadius, tabs }
  })
  if (shot) await page.screenshot({ path: shot + '-settings.png' })
  await page.keyboard.press('Escape')
  return out
}

// The stored layout (account data), raw: decoded off-page with space.ts.
export async function layout(page, { uid, api }) {
  const r = await api('GET', `/_matrix/client/v3/user/${encodeURIComponent(uid)}/account_data/net.41chan.tc.layout`)
  return { status: r.status, content: r.body }
}

// Put the left divider back where a probe found it (PROBE_LEFT_X), then ui.
export async function restoreThenUi(page, ctx) {
  await sleep(4000)
  const want = Number(process.env.PROBE_LEFT_X || 0)
  if (want > 0) {
    const d = await page.$$eval('.tc-divider', (ds) => ds.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width] }).sort((a, b) => a[0] - b[0])[0])
    const x0 = d[0] + d[2] / 2, y = d[1] + 200
    await page.mouse.move(x0, y); await page.mouse.down()
    await page.mouse.move(x0 + (want - d[0]), y, { steps: 8 }); await page.mouse.up(); await sleep(1500)
  }
  const left = await page.$$eval('.tc-divider', (ds) => Math.round(Math.min(...ds.map((e) => e.getBoundingClientRect().x))))
  return { left, ...(await ui(page, ctx)) }
}

// Open a room by its face's title, read the scroller's scrollbar style, then
// left and right click a member by name. Styles and class names only: no
// message text, no screenshot of the timeline.
export async function room(page) {
  await sleep(5000)
  await clickText(page, /direct messages\s*\d*$/); await sleep(1500)
  const out = { titles: await page.$$eval('[aria-current], .tc-dm-waiting, [title]', (es) => es.filter((e) => e.closest('[class*="tc-dm"], [class*="tc-member"]')).map((e) => e.title).filter(Boolean).slice(0, 20)) }
  const face = page.locator('[title*="' + (process.env.PROBE_FACE || 'under construction') + '" i]').first()
  if (!(await face.count())) return out
  await face.click(); await sleep(4000)
  out.scrollers = await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return /auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 20 && e.clientHeight > 200 }).map((e) => { const s = getComputedStyle(e); const rules = []; for (const sh of document.styleSheets) { let rs; try { rs = sh.cssRules } catch { continue } for (const r of rs) { if (r.style && r.style.getPropertyValue('scrollbar-width') && r.selectorText && e.matches(r.selectorText)) rules.push(r.selectorText + ' -> ' + r.style.getPropertyValue('scrollbar-width')) } } return { cls: String(e.className), inline: e.getAttribute('style'), w: s.scrollbarWidth, c: s.scrollbarColor, h: e.clientHeight, rules } }))
  for (const button of ['left', 'right']) {
    const before = await snapshotClasses(page)
    const r = await clickText(page, /parity/i, { button, within: '.tc-members, [class*="tc-member"]' })
    await sleep(1500)
    out['person_' + button] = { clicked: r, appeared: await appeared(page, before) }
    await page.keyboard.press('Escape'); await sleep(800)
  }
  return out
}

// L23 on a member row: rows carry data-flip-id = the member's id. Left then
// right click on parity's row; report roles and labels that appeared, and the
// log's top edge against the window (L29b: an undrawn dock leaf).
export async function person(page) {
  await sleep(5000)
  await clickText(page, /direct messages\s*\d*$/); await sleep(1500)
  const face = page.locator('[title*="' + (process.env.PROBE_FACE || 'under construction') + '" i]').first()
  if (!(await face.count())) return { face: 'none' }
  await face.click(); await sleep(4000)
  const out = {}
  // L28: rows calling on this account, by attribute only (no text read).
  out.marked = await page.$$eval('[data-mentions-me="true"]', (es) => es.map((e) => { const s = getComputedStyle(e); return { ev: e.getAttribute('data-event-id') || e.id || null, bg: s.backgroundColor, bl: s.borderLeftWidth + ' ' + s.borderLeftColor, sh: s.boxShadow.slice(0, 60) } }))
  out.logTop = await page.evaluate(() => { const l = document.querySelector('.tc-log-scroll'); return l ? Math.round(l.getBoundingClientRect().top) : null })
  const who = process.env.PROBE_PERSON || '@parity:41chan.net'
  const row = page.locator('[data-flip-id="' + who + '"]')
  out.rows = await row.count()
  for (let i = 0; i < out.rows; i++) {
    const b = await row.nth(i).boundingBox()
    if (!b || b.y < 0 || b.y > 900 || b.width < 20) continue
    for (const button of ['left', 'right']) {
      const popups = () => page.$$eval('[role="menu"], [role="dialog"]', (es) => es.map((e) => (e.getAttribute('role') + ':' + (e.getAttribute('aria-label') || e.className)).slice(0, 80)))
      const before = await popups()
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button }); await sleep(1500)
      out['row' + i + '_' + button] = { at: [Math.round(b.x), Math.round(b.y)], before, after: await popups(), focus: await page.evaluate(() => { const a = document.activeElement; return a ? a.tagName + ':' + (a.getAttribute('role') || '') + ':' + (a.getAttribute('aria-label') || '').slice(0, 40) : null }) }
      await page.keyboard.press('Escape'); await sleep(800)
    }
    break
  }
  return out
}

// L12 and L25 in tcprobe's own room (a room whose only member is tcprobe):
// three lines of its own, the last mentioning parity by a matrix.to link.
// Reads row attributes only; clicks the mention; redacts the three lines.
export async function solo(page, ctx) {
  let rid = null; let name = null
  for (const r of ctx.rooms.filter((x) => !x.space)) {
    const m = await ctx.api('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(r.id)}/joined_members`)
    if (Object.keys(m.body.joined ?? {}).length !== 1) continue
    const n = await ctx.api('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(r.id)}/state/m.room.name/`)
    rid = r.id; name = n.body.name ?? null; break
  }
  if (!rid) return { solo: 'none' }
  const who = process.env.PROBE_PERSON || '@parity:41chan.net'
  const lines = [
    { msgtype: 'm.text', body: 'probe line one' },
    { msgtype: 'm.text', body: 'probe line two' },
    { msgtype: 'm.text', body: 'probe line three Parity', format: 'org.matrix.custom.html',
      formatted_body: 'probe line three <a href="https://matrix.to/#/' + who + '">Parity</a>', 'm.mentions': { user_ids: [who] } },
  ]
  await sleep(4000)
  const ids = []
  for (const [i, c] of lines.entries()) {
    const r = await ctx.api('PUT', `/_matrix/client/v3/rooms/${encodeURIComponent(rid)}/send/m.room.message/tc143-${Date.now()}-${i}`, c)
    ids.push(r.body.event_id); await sleep(700)
  }
  const out = { room: rid.slice(0, 6), named: !!name, ids: ids.map((x) => x && x.slice(0, 8)) }
  try {
    await clickText(page, /direct messages\s*\d*$/); await sleep(1500)
    // The room is unnamed, so try each face in the right panel's DM
    // section until the timeline holds the first probe line.
    const faces = await page.$$eval('[title]', (es) => es.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height } })
      .filter((b) => b.x > 900 && b.w >= 20 && b.w <= 64 && b.h >= 20 && b.h <= 64 && b.y > 0 && b.y < 900))
    out.face = 0
    for (const f of faces) {
      await page.mouse.click(f.x, f.y); await sleep(3000)
      out.face++
      if (await page.locator('[data-event-id="' + ids[0] + '"]').count()) break
    }
    if (!(await page.locator('[data-event-id="' + ids[0] + '"]').count())) { out.found = false; return out }
    await sleep(2000)
    out.rows = await page.evaluate((ids) => ids.map((id) => {
      const r = document.querySelector('[data-event-id="' + CSS.escape(id) + '"]')
      if (!r) return null
      const av = r.querySelector('.tc-row-av'); const b = r.querySelector('.tc-bubble, .tc-row-body')
      return { grouped: r.getAttribute('data-grouped'), speaker: r.getAttribute('data-speaker'),
        disc: !!(av && av.children.length && av.querySelector('*:not(.tc-face-flash)')), tail: b && b.getAttribute('data-tail'),
        avTop: av ? Math.round(av.getBoundingClientRect().top) : null, rowTop: Math.round(r.getBoundingClientRect().top) }
    }), ids)
    const link = page.locator('[data-event-id="' + ids[2] + '"] a').first()
    out.links = await link.count()
    if (out.links) {
      const url0 = page.url()
      for (const button of ['left', 'right']) {
        await link.click({ button }); await sleep(1500)
        out['mention_' + button] = { popups: await page.$$eval('[role="menu"], [role="dialog"]', (es) => es.map((e) => (e.getAttribute('role') + ':' + (e.getAttribute('aria-label') || '')).slice(0, 60))), samePage: page.url() === url0 }
        await page.keyboard.press('Escape'); await sleep(800)
      }
    }
    return out
  } finally {
    for (const [i, id] of ids.entries()) if (id) await ctx.api('PUT', `/_matrix/client/v3/rooms/${encodeURIComponent(rid)}/redact/${encodeURIComponent(id)}/tc143-r-${Date.now()}-${i}`, { reason: 'probe cleanup' })
    out.redacted = ids.filter(Boolean).length
  }
}

// L12 and L25 on a run of lines another account sent (PROBE_IDS, comma
// separated event ids, the last carrying a matrix.to link): attributes of
// each row, then a left and a right click on the link.
export async function run(page) {
  const ids = (process.env.PROBE_IDS || '').split(',').filter(Boolean)
  await sleep(5000)
  await clickText(page, /direct messages\s*\d*$/); await sleep(1500)
  const face = page.locator('[title*="' + (process.env.PROBE_FACE || 'under construction') + '" i]').first()
  if (!(await face.count())) return { face: 'none' }
  await face.click(); await sleep(5000)
  const out = {}
  out.rows = await page.evaluate((ids) => ids.map((id) => {
    const r = document.querySelector('[data-event-id="' + CSS.escape(id) + '"]')
    if (!r) return null
    const av = r.querySelector('.tc-row-av'); const b = r.querySelector('.tc-bubble, .tc-row-body')
    const disc = av ? av.querySelectorAll('img, svg, canvas, [style*="background"]').length : 0
    return { grouped: r.getAttribute('data-grouped'), speaker: r.getAttribute('data-speaker'), disc, avTitle: !!(av && av.getAttribute('title')),
      tail: b && b.getAttribute('data-tail'), avTop: av ? Math.round(av.getBoundingClientRect().top) : null, rowTop: Math.round(r.getBoundingClientRect().top) }
  }), ids)
  const link = page.locator('[data-event-id="' + ids[ids.length - 1] + '"] a').first()
  out.links = await link.count()
  if (out.links) {
    const url0 = page.url()
    for (const button of ['left', 'right']) {
      await link.click({ button }); await sleep(1500)
      out['mention_' + button] = { popups: await page.$$eval('[role="menu"], [role="dialog"]', (es) => es.map((e) => (e.getAttribute('role') + ':' + (e.getAttribute('aria-label') || '')).slice(0, 60))), samePage: page.url() === url0, pages: page.context().pages().length }
      await page.keyboard.press('Escape'); await sleep(800)
    }
  }
  return out
}

// L24: open Profile from the name card, pick an avatar shape that is not the
// current one, save; report the label picked and whether the panel settled.
// The second account's read is done outside the browser.
export async function look(page) {
  await sleep(5000)
  await page.locator('.tc-me-card').first().click(); await sleep(3000)
  const panel = page.locator('[aria-label="Profile"]').first()
  const out = { panel: await panel.count() }
  if (!out.panel) return out
  const shapes = panel.locator('[role="radio"][aria-checked="false"].tc-prof-swatch')
  out.choices = await shapes.count()
  if (!out.choices) return out
  const pick = shapes.first()
  out.picked = await pick.getAttribute('aria-label')
  await pick.click(); await sleep(800)
  const save = panel.locator('button.tc-pill[data-tone="go"]').first()
  out.saveEnabled = await save.isEnabled()
  await save.click(); await sleep(4000)
  out.saveEnabledAfter = await save.isEnabled()
  out.checkedNow = await panel.locator('[role="radio"][aria-checked="true"].tc-prof-swatch').first().getAttribute('aria-label')
  return out
}
