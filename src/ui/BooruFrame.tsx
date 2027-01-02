import { useCallback, useEffect, useRef, useState } from 'react'
import { useClient } from '../client/clientContextValue'
import { useZero, ZERO_NOT_AVAILABLE } from '../client/zeroState'
import { ensureBooruSession, recheckBooruSession, renewOnReturn, resetBooruSession } from '../client/booruSession'
import { BOORU_ORIGIN } from '../client/booruUrl'
import { answerSignInAgain } from '../client/booruSignInAgain'
import { rereadBlocklist, rereadOnScreen } from '../client/useMediaTags'

// The dead space, filled. Before a room is picked the main pane used to say
// "Select a room from the left." and nothing else. It now shows the booru
// (operator, 2026-09-06): tc.41chan.net and booru.41chan.net are one SITE,
// so the booru's cookies ride into the frame unchanged, and the booru names
// this origin in its frame-ancestors policy so the browser allows the frame
// where Rails' default X-Frame-Options would have refused it.
//
// SIGNING IN cannot happen inside the frame: the booru's sign-in is an OIDC
// hop through auth.41chan.net, which refuses to be framed. So the hint bar
// offers it TOP-LEVEL -- a new tab, same site, so the session cookie it sets
// is visible to the frame -- and the frame reloads when this window regains
// focus. The full answer is the queued login merge (one identity, no second
// sign-in); this is the honest bridge until then.
//
// Nothing is printed above the frame (operator, 2026-10-10): the room list
// beside it is the next action, and a line restating that cost every screen a
// row. The strip appears only to carry the sign-in offer. The frame is the
// content, not a preview of it.
const BOORU_URL = (import.meta.env.VITE_BOORU_URL as string | undefined) ?? 'https://booru.41chan.net/'
const BOORU_LOGIN_URL = (import.meta.env.VITE_BOORU_LOGIN_URL as string | undefined) ?? 'https://booru.41chan.net/fourier/login'

type SessionState = 'pending' | 'ok' | 'failed'

// The origin the browser writes on a message from the frame.
const BOORU_FRAME_ORIGIN = new URL(BOORU_ORIGIN).origin

function BooruFrameBody() {
  // Bumped to reload the frame after a top-level sign-in.
  const { client } = useClient()
  const [session, setSession] = useState<SessionState>('pending')
  const [generation, setGeneration] = useState(0)
  const awaitingReturn = useRef(false)
  // Whether the sign-in offer is up, for the handlers below (G-tc01: read in
  // handlers, never in render).
  const offered = useRef(false)
  const show = useCallback((s: SessionState) => {
    offered.current = s === 'failed'
    setSession(s)
  }, [])

  // Zero-click (operator ruling 2026-09-06): trade the Matrix token for the
  // booru's cookie BEFORE the frame loads, so its first load is signed in.
  // The exchange settles asynchronously, so no setState runs in the effect
  // body itself (G-tc01); the frame waits for the answer either way, and
  // the sign-in button is only offered when the exchange was refused.
  //
  // An exchange that answered "ok" once is remembered per token, and the
  // cookie it set can die under that memo (the gate's sessions do not survive
  // its restart). So before the frame's first load, ask the booru whether the
  // cookie still resolves; if not, forget the memo and exchange once more
  // (booruSession.ts, recheckBooruSession), and only then load the frame.
  useEffect(() => {
    let cancelled = false
    const token = client?.getAccessToken() ?? null
    ensureBooruSession(token)
      .then(async (ok): Promise<SessionState> => {
        if (!ok) return 'failed'
        const reach = await recheckBooruSession(token)
        // 'unknown': the booru could not be asked; the exchange said yes.
        return reach === 'refused' ? 'failed' : 'ok'
      })
      .then((s) => { if (!cancelled) show(s) })
    return () => { cancelled = true }
  }, [client, show])

  // The same question after the frame has loaded: every page the reader opens
  // in it fires the frame's load, and returning to this tab after a minute
  // away asks too. A cookie that died since (the booru answers a signed-out
  // reader with its members-only not-found page) is replaced ONCE, and the
  // frame reloads signed in; a second refusal in the same episode shows the
  // sign-in offer instead of trying again. An offer still up when the answer
  // turns to linked (the reader signed in elsewhere, or the token refresh
  // re-exchanged first) is taken down and the frame reloaded, because what
  // it shows was drawn for a reader the booru did not know.
  const recheck = useCallback((): Promise<void> => {
    return recheckBooruSession(client?.getAccessToken() ?? null).then((reach) => {
      if (reach === 'recovered' || (reach === 'linked' && offered.current)) {
        show('ok')
        setGeneration((g) => g + 1)
      } else if (reach === 'refused') {
        show('failed')
      } else if (reach === 'unknown') {
        // G-tc05: nothing was decided, and the next load asks again.
        console.warn('[booru] could not ask the booru whether its session is still yours')
      }
    })
  }, [client, show])

  useEffect(() => renewOnReturn(recheck), [recheck])

  // "Sign in again" inside the frame, after a Matrix Log Out there: the frame
  // asks, and the answer is a fresh exchange of this tab's token, renewed
  // first if it had lapsed (booruSignInAgain.ts). Only this frame's window,
  // at the booru origin, is answered. The booru reloads the frame itself.
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      void answerSignInAgain(e, {
        booruOrigin: BOORU_FRAME_ORIGIN,
        frameWindow: () => frameRef.current?.contentWindow ?? null,
        renew: async () => {
          if (!client || !client.getAccessToken()) return null
          // A lapsed token is refreshed by the SDK on the first call that
          // meets it, and persistTokens stores the new one.
          await client.whoami()
          return client.getAccessToken() ?? null
        },
        reset: resetBooruSession,
        exchange: (token) => ensureBooruSession(token),
      })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [client])

  // The blocklist is edited in this frame, and opening a room unmounts it:
  // read the list again on the way out, so a tag blocked here is gone from
  // the room being opened (useMediaTags.ts BLOCKLIST_REREAD_MS says why the
  // return-to-window reread was not enough).
  //
  // Posts are jailed, deleted and retagged here too, and the thread panel
  // stays on screen beside this frame the whole time: ask about every picture
  // still on screen on the way out, or a jailed picture stays in its thread
  // (onScreenMedia.ts). The room's own pictures remount and read anyway.
  useEffect(() => () => {
    void rereadBlocklist()
    rereadOnScreen()
  }, [])

  useEffect(() => {
    const onFocus = () => {
      if (!awaitingReturn.current) return
      awaitingReturn.current = false
      setGeneration((g) => g + 1)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const signIn = () => {
    awaitingReturn.current = true
    window.open(BOORU_LOGIN_URL, '_blank', 'noopener')
  }

  return (
    <div className="tc-booru-frame">
      {session === 'failed' && (
        <div className="tc-booru-frame-hint">
          <button type="button" className="tc-booru-frame-signin" onClick={signIn} data-testid="booru-signin">
            Sign in to see the pictures
          </button>
        </div>
      )}
      {session !== 'pending' && (
        <iframe
          key={generation}
          ref={frameRef}
          className="tc-booru-frame-iframe"
          src={BOORU_URL}
          title="chanbooru"
          allow="fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          data-session={session}
          onLoad={() => { void recheck() }}
        />
      )}
    </div>
  )
}

// Zero mode: the booru panel is the booru's own site in a frame, and its
// pages fill this browser's disk cache and rewrite its booru cookie whatever
// Technetium asks (Firefox probe, 2026-12-08: 22 picture entries and the
// session cookie written in under a minute). Technetium cannot reach inside
// another site's frame, so in Zero the panel says so and loads nothing.
export function BooruFrame() {
  const zero = useZero()
  if (zero.phase === 'on' || zero.phase === 'leaving') {
    return (
      <div className="tc-booru-frame">
        <div className="tc-booru-frame-hint">
          <p>The booru: {ZERO_NOT_AVAILABLE} in Zero mode. Its pages save to this device on their own, so it stays closed until you leave Zero.</p>
        </div>
      </div>
    )
  }
  return <BooruFrameBody />
}
