// Signing another session out ends the MAS browser session it came through.
//
// Ending an OAuth session kills its tokens and nothing else: the browser it
// was signed in on keeps its MAS cookie, and the next person to press Sign
// in there is let straight back in, to a new device on the same account. So
// the batch sign-out lists each OAuth session's browser session and ends it
// too -- except where a session that stays (this one above all) came through
// the same browser. Everything here runs on made-up ids against a fake
// GraphQL endpoint; nothing leaves the process.
import { readFileSync } from 'node:fs'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// Loaded as namespaces so a missing export is a FAIL line, not a crash.
const plan = (await import('../src/client/sessionPurgePlan.ts')) as Record<string, unknown>
const mas = (await import('../src/client/masSessions.ts')) as Record<string, unknown>

interface Sess { id: string; kind: 'compat' | 'oauth'; deviceId: string | null; label: string; lastActiveAt: string | null; browserSessionId?: string | null }
const s = (id: string, deviceId: string | null, browserSessionId: string | null, kind: 'compat' | 'oauth' = 'oauth'): Sess =>
  ({ id, kind, deviceId, label: 'Made-up', lastActiveAt: null, browserSessionId })

// -- the plan: which browsers a batch ends --
type BrowserPlan = { end: string[]; kept: number }
const browserPlan = plan.browserPlan as ((ending: Sess[], all: Sess[]) => BrowserPlan) | undefined
check('the purge plan names the browser sessions a batch ends', typeof browserPlan === 'function')
if (typeof browserPlan === 'function') {
  const mine = s('o-mine', 'DEVMINE', 'b-mine')
  const a = s('o-a', 'DEVA', 'b-1')
  const b = s('o-b', 'DEVB', 'b-1')
  const c = s('o-c', 'DEVC', 'b-2')
  const shared = s('o-d', 'DEVD', 'b-mine')
  const compat = s('c-e', 'DEVE', null, 'compat')
  const all = [mine, a, b, c, shared, compat]
  const others = all.filter((x) => x !== mine)
  const p = browserPlan(others, all)
  check('each distinct browser of the sessions ended, once', JSON.stringify([...p.end].sort()) === JSON.stringify(['b-1', 'b-2']), p)
  check('never the browser this session came through, even when another session shares it', !p.end.includes('b-mine') && p.kept === 1, p)
  const some = browserPlan([a, c], all)
  check('a browser a kept session also came through stays, and is counted', JSON.stringify(some.end) === JSON.stringify(['b-2']) && some.kept === 1, some)
  const none = browserPlan([compat], all)
  check('sessions without a browser session end no browser', none.end.length === 0 && none.kept === 0, none)
}

// -- the confirmation says what the press ends --
const confirm = plan.purgeConfirmLine as (n: number, b?: BrowserPlan) => string
check('the confirmation says the browser is signed out too', /browser .*signed out too/.test(confirm(1, { end: ['b-1'], kept: 0 })), confirm(1, { end: ['b-1'], kept: 0 }))
check('and names a browser that stays signed in', /stays signed in/.test(confirm(2, { end: [], kept: 1 })))
check('and says nothing of browsers when none is touched', !/browser/.test(confirm(3)))

// -- the wire: listed, then ended, against a fake MAS --
interface Call { query: string; variables: Record<string, unknown> }
const calls: Call[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
  const body = JSON.parse(init?.body ?? '{}') as Call
  calls.push(body)
  const q = body.query
  const page = <N>(nodes: N[]) => ({ edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } })
  let data: unknown
  if (/compatSessions\(/.test(q)) data = { viewer: { __typename: 'User', compatSessions: page([]) } }
  else if (/oauth2Sessions\(/.test(q)) {
    const n = (id: string, dev: string, bs: { id: string; finishedAt: string | null } | null) =>
      ({ id, scope: `urn:matrix:org.matrix.msc2967.client:device:${dev}`, humanName: null, lastActiveAt: null, createdAt: '2026-01-01T00:00:00Z', userAgent: null, client: { clientName: 'Made-up' }, browserSession: bs })
    data = { viewer: { __typename: 'User', oauth2Sessions: page([
      n('o-live', 'DEVL', { id: 'b-live', finishedAt: null }),
      n('o-done', 'DEVF', { id: 'b-done', finishedAt: '2026-01-02T00:00:00Z' }),
      n('o-none', 'DEVN', null),
    ]) } }
  } else if (/endOauth2Session/.test(q)) data = { endOauth2Session: { status: 'ENDED' } }
  else if (/endCompatSession/.test(q)) data = { endCompatSession: { status: 'ENDED' } }
  else if (/endBrowserSession/.test(q)) data = { endBrowserSession: { status: body.variables.id === 'b-refused' ? 'NOT_FOUND' : 'ENDED' } }
  else data = null
  return { status: 200, ok: true, json: async () => ({ data }) }
}) as unknown as typeof fetch

const src = { get: () => 'made-up-token', refresh: async () => {} }
try {
  const listSessions = mas.listSessions as (i: string, t: typeof src) => Promise<Sess[] | string>
  const listed = await listSessions('https://mas.invalid/', src)
  const byId = Array.isArray(listed) ? Object.fromEntries(listed.map((x) => [x.id, x.browserSessionId ?? null])) : {}
  check('the list asks MAS which browser session each sign-in came through',
    calls.some((c) => /oauth2Sessions\(/.test(c.query) && /browserSession \{ id finishedAt \}/.test(c.query)))
  check('and carries the id of a browser session still active', byId['o-live'] === 'b-live', byId)
  check('but not of one already finished, nor where there is none', byId['o-done'] === null && byId['o-none'] === null, byId)

  calls.length = 0
  const endSessions = mas.endSessions as (i: string, t: typeof src, s: Sess[], b?: string[]) => Promise<Record<string, number>>
  const r = await endSessions('https://mas.invalid/', src, [s('o-1', 'D1', 'b-1'), s('c-2', 'D2', null, 'compat')], ['b-1', 'b-refused'])
  const ended = calls.filter((c) => /endBrowserSession/.test(c.query)).map((c) => c.variables.id)
  check('ending the batch ends each browser session given, one call each', JSON.stringify(ended) === JSON.stringify(['b-1', 'b-refused']), ended)
  check('after the sessions themselves', calls.findIndex((c) => /endBrowserSession/.test(c.query)) === 2, calls.map((c) => c.query.slice(0, 40)))
  check('and counts what MAS ended and what it refused', r.ended === 2 && r.failed === 0 && r.browsersEnded === 1 && r.browsersFailed === 1, r)
} finally {
  globalThis.fetch = realFetch
}

// -- the page hands the plan to the call --
const ui = readFileSync(new URL('../src/ui/EncryptionOptions.tsx', import.meta.url), 'utf8')
check('Manage session ends the planned browsers with the sessions',
  /browserPlan\(purgeList, sessions\)/.test(ui) && /endSessions\(masIssuer, clientTokenSource\(client\), purgeList, purgeBrowsers\.end\)/.test(ui))
check('and its confirmation is told them', /purgeConfirmLine\(purgeList\.length, purgeBrowsers\)/.test(ui))
const signOut = readFileSync(new URL('../src/client/signOut.ts', import.meta.url), 'utf8')
check('one endBrowserSession mutation, shared with Log out', !/endBrowserSession\(/.test(signOut) && /END_BROWSER/.test(signOut))

if (failures > 0) { console.log(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nall sessionBrowsers checks passed')
