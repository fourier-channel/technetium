// Launch polish L12-L30 on the served page (tc.143), signed in as tcprobe.
//
//   PLAYWRIGHT_CORE=<playwright-core dir> node tools/probe/polish-live.mjs <origin/> [firefox|chromium] [stage]
//
// Setup goes through the homeserver API from inside the page, with the
// session the page itself holds: the token never leaves the page, is never
// printed. It writes nothing into any room; it reads no message
// text. No screenshot of a timeline.
// Signs out at the end (probeRun), on failure too.
import { createRequire } from 'node:module'
import { probeRun } from './tcprobe.mjs'

const core = process.env.PLAYWRIGHT_CORE
if (!core) { console.error('set PLAYWRIGHT_CORE to a playwright-core directory'); process.exit(2) }
const pw = createRequire(import.meta.url)(core)
const [base, engine = 'firefox', stage = 'shape'] = process.argv.slice(2)
if (!base || !base.endsWith('/')) { console.error('usage: polish-live.mjs <origin/> [engine] [stage]'); process.exit(2) }

// One homeserver call from inside the page. Answers the parsed body.
export async function api(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const s = JSON.parse(localStorage.getItem('matrix-client:session'))
    const r = await fetch(s.homeserverUrl.replace(/\/$/, '') + path, {
      method, headers: { Authorization: 'Bearer ' + s.accessToken, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const t = await r.text()
    let j; try { j = JSON.parse(t) } catch { j = { raw: t.slice(0, 200) } }
    return { status: r.status, body: j }
  }, { method, path, body })
}
const me = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('matrix-client:session')).userId)

// tcprobe may not create rooms (the homeserver answers 403), so the probe
// works in what it is already in: the auto-joined spaces and their rooms.
async function joinedRooms(page) {
  const joined = await api(page, 'GET', '/_matrix/client/v3/joined_rooms')
  const rooms = []
  for (const id of joined.body.joined_rooms ?? []) {
    const c = await api(page, 'GET', `/_matrix/client/v3/rooms/${encodeURIComponent(id)}/state/m.room.create/`)
    rooms.push({ id, space: c.body.type === 'm.space' })
  }
  return rooms
}

const launch = engine === 'firefox'
  ? { headless: true, firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5 } } : { headless: true }
const browserType = pw[engine]
const out = await probeRun(browserType, base, async (page) => {
  const release = await page.evaluate(() => fetch('/release.json').then((r) => r.json()).catch(() => null))
  console.log('engine:', engine, ' release:', JSON.stringify(release))
  const uid = await me(page)
  const rooms = await joinedRooms(page)
  console.log('joined:', rooms.length, ' spaces:', rooms.filter((r) => r.space).length)
  const stages = await import('./polish-live-stages.mjs')
  return stages[stage](page, { rooms, uid, api: (m, p, b) => api(page, m, p, b), base })
}, { launch, context: { viewport: { width: 1400, height: 900 } } })
console.log('result:', JSON.stringify(out))
