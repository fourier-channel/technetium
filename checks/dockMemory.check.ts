// L29b (LAUNCH_POLISH_PLAN): the docked conversation is REMEMBERED with the
// layout, so a reload that restores the dock's leaf open also restores what
// was in it. Before, the leaf came back open (the layout is in account data)
// with nothing drawn in it, and the dividers could not pass the empty leaf.
// TC_PANELS 4: a saved layout's open DM stays as saved until the person
// closes it or chooses.
//
// Two halves: the store keeps the room id (presets.ts), and one pure decision
// says what a load does with it (ui/dockMemory.ts). The decision is proved
// over its whole input space below.
import { readStore, writeStore, emptyStore } from '../src/ui/presets.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -- ' + JSON.stringify(extra))) }
}

const ROOM = '!AbCdEf123:41chan.net'

// --- the store keeps the docked conversation --------------------------------
{
  const s = readStore({ code: '123456789', dock: ROOM }) as unknown as Record<string, unknown>
  check('a remembered dock room is read from account data', s.dock === ROOM, s.dock)
  const back = readStore(writeStore({ ...emptyStore(), dock: ROOM } as never)) as unknown as Record<string, unknown>
  check('a remembered dock room round-trips through write and read', back.dock === ROOM, back.dock)
  check('an account with no dock field reads as nothing remembered',
    (readStore({ code: '123456789' }) as unknown as Record<string, unknown>).dock === null)
  for (const junk of [42, '', 'not-a-room', '#alias:41chan.net', '!nocolon', '! space:41chan.net', '!' + 'x'.repeat(300) + ':41chan.net', null, {}]) {
    check(`junk in the dock field reads as nothing remembered: ${JSON.stringify(junk).slice(0, 30)}`,
      (readStore({ code: '123456789', dock: junk }) as unknown as Record<string, unknown>).dock === null)
  }
  check('the empty store remembers nothing', (emptyStore() as unknown as Record<string, unknown>).dock === null)
}

// --- what a load does with it -----------------------------------------------
type Room = 'unknown' | { joined: boolean; direct: boolean }
type Verdict = { kind: 'none' } | { kind: 'wait' } | { kind: 'restore'; roomId: string } | { kind: 'close' } | { kind: 'forget'; close: boolean }
type Decide = (i: { docked: boolean; remembered: string | null; room: Room; leafOpen: boolean }) => Verdict

const mod = await import('../src/ui/dockMemory.ts').catch((e: unknown) => {
  console.log('  (ui/dockMemory.ts did not load: ' + String(e).split('\n')[0] + ')')
  return null
})
const decide = (mod as { restoreDock?: Decide } | null)?.restoreDock
check('the dock decision exists (ui/dockMemory.ts restoreDock)', typeof decide === 'function')

if (decide) {
  const rooms: Room[] = ['unknown', { joined: true, direct: true }, { joined: false, direct: true }, { joined: true, direct: false }, { joined: false, direct: false }]
  let cases = 0
  for (const docked of [false, true]) for (const remembered of [null, ROOM]) for (const room of rooms) for (const leafOpen of [false, true]) {
    cases++
    const v = decide({ docked, remembered, room, leafOpen })
    const label = JSON.stringify({ docked, remembered: !!remembered, room, leafOpen })
    let want: Verdict
    // A conversation already in the dock is this tab's live choice: a load
    // never replaces it.
    if (docked) want = { kind: 'none' }
    // Nothing remembered (every account before this fix): an open leaf has
    // nothing to draw, and an empty open leaf is the defect. Closed.
    else if (!remembered) want = leafOpen ? { kind: 'close' } : { kind: 'none' }
    // Remembered, but the room has not arrived yet: wait for it rather than
    // close a leaf that is about to be filled.
    else if (room === 'unknown') want = { kind: 'wait' }
    // Still a DM you are in: back in the dock, whether the leaf is open or
    // shut (shut, it is the DM tab on the strip, as before the reload).
    else if (room.joined && room.direct) want = { kind: 'restore', roomId: remembered }
    // Left, or no longer a DM: forgotten, and an open leaf closes with it.
    else want = { kind: 'forget', close: leafOpen }
    check('decision ' + label, JSON.stringify(v) === JSON.stringify(want), v)
  }
  check('the decision was asked every case (2 x 2 x 5 x 2)', cases === 40, cases)
}

if (failures) { console.log(`dockMemory: ${failures} FAIL`); process.exit(1) }
console.log('dockMemory: all ok')
