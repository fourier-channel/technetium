// Checks for tc-media-retry: a picture that failed in a gate outage heals ONCE
// by itself when the gate is back; a refusal that persists stays closed and
// visible; a refused token is renewed once per burst for the whole page, not
// once per picture and not once per token for ever (mediaRecovery.ts).
import { readFileSync } from 'node:fs'
import {
  createMediaRecovery, healableStatus, refusalStatus, renewAgain, transientStatus,
  PROBE_DELAYS_MS, RENEW_AGAIN_MS,
} from '../src/client/mediaRecovery.ts'
import { mediaErrorCopy } from '../src/client/mediaError.ts'

let failures = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) console.log('  ok   ' + name)
  else { failures++; console.log('  FAIL ' + name, extra ?? '') }
}

// A clock the check drives: timers fire only when advanced past.
function fakeTimers() {
  let now = 0
  let seq = 0
  const pending = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimeout(fn: () => void, ms: number) { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id },
    clearTimeout(h: unknown) { pending.delete(h as number) },
    count: () => pending.size,
    nextAt: () => Math.min(...[...pending.values()].map((p) => p.at)),
    async advance(ms: number) {
      const until = now + ms
      for (;;) {
        const due = [...pending.entries()].filter(([, p]) => p.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        pending.delete(due[0]); now = due[1].at; due[1].fn()
        await flush()
      }
      now = until
    },
  }
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

console.log('== which failures may heal')
check('no answer, 5xx and 429 are transient', transientStatus(null) && transientStatus(502) && transientStatus(503) && transientStatus(599) && transientStatus(429))
check('a refusal is 401 or 403, and is not transient', refusalStatus(401) && refusalStatus(403) && !transientStatus(401) && !transientStatus(403))
for (const s of [400, 404, 410, 413, 451]) check(`${s} never heals: it says the same thing next time`, !healableStatus(s))
for (const s of [null, 401, 403, 429, 500, 502, 503, 504]) check(`${s} may heal once`, healableStatus(s))
check('every healable status but 403 is one the card already offers to retry',
  [null, 401, 429, 500, 502, 503, 504].every((s) => mediaErrorCopy(s).retry))

console.log('== a refused token is renewed once per burst')
check('first refusal renews', renewAgain(null, 'A', 0))
check('a new token renews', renewAgain({ token: 'A', settledAt: 0 }, 'B', 1))
check('a burst shares the running renewal', !renewAgain({ token: 'A', settledAt: null }, 'A', 999_999))
check('and the one that just settled', !renewAgain({ token: 'A', settledAt: 1000 }, 'A', 1000 + RENEW_AGAIN_MS - 1))
check('the same token is asked again a burst later (a renewal in an outage is not remembered for ever)',
  renewAgain({ token: 'A', settledAt: 1000 }, 'A', 1000 + RENEW_AGAIN_MS))

console.log('== one recovery stream for the page')
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  let probes = 0
  const probe = (answers: (number | null)[]) => () => { probes++; return Promise.resolve(answers.shift() ?? null) }
  let heard = 0
  r.subscribe(() => heard++)

  r.noteAnswer(200)
  check('a success with nothing failed is not a recovery', r.generation() === 0 && heard === 0)
  r.noteAnswer(404, probe([]))
  check('a 404 is neither an outage nor a recovery', !r.state().failed && t.count() === 0)

  const answers: (number | null)[] = [502, null, 503]
  for (let i = 0; i < 40; i++) r.noteAnswer(502, probe(answers))
  check('forty pictures failing arm ONE probe, not forty', t.count() === 1 && r.state().armed)
  check('the first probe waits the first step', t.nextAt() === PROBE_DELAYS_MS[0])
  await t.advance(PROBE_DELAYS_MS[0])
  check('the probe ran once', probes === 1)
  check('still down: the next step is scheduled, one timer', t.count() === 1 && r.generation() === 0)
  await t.advance(PROBE_DELAYS_MS[1])
  await t.advance(PROBE_DELAYS_MS[2])
  check('three probes, still down, no recovery', probes === 3 && r.generation() === 0)

  r.noteAnswer(200)
  check('a picture loading anywhere is the recovery', r.generation() === 1 && heard === 1)
  check('and it stops the probe', t.count() === 0 && !r.state().armed && !r.state().failed)
  r.noteAnswer(200)
  check('a second success is not a second recovery', r.generation() === 1)
}
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  r.noteAnswer(502, () => Promise.resolve(403))
  await t.advance(PROBE_DELAYS_MS[0])
  check('a probe the gate answers at all -- even refusing -- is the recovery', r.generation() === 1 && t.count() === 0)
}
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  r.noteAnswer(null, () => Promise.reject(new Error('offline')))
  await t.advance(PROBE_DELAYS_MS[0])
  check('a probe that throws counts as no answer', r.generation() === 0 && t.count() === 1)
}
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  let probes = 0
  r.noteAnswer(503, () => { probes++; return Promise.resolve(503) })
  await t.advance(PROBE_DELAYS_MS.reduce((a, b) => a + b, 0) + 1)
  check('the probe stops after its schedule: bounded', probes === PROBE_DELAYS_MS.length && t.count() === 0 && !r.state().armed)
  check('and an outage that never ends is never called a recovery', r.generation() === 0 && r.state().failed)
  await t.advance(10 * 60 * 60 * 1000)
  check('nothing more is asked while nothing fails', probes === PROBE_DELAYS_MS.length)
  r.noteAnswer(503, () => { probes++; return Promise.resolve(200) })
  check('a new failure re-arms it from the start', t.count() === 1 && t.nextAt() - 0 > 0)
}
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  r.noteAnswer(null, () => Promise.resolve(200))
  r.nudge()
  await flush()
  check('back online: probes at once, not at the next step', r.generation() === 1 && t.count() === 0)
}
{
  const t = fakeTimers()
  const r = createMediaRecovery(t)
  r.noteAnswer(403)
  check('a refusal arms no probe (the next request renews its own token)', t.count() === 0 && r.state().failed)
  r.noteAnswer(200)
  check('but a picture loading after it lets the refused cards try once', r.generation() === 1)
}

console.log('== the image heals once, and a persisting refusal stays up')
{
  const img = readFileSync(new URL('../src/ui/AuthedImage.tsx', import.meta.url), 'utf8')
  check('the heal waits on the page\'s recovery, not a timer of its own', /mediaRecovery\.subscribe\(heal\)/.test(img) && !/setTimeout\(heal/.test(img))
  check('only a healable status heals', /!healableStatus\(error\.status\)\) return/.test(img))
  check('once per source: the guard and the mark', /if \(healedRef\.current === sourceKey\) return/.test(img) && /started = true\n\s+healedRef\.current = sourceKey/.test(img))
  check('a heal that fails puts its answer on the card and leaves it up',
    /\(heal\)`, err\)\n\s+setError\(\{ status: mediaErrorStatus\(err\), gen: mediaRecovery\.generation\(\) \}\)/.test(img))
  check('the card stays drawn while the heal runs (no reset to loading)', !/heal = \(\) => \{[^}]*setError\(null\)\n\s+setSrc\(null\)/.test(img))
  check('a success clears the mark, so a later outage may heal again', (img.match(/healedRef\.current = null/g) ?? []).length === 2)
  check('a failure records the generation it failed at', /setError\(\{ status: mediaErrorStatus\(err\), gen: mediaRecovery\.generation\(\) \}\)/.test(img))
  check('a recovery that came first heals off the effect body (G-tc01)', /if \(mediaRecovery\.generation\(\) > error\.gen\) queueMicrotask\(heal\)/.test(img))

  const media = readFileSync(new URL('../src/client/media.ts', import.meta.url), 'utf8')
  check('plain and encrypted pictures make the one renewing request', (media.match(/= await fetchWithRenewal\(client, url, token\)/g) ?? []).length === 2)
  check('the renewal is once per burst', /if \(renewAgain\(renewal, token, Date\.now\(\)\)\)/.test(media))
  check('every final answer, and no answer, reaches the recovery stream',
    /mediaRecovery\.noteAnswer\(null, probeOf\(client, url\)\)\n\s+throw err/.test(media) && /mediaRecovery\.noteAnswer\(resp\.status, probeOf\(client, url\)\)/.test(media))
  check('back online nudges the probe', /addEventListener\('online', \(\) => mediaRecovery\.nudge\(\)\)/.test(media))
}

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'))
process.exit(failures === 0 ? 0 : 1)
