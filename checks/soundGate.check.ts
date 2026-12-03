// Checks for when the page may make a sound (client/soundGate.ts).
//
// The Developer, 2026-12-03: a sound played as the page loaded, with nothing
// new. The pin is the first block: a load with unread backlog plays nothing,
// and a message after the load plays one chime. The rest hold the reconnect,
// the unfold and the newcomer static to the same rule.
import { readFileSync } from 'node:fs'
import {
  CLOSED,
  NO_CHIME_MEMORY,
  SOUND_SETTLE_MS,
  chimeStep,
  gateOpen,
  gateStep,
  happenedWhileLive,
  soundGate,
  watchSoundGate,
  type ChimeMemory,
  type Gate,
} from '../src/client/soundGate.ts'
import type { NotifMap } from '../src/client/notificationCounts.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

const counts = (rooms: Record<string, [total: number, highlight: number]>): NotifMap =>
  new Map(Object.entries(rooms).map(([id, [total, highlight]]) => [id, { total, highlight }]))
const ctx = { isMutedNow: () => false, lookingAt: new Set<string>() }

// A page's life as a script: sync states and counts answers, each at a time.
type Step = { at: number; sync: string } | { at: number; answer: NotifMap; askedAt?: number }
function play(script: Step[]): string[] {
  let g: Gate = CLOSED
  let mem: ChimeMemory = NO_CHIME_MEMORY
  const heard: string[] = []
  for (const s of script) {
    if ('sync' in s) { g = gateStep(g, s.sync, s.at); continue }
    const r = chimeStep(mem, s.answer, s.askedAt ?? s.at, g, s.at, ctx)
    mem = r.mem
    if (r.kind) heard.push(`${s.at}:${r.kind}`)
  }
  return heard
}
const backlog = counts({ a: [12, 0], b: [3, 2], c: [1, 0] })

console.log('\n-- the pin: a load with unread backlog --')
{
  const load: Step[] = [
    { at: 0, answer: backlog }, // asked as the client opened, before any sync
    { at: 400, sync: 'PREPARED' },
    { at: 900, answer: backlog }, // the first answer asked while live: the baseline
    { at: 1200, sync: 'SYNCING' },
    { at: 2500, answer: counts({ a: [14, 0], b: [3, 2], c: [1, 0] }) }, // settling: moves the baseline only
    { at: 30_000, answer: counts({ a: [14, 0], b: [3, 2], c: [1, 0] }) }, // the backstop tick, nothing new
  ]
  const heard = play(load)
  check('a load with unread backlog plays nothing', heard.length === 0, heard)
  const later = play([...load, { at: 41_000, answer: counts({ a: [14, 0], b: [3, 2], c: [1, 0], d: [1, 0] }) }])
  check('a new message after the load plays one chime', later.join() === '41000:unread', later)
  const mention = play([...load, { at: 41_000, answer: counts({ a: [14, 0], b: [4, 3], c: [1, 0] }) }])
  check('a new mention after the load plays one highlight', mention.join() === '41000:highlight', mention)
}
{
  // An answer asked before the sync went live and landing after it is true of
  // the past: it is no baseline, so the next answer is.
  const heard = play([
    { at: 400, sync: 'PREPARED' },
    { at: 600, answer: counts({}), askedAt: 0 },
    { at: 5_000, answer: backlog },
    { at: 9_000, answer: backlog },
  ])
  check('an answer asked before the sync went live is not the baseline', heard.length === 0, heard)
}
{
  const heard = play([
    { at: 0, answer: counts({}) },
    { at: 2_000, answer: backlog },
    { at: 9_000, answer: counts({ a: [12, 0], b: [3, 2], c: [1, 0], z: [1, 1] }) },
  ])
  check('nothing at all before the sync is live', heard.length === 0, heard)
}

{
  // Sliding sync keeps delivering the backlog for a while after its first
  // complete answer: what trickles in while settling is part of the load.
  const heard = play([
    { at: 400, sync: 'PREPARED' },
    { at: 900, answer: backlog },
    { at: 2_400, answer: counts({ a: [12, 0], b: [4, 3], c: [1, 0], e: [2, 0] }) },
    { at: 3_000, answer: counts({ a: [12, 0], b: [4, 3], c: [1, 0], e: [2, 0] }) },
  ])
  check('a new room and a mention arriving while settling play nothing', heard.length === 0, heard)
}

console.log('\n-- a reconnect catching up --')
{
  const live: Step[] = [
    { at: 0, sync: 'PREPARED' },
    { at: 500, answer: counts({ a: [1, 0] }) },
    { at: 10_000, answer: counts({ a: [1, 0] }) },
  ]
  const heard = play([
    ...live,
    { at: 20_000, sync: 'RECONNECTING' },
    { at: 21_000, sync: 'ERROR' },
    { at: 60_000, sync: 'SYNCING' },
    // What arrived while the connection was down, in the first answers back.
    { at: 60_800, answer: counts({ a: [5, 1], b: [2, 0] }) },
    { at: 62_000, answer: counts({ a: [6, 1], b: [2, 0] }) },
    { at: 90_000, answer: counts({ a: [6, 1], b: [2, 0] }) },
  ])
  check('a reconnect catch-up plays nothing', heard.length === 0, heard)
  const after = play([
    ...live,
    { at: 20_000, sync: 'RECONNECTING' },
    { at: 60_000, sync: 'SYNCING' },
    { at: 60_800, answer: counts({ a: [5, 1], b: [2, 0] }) },
    { at: 70_000, answer: counts({ a: [5, 1], b: [2, 0], c: [1, 0] }) },
  ])
  check('a message after the reconnect settles plays one chime', after.join() === '70000:unread', after)
  const stale = play([
    ...live,
    { at: 20_000, sync: 'RECONNECTING' },
    { at: 60_000, sync: 'SYNCING' },
    // Asked before the drop, answered after: no baseline.
    { at: 60_100, answer: counts({ a: [1, 0] }), askedAt: 19_000 },
    { at: 66_000, answer: counts({ a: [5, 1], b: [2, 0] }) },
    { at: 70_000, answer: counts({ a: [5, 1], b: [2, 0] }) },
  ])
  check('an answer from before the drop is no baseline after it', stale.length === 0, stale)
  const catchup = play([
    ...live,
    { at: 20_000, sync: 'CATCHUP' },
    { at: 25_000, answer: counts({ a: [3, 1] }) },
    { at: 26_000, sync: 'SYNCING' },
    { at: 26_500, answer: counts({ a: [3, 1] }) },
    { at: 40_000, answer: counts({ a: [3, 1] }) },
  ])
  check('classic sync CATCHUP is not live either', catchup.length === 0, catchup)
}

console.log('\n-- the gate --')
{
  let g = gateStep(CLOSED, 'PREPARED', 1000)
  check('live from PREPARED, epoch 1', g.live && g.since === 1000 && g.epoch === 1, g)
  check('closed while settling', !gateOpen(g, 1000 + SOUND_SETTLE_MS - 1))
  check('open once settled', gateOpen(g, 1000 + SOUND_SETTLE_MS))
  const same = gateStep(g, 'SYNCING', 5000)
  check('SYNCING after PREPARED keeps the same epoch and start', same === g)
  g = gateStep(g, 'RECONNECTING', 6000)
  check('RECONNECTING closes, epoch kept', !g.live && g.since === null && g.epoch === 1, g)
  check('ERROR keeps it closed', gateStep(g, 'ERROR', 6500) === g)
  g = gateStep(g, 'SYNCING', 9000)
  check('live again is a new epoch, settling again', g.live && g.epoch === 2 && !gateOpen(g, 9000 + 100), g)
  for (const s of ['STOPPED', 'CATCHUP', 'ERROR', 'RECONNECTING', null, undefined, '']) {
    check(`state ${String(s)} is not live`, !gateStep(CLOSED, s, 0).live)
  }
}

console.log('\n-- happenedWhileLive (the newcomer static) --')
{
  const g = gateStep(CLOSED, 'PREPARED', 10_000)
  const open = 10_000 + SOUND_SETTLE_MS + 1
  check('a join after the sync went live is new', happenedWhileLive(g, 20_000, open))
  check('a join from before the load is not', !happenedWhileLive(g, 9_999, open))
  check('a join with no timestamp is not', !happenedWhileLive(g, undefined, open))
  check('nothing while settling, even a fresh join', !happenedWhileLive(g, 11_000, 11_500))
  check('nothing while closed', !happenedWhileLive(gateStep(g, 'ERROR', 20_000), 20_500, 25_000))
}

console.log('\n-- a random life never chimes for the past --')
{
  // Property: a chime only ever sounds with the gate open, and only from a
  // baseline asked during the same live period. Seeded, so a failure repeats.
  let seed = 41
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  const states = ['PREPARED', 'SYNCING', 'SYNCING', 'SYNCING', 'RECONNECTING', 'ERROR', 'CATCHUP']
  let bad = 0
  let chimes = 0
  for (let run = 0; run < 300; run++) {
    let g: Gate = CLOSED
    let mem: ChimeMemory = NO_CHIME_MEMORY
    let t = 0
    let total = 0
    for (let i = 0; i < 80; i++) {
      t += Math.floor(rnd() * 4000)
      if (rnd() < 0.25) { g = gateStep(g, states[Math.floor(rnd() * states.length)], t); continue }
      if (rnd() < 0.5) total += 1
      const askedAt = t - Math.floor(rnd() * 3000)
      const before = mem
      const r = chimeStep(mem, counts(total ? { a: [total, 0] } : {}), askedAt, g, t, ctx)
      if (r.kind) {
        chimes++
        if (!gateOpen(g, t) || before.epoch !== g.epoch || before.base === null || askedAt < (g.since ?? Infinity)) bad++
      }
      mem = r.mem
      if (rnd() < 0.1) total = 0 // read
    }
  }
  check('no chime from outside an open gate or across an epoch', bad === 0, { bad })
  check('and the property was exercised', chimes > 20, { chimes })
}

console.log('\n-- the live copy follows a client --')
{
  const listeners = new Set<(s: string) => void>()
  let state: string | null = null
  let t = 0
  const fake = {
    getSyncState: () => state,
    on: (_e: never, fn: (s: string) => void) => listeners.add(fn),
    off: (_e: never, fn: (s: string) => void) => listeners.delete(fn),
  }
  const stop = watchSoundGate(fake, 'sync', () => t)
  check('closed before any sync', !soundGate().live)
  t = 100; for (const fn of listeners) fn('PREPARED')
  check('live on PREPARED', soundGate().live && soundGate().since === 100)
  stop()
  check('stopping unhooks and closes', listeners.size === 0 && !soundGate().live)
  state = 'SYNCING'; t = 500
  const stop2 = watchSoundGate(fake, 'sync', () => t)
  check('a client already live counts from when watching began', soundGate().since === 500 && soundGate().epoch === 2, soundGate())
  stop2()
}

console.log('\n-- every sound goes through the gate --')
{
  const src = (p: string) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
  const nav = src('ui/NavTree.tsx')
  check('the unfold is voiced only for a list brought back with the gate open',
    /broughtBackRef\.current && gateOpen\(soundGate\(\), Date\.now\(\)\)/.test(nav) && /voiced \? unfoldCuePlan/.test(nav))
  const ml = src('ui/MemberList.tsx')
  check('the static needs a join that happened while live', /happenedWhileLive\(gate,/.test(ml) && /if \(!arrived\) return/.test(ml))
  const nc = src('ui/NotificationChime.tsx')
  check('the chime decides through chimeStep, from answers', /onCountsAnswer\(/.test(nc) && /chimeStep\(/.test(nc) && !/decideChimes\(/.test(nc))
}

if (failures) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
