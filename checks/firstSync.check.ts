// The wait for the first sync settles on the state that decides it, however
// many states come first (src/client/firstSync.ts). It ends the boot sweep:
// a wait that never settles is a loader that never ends.
//
// The case that was broken: sliding sync reports a failed first request as
// RECONNECTING, then PREPARED once a retry succeeds. A wait that heard only
// the first state never settled, and the shell stayed 'syncing' forever.
import { firstSyncVerdict, waitForFirstSync } from '../src/client/firstSync.ts'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// A fake client: emits states in order, counts live listeners.
function fake() {
  const ls = new Set<(s: string) => void>()
  return {
    listen: (fn: (s: string) => void) => { ls.add(fn); return () => { ls.delete(fn) } },
    emit: (s: string) => { for (const fn of [...ls]) fn(s) },
    live: () => ls.size,
  }
}
// What a promise has done by the time queued microtasks have run.
async function outcome(p: Promise<void>): Promise<'resolved' | 'rejected' | 'pending'> {
  let o: 'resolved' | 'rejected' | 'pending' = 'pending'
  p.then(() => { o = 'resolved' }, () => { o = 'rejected' })
  await new Promise((r) => setTimeout(r, 0))
  return o
}

console.log('\n-- the verdict per state --')
check('PREPARED is ready', firstSyncVerdict('PREPARED') === 'ready')
check('ERROR is failed', firstSyncVerdict('ERROR') === 'failed')
for (const s of ['RECONNECTING', 'SYNCING', 'CATCHUP', 'STOPPED', '']) {
  check(`${s || '(empty)'} waits`, firstSyncVerdict(s) === 'wait')
}

console.log('\n-- the wait --')
{
  const f = fake()
  const p = waitForFirstSync(f.listen)
  f.emit('RECONNECTING')
  check('RECONNECTING first leaves it waiting, still listening',
    (await outcome(p)) === 'pending' && f.live() === 1)
  f.emit('PREPARED')
  check('PREPARED after RECONNECTING settles it ready (the hang that was)',
    (await outcome(p)) === 'resolved')
  check('and the listener is gone once settled', f.live() === 0, f.live())
}
{
  const f = fake()
  const p = waitForFirstSync(f.listen)
  f.emit('PREPARED')
  check('PREPARED first settles it ready', (await outcome(p)) === 'resolved' && f.live() === 0)
}
{
  const f = fake()
  const p = waitForFirstSync(f.listen)
  f.emit('RECONNECTING'); f.emit('RECONNECTING'); f.emit('ERROR')
  check('ERROR after retries settles it failed, and it stops listening',
    (await outcome(p)) === 'rejected' && f.live() === 0)
  f.emit('PREPARED')
  check('a later PREPARED changes nothing', (await outcome(p)) === 'rejected')
}
{
  // A listener that hears its answer while it is being added.
  let removed = 0
  const p = waitForFirstSync((fn) => { fn('PREPARED'); return () => { removed++ } })
  check('an answer heard during listen still settles and removes the listener',
    (await outcome(p)) === 'resolved' && removed === 1, removed)
}

if (failures > 0) {
  console.log(`\n${failures} FAILED`)
  process.exit(1)
}
console.log('\nALL CHECKS PASSED')
