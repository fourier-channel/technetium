// The booru panel's "Sign in again". A Matrix Log Out inside the booru frame
// ends the booru's own session, and the frame cannot sign in by itself: its
// sign-in is a hop the identity provider refuses to run in a frame. So the
// frame asks its parent, and Technetium answers with a fresh exchange of the
// Matrix token it already holds (booruSession.ts). The booru then reloads the
// frame itself; nothing here reloads or navigates it.
//
// Contract (chanbooru framed_session.js): the frame posts
// { type: "chanbooru:sign-in-again" } to its parent and waits five seconds for
// { type: "chanbooru:signed-in", ok, reason? } from that parent, at its own
// origin. It shows the reason to the reader, so a reason is a fixed sentence
// in plain words: never a token, an error's text, or an address.
//
// Only an ask from the booru origin AND from the window of the booru frame
// Technetium mounted is answered. Anything else is ignored without a word:
// another page can post to this window, and answering it would tell it
// whether this tab is signed in.

export const SIGN_IN_AGAIN_ASK = 'chanbooru:sign-in-again'
export const SIGN_IN_AGAIN_ANSWER = 'chanbooru:signed-in'

export type SignInAnswer = { type: typeof SIGN_IN_AGAIN_ANSWER; ok: boolean; reason?: string }

export interface SignInAgainDeps {
  // The booru's origin, as the browser writes an event's origin.
  booruOrigin: string
  // The window of the booru frame on screen, or null when none is mounted.
  frameWindow: () => unknown
  // The Matrix access token this tab holds, renewed first if it had lapsed;
  // null when the tab is not signed in.
  renew: () => Promise<string | null>
  // Forget the remembered exchange (resetBooruSession).
  reset: () => void
  // Trade the token for the booru's cookie (ensureBooruSession).
  exchange: (token: string) => Promise<boolean>
}

const NO_TOKEN = 'Technetium is not signed in to Matrix in this tab. Sign in there, then try again.'
const RENEW_FAILED = 'Technetium could not renew its Matrix sign-in just now. Try again in a moment.'
const REFUSED = 'The booru did not accept the sign-in just now. Try again in a moment.'

const yes = (): SignInAnswer => ({ type: SIGN_IN_AGAIN_ANSWER, ok: true })
const no = (reason: string): SignInAnswer => ({ type: SIGN_IN_AGAIN_ANSWER, ok: false, reason })

// Two asks at once (the reader pressing twice, two frames) share one renewal
// and one exchange. Cleared when it settles (G-tc04: signInAgain never
// rejects, so the clearing handlers raise nothing unhandled).
let inflight: Promise<SignInAnswer> | null = null

export function resetSignInAgain(): void {
  inflight = null
}

async function signInAgain(deps: SignInAgainDeps): Promise<SignInAnswer> {
  let token: string | null
  try {
    token = await deps.renew()
  } catch {
    // G-tc05: the error may carry the token, so only the fact is reported.
    console.warn('[booru] sign in again: the Matrix sign-in could not be renewed')
    return no(RENEW_FAILED)
  }
  if (!token) return no(NO_TOKEN)
  deps.reset()
  let ok = false
  try {
    ok = await deps.exchange(token)
  } catch {
    console.warn('[booru] sign in again: the exchange failed')
  }
  return ok ? yes() : no(REFUSED)
}

function isAsk(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === SIGN_IN_AGAIN_ASK
}

type Replier = { postMessage: (message: unknown, targetOrigin: string) => void }

// Answers one message event. Returns null when the message is not ours to
// answer (and nothing ran); otherwise the answer, already posted to the frame.
export function answerSignInAgain(
  e: { origin: string; source: unknown; data: unknown },
  deps: SignInAgainDeps,
): Promise<SignInAnswer> | null {
  if (e.origin !== deps.booruOrigin) return null
  const frame = deps.frameWindow()
  if (e.source === null || e.source === undefined || frame === null || frame === undefined || e.source !== frame) return null
  if (!isAsk(e.data)) return null
  const source = e.source as Replier
  let run = inflight
  if (!run) {
    const started = signInAgain(deps)
    run = started
    inflight = started
    const clear = () => { if (inflight === started) inflight = null }
    started.then(clear, clear)
  }
  return run.then((answer) => {
    try {
      source.postMessage(answer, deps.booruOrigin)
    } catch {
      // G-tc05: the frame went away while the exchange ran; nobody is waiting.
      console.warn('[booru] sign in again: the frame closed before the answer')
    }
    return answer
  })
}
