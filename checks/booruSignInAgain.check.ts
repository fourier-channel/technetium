// Checks for the booru panel's "Sign in again" (board post 4945): the booru
// frame asks its parent to sign it in again after a Matrix Log Out inside the
// frame, and Technetium answers. Contract: chanbooru
// app/interfaces/modulation/javascript/framed_session.js.
import {
  answerSignInAgain,
  resetSignInAgain,
  SIGN_IN_AGAIN_ANSWER,
  SIGN_IN_AGAIN_ASK,
  type SignInAgainDeps,
} from '../src/client/booruSignInAgain'

let failures = 0
const check = (name: string, cond: boolean, extra?: unknown) => { if (cond) console.log('  ok   ' + name); else { failures++; console.log('  FAIL ' + name + (extra === undefined ? '' : ' -- ' + JSON.stringify(extra))) } }

const BOORU = 'https://booru.example.test'
const TOKEN = 'syt_made_up_token_0123456789'
const FRESH = 'syt_made_up_fresh_9876543210'

type Posted = { message: unknown; targetOrigin: string }
const makeWindow = () => {
  const posted: Posted[] = []
  return { posted, postMessage(message: unknown, targetOrigin: string) { posted.push({ message, targetOrigin }) } }
}

type Log = string[]
const world = (over: Partial<SignInAgainDeps> & { frame?: unknown } = {}) => {
  const log: Log = []
  const frame = over.frame ?? makeWindow()
  const deps: SignInAgainDeps = {
    booruOrigin: BOORU,
    frameWindow: () => frame,
    renew: over.renew ?? (async () => { log.push('renew'); return TOKEN }),
    reset: over.reset ?? (() => { log.push('reset') }),
    exchange: over.exchange ?? (async (t: string) => { log.push('exchange:' + t); return true }),
  }
  return { log, frame, deps }
}
const ask = (source: unknown, origin = BOORU, data: unknown = { type: SIGN_IN_AGAIN_ASK }) => ({ origin, source, data })
const tick = () => new Promise((r) => setTimeout(r, 0))

async function main() {
  // --- what is ignored -----------------------------------------------------
  {
    resetSignInAgain()
    const w = world()
    const a = answerSignInAgain(ask(w.frame, 'https://elsewhere.example.test'), w.deps)
    await tick()
    check('an ask from another origin is ignored: nothing runs, nothing is posted',
      a === null && w.log.length === 0 && (w.frame as ReturnType<typeof makeWindow>).posted.length === 0, w.log)
  }
  {
    resetSignInAgain()
    const w = world()
    const stranger = makeWindow()
    const a = answerSignInAgain(ask(stranger), w.deps)
    await tick()
    check('an ask from a window that is not our booru frame is ignored, even at the booru origin',
      a === null && w.log.length === 0 && stranger.posted.length === 0, w.log)
  }
  {
    resetSignInAgain()
    const w = world({ frame: null })
    const a = answerSignInAgain(ask(null), w.deps)
    await tick()
    check('with no booru frame mounted, nothing is answered (a null source never matches)', a === null && w.log.length === 0)
  }
  for (const [label, data] of [
    ['another type', { type: 'chanbooru:something-else' }],
    ['the answer type itself', { type: SIGN_IN_AGAIN_ANSWER, ok: true }],
    ['a bare string', SIGN_IN_AGAIN_ASK],
    ['null', null],
    ['a type that only starts the same', { type: SIGN_IN_AGAIN_ASK + 'x' }],
  ] as const) {
    resetSignInAgain()
    const w = world()
    const a = answerSignInAgain(ask(w.frame, BOORU, data), w.deps)
    await tick()
    check(`a message of ${label} is ignored`, a === null && w.log.length === 0)
  }

  // --- the answer ----------------------------------------------------------
  {
    resetSignInAgain()
    const w = world()
    const frame = w.frame as ReturnType<typeof makeWindow>
    const a = await answerSignInAgain(ask(frame), w.deps)
    check('a good ask renews, forgets the old exchange, then exchanges, in that order',
      JSON.stringify(w.log) === JSON.stringify(['renew', 'reset', 'exchange:' + TOKEN]), w.log)
    check('and answers yes to that frame, at the booru origin',
      a?.ok === true && frame.posted.length === 1 && frame.posted[0].targetOrigin === BOORU &&
      JSON.stringify(frame.posted[0].message) === JSON.stringify({ type: SIGN_IN_AGAIN_ANSWER, ok: true }), frame.posted)
  }
  {
    resetSignInAgain()
    const w = world({ exchange: async () => false })
    const frame = w.frame as ReturnType<typeof makeWindow>
    const a = await answerSignInAgain(ask(frame), w.deps)
    const m = frame.posted[0]?.message as { type?: string; ok?: unknown; reason?: unknown } | undefined
    check('a refused exchange answers no, with a reason in words',
      a?.ok === false && m?.type === SIGN_IN_AGAIN_ANSWER && m.ok === false && typeof m.reason === 'string' && m.reason.length > 10, m)
  }
  {
    resetSignInAgain()
    const w = world({ renew: async () => null })
    const frame = w.frame as ReturnType<typeof makeWindow>
    const a = await answerSignInAgain(ask(frame), w.deps)
    check('no Matrix token in this tab answers no and exchanges nothing',
      a?.ok === false && !w.log.some((l) => l.startsWith('exchange')) && frame.posted.length === 1, w.log)
  }

  // --- a lapsed token is renewed first -------------------------------------
  {
    resetSignInAgain()
    let held = TOKEN
    const order: string[] = []
    const w = world({
      renew: async () => { order.push('renew'); held = FRESH; return held },
      exchange: async (t) => { order.push('exchange:' + t); return t === FRESH },
    })
    const a = await answerSignInAgain(ask(w.frame), w.deps)
    check('a lapsed token is renewed before the exchange, and the NEW token is the one exchanged',
      a?.ok === true && JSON.stringify(order) === JSON.stringify(['renew', 'exchange:' + FRESH]), order)
  }
  {
    resetSignInAgain()
    const w = world({ renew: async () => { throw new Error('renewal failed for ' + TOKEN) } })
    const frame = w.frame as ReturnType<typeof makeWindow>
    const a = await answerSignInAgain(ask(frame), w.deps)
    check('a renewal that fails answers no and exchanges nothing',
      a?.ok === false && !w.log.some((l) => l.startsWith('exchange')) && frame.posted.length === 1, w.log)
  }

  // --- the reason never holds the token ------------------------------------
  {
    const replies: unknown[] = []
    const cases: Partial<SignInAgainDeps>[] = [
      { exchange: async () => false },
      { exchange: async () => { throw new Error('exchange died holding ' + TOKEN) } },
      { renew: async () => { throw new Error('renewal died holding ' + TOKEN) } },
      { renew: async () => { throw Object.assign(new Error('x'), { token: TOKEN, url: BOORU + '/fourier/exchange' }) } },
      { renew: async () => null },
    ]
    for (const c of cases) {
      resetSignInAgain()
      const w = world(c)
      const frame = w.frame as ReturnType<typeof makeWindow>
      await answerSignInAgain(ask(frame), w.deps)
      replies.push(...frame.posted.map((p) => p.message))
    }
    const text = JSON.stringify(replies)
    check('every refusal is answered (one reply per ask, none thrown)', replies.length === cases.length, replies.length)
    check('no reply holds the token, the booru address or an error object',
      replies.length > 0 && !text.includes(TOKEN) && !text.includes('syt_') && !text.includes('example.test') && !text.includes('http') &&
      replies.every((r) => typeof r === 'object' && r !== null && Object.keys(r).every((k) => k === 'type' || k === 'ok' || k === 'reason') &&
        typeof (r as { reason?: unknown }).reason === 'string'), replies)
  }

  // --- two asks at once share one exchange --------------------------------
  {
    resetSignInAgain()
    let release: ((ok: boolean) => void) | null = null
    // The first exchange is held open until both asks are in; later ones settle at once.
    const w = world({ exchange: (t) => { w.log.push('exchange:' + t); return release ? Promise.resolve(true) : new Promise<boolean>((r) => { release = r }) } })
    const frame = w.frame as ReturnType<typeof makeWindow>
    const a1 = answerSignInAgain(ask(frame), w.deps)
    const a2 = answerSignInAgain(ask(frame), w.deps)
    await tick(); await tick()
    const held = release as ((ok: boolean) => void) | null
    if (held) held(true)
    const [r1, r2] = await Promise.all([a1, a2])
    check('two asks at once share one renewal and one exchange',
      w.log.filter((l) => l === 'renew').length === 1 && w.log.filter((l) => l.startsWith('exchange')).length === 1, w.log)
    check('and both are answered yes', r1?.ok === true && r2?.ok === true && frame.posted.length === 2, frame.posted)
    const a3 = await answerSignInAgain(ask(frame), w.deps)
    check('an ask after the first has settled exchanges again', a3?.ok === true && w.log.filter((l) => l.startsWith('exchange')).length === 2, w.log)
  }

  // --- the frame is not reloaded by Technetium (the booru does that) -------
  {
    const { readFileSync } = await import('node:fs')
    const mod = readFileSync(new URL('../src/client/booruSignInAgain.ts', import.meta.url), 'utf8')
    const frame = readFileSync(new URL('../src/ui/BooruFrame.tsx', import.meta.url), 'utf8')
    check('the module never reloads or navigates the frame', !/\.reload\(|location\s*=|\.src\s*=/.test(mod))
    check('BooruFrame answers the ask through this module, against the frame it mounted',
      /answerSignInAgain\(/.test(frame) && /contentWindow/.test(frame) && /addEventListener\('message'/.test(frame))
  }

  finished = true
  if (failures) { console.log(`booruSignInAgain: ${failures} FAIL`); process.exit(1) }
}

// A promise that never settles lets Node drain its loop and exit 0 with the
// checks after it never run. Reaching the end is itself checked.
let finished = false
process.on('exit', (code) => {
  if (!finished && code === 0) { console.log('  FAIL booruSignInAgain ended before its last check'); process.exitCode = 1 }
})

main().catch((e) => { console.log('  FAIL booruSignInAgain threw: ' + (e as Error).message); process.exit(1) })
