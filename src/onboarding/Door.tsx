import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useClient } from '../client/clientContextValue'
import { doorEnabled } from '../client/doorMode'
import {
  FRAME_SHOW_TIMEOUT_MS,
  callbackFrom,
  masPageFrom,
  masStepFrom,
  type MasPage,
} from '../client/framedSignIn'
import { reportIgnored } from '../client/report'
import { CRYPTO_LOAD_IDLE } from '../client/cryptoProgress'
import { endDoorPreview, useDoorPreview } from '../ui/doorPreview'
import {
  DOOR_CENTRE_MS,
  DOOR_INIT,
  DOOR_LATCH_MS,
  DOOR_OPEN_MS,
  DOOR_WING_MS,
  KEYS_FLICKER_MS,
  PAGE_HEADING,
  backdropRects,
  doorLeaves,
  doorSeam,
  doorStep,
  doorView,
  fourierKeyFor,
  wingTravel,
  type DoorView,
  type Leaf,
  keysLabel,
  type SignInStep,
} from '../ui/door'
import { FourierSay } from './FourierSay'
import { FOURIER_LINES } from './fourierLines'
import { KeysArrivalCard } from './KeysArrival'
import { Pip2Link } from '../ui/Pip2Link'
import { SignOutStatus } from '../ui/SignOutStatus'
import { SiteReset } from '../ui/SiteReset'
import './door.css'

// ---------------------------------------------------------------------------
// The closed door: Technetium's signed-out landing as four riveted metal
// leaves over the dimmed shell (one per side column, the main column split in
// two), with one column of panels on the centre seam: Fourier, the MAS
// sign-in, the encryption box. Signing in opens the leaves onto Tc; signing
// out closes them again, the same motion backwards.
// Canon docs/design/TC_LANDING.md; board #2258, #2447. HELD behind
// client/doorMode.ts.
//
// Mounted beside <App/> (main.tsx), like CryptoArrivalHost, because it must
// outlive App's switch from the signed-out branch to the shell: the door stays
// closed while the client starts, and opens over the real shell.
//
// Nothing moves at idle. The only motions are the opening and the closing
// (ui/door.ts timings), each ended on a timer (G-tc06), the finished state at
// once under reduced motion.
// ---------------------------------------------------------------------------

// The house face's weights the door draws in (400 text, 500 controls, 600
// headings, 700 her monogram).
const HOUSE_FACES = ['400', '500', '600', '700'].map((w) => `${w} 16px "IBM Plex Sans"`)
// Past this the column is drawn in whatever face there is: a page that never
// appears is worse than one that reflows once.
const HOUSE_FACE_WAIT_MS = 1500
const houseFaceLoaded = () =>
  typeof document === 'undefined' || !document.fonts || HOUSE_FACES.every((f) => document.fonts.check(f))

/**
 * Whether the door may draw its column yet. The face is swapped in when it
 * loads, and Firefox draws the first frame in the fallback, whose wider
 * letters wrap her bubbles taller and change which lines fit; then the face
 * arrives and they move (board post 3712: nothing on the door appears,
 * vanishes or moves between first paint and settled). So the column is laid
 * out but not drawn until the face is in, and two frames more, so that what
 * her lines measure in the real face is what is first seen. Already loaded
 * (any later visit, a sign-out) it is drawn at once.
 */
function useHouseFace(): boolean {
  const [ready, setReady] = useState(houseFaceLoaded)
  useEffect(() => {
    if (ready) return
    let done = false
    let raf = 0
    const show = () => {
      if (done) return
      done = true
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setReady(true)) })
    }
    const timer = window.setTimeout(() => {
      reportIgnored('door: the house face did not load in time; drawn in the fallback', new Error(`${HOUSE_FACE_WAIT_MS} ms`))
      show()
    }, HOUSE_FACE_WAIT_MS)
    Promise.all(HOUSE_FACES.map((f) => document.fonts.load(f))).then(show, (err: unknown) => {
      reportIgnored('door: the house face failed to load; drawn in the fallback', err)
      show()
    })
    return () => { done = true; window.clearTimeout(timer); cancelAnimationFrame(raf) }
  }, [ready])
  return ready
}

export function DoorHost() {
  const { status, client } = useClient()
  const [on] = useState(doorEnabled)
  // What the door remembers across statuses (ui/door.ts doorStep), stepped
  // while rendering, the React way to follow a value from context. Every
  // sign-out brings the door back; a resumed session never sees one.
  const [door, setDoor] = useState(DOOR_INIT)
  const stepped = doorStep(door, { type: 'status', status, hasClient: !!client })
  if (stepped !== door) setDoor(stepped)
  const view: DoorView = doorView(on, stepped)
  useEffect(() => {
    if (view !== 'opening' && view !== 'closing') return
    const ev = view === 'opening' ? { type: 'opened' as const } : { type: 'closed' as const }
    const t = setTimeout(() => setDoor((d) => doorStep(d, ev)), DOOR_OPEN_MS)
    return () => clearTimeout(t)
  }, [view])

  // "Show me the door" (ui/doorPreview.ts): the door over the signed-in app,
  // with no sign-in behind it, opened by its own button or Escape.
  // It plays the signed-out order: the leaves close over the app as a
  // sign-out does, the keys title as before sign-in, then on "Open the door"
  // the keys as they install, then the leaves.
  const preview = useDoorPreview()
  const [previewStage, setPreviewStage] = useState<'closing' | 'closed' | 'keys' | 'opening'>('closing')
  useEffect(() => {
    // Only while a preview is up: the stage waits at 'closing' until one is.
    if (previewStage === 'closing' && preview) {
      const t = setTimeout(() => setPreviewStage('closed'), DOOR_OPEN_MS)
      return () => clearTimeout(t)
    }
    if (previewStage === 'keys') {
      const t = setTimeout(() => setPreviewStage('opening'), KEYS_FLICKER_MS)
      return () => clearTimeout(t)
    }
    if (previewStage === 'opening') {
      const t = setTimeout(() => { setPreviewStage('closing'); endDoorPreview() }, DOOR_OPEN_MS)
      return () => clearTimeout(t)
    }
  }, [previewStage, preview])

  if (view === 'none') {
    if (!preview) return null
    return (
      <Door
        motion={previewStage === 'opening' ? 'opening' : previewStage === 'closing' ? 'closing' : 'closed'}
        signingIn={false}
        preview
        keysBeforeSignIn={previewStage === 'closed' || previewStage === 'closing'}
        onOpen={() => setPreviewStage((st) => (st === 'closed' ? 'keys' : st))}
      />
    )
  }
  return <Door motion={view} signingIn={status !== 'awaiting_login'} />
}

/** The dim, shadowed shell behind the leaves: the shipped panes, empty. */
export function DoorBackdrop() {
  return (
    <div className="tc-door-backdrop" aria-hidden>
      {backdropRects().map((r, i) => (
        <div
          key={i}
          className="tc-door-ghost"
          style={{
            left: `${r.x0 * 100}%`,
            top: `${r.y0 * 100}%`,
            width: `${(r.x1 - r.x0) * 100}%`,
            height: `${(r.y1 - r.y0) * 100}%`,
          }}
        />
      ))}
    </div>
  )
}

// The timings door.css reads, set once from ui/door.ts (D-tc01).
const DOOR_TIMING = {
  '--tc-door-centre-ms': `${DOOR_CENTRE_MS}ms`,
  '--tc-door-latch-ms': `${DOOR_LATCH_MS}ms`,
  '--tc-door-wing-ms': `${DOOR_WING_MS}ms`,
  '--tc-door-wing-left': `${-wingTravel().left * 100}%`,
  '--tc-door-wing-right': `${wingTravel().right * 100}%`,
  '--tc-door-seam': `${doorSeam() * 100}%`,
} as CSSProperties

type Speech = { key: string; lines: readonly string[] }
// The frame opens on MAS's login page (or on consent, when a MAS session is
// already there), so she says the login page's lines from the first paint
// rather than an intro that the page's own lines replace a second later: a
// change of what she says moved nothing, but a change of how many whole
// bubbles fit did (board post 3712). The session-ended page a Log out passes
// through is a pass-through step (ui/door.ts PASS_THROUGH_STEPS), so she
// keeps these.
const FIRST: Speech = { key: 'login', lines: FOURIER_LINES.login }

// The leaves as two wings: each side leaf with the centre leaf that seats
// beneath it, so the pair opens as one.
const WINGS: { id: 'left' | 'right'; leaves: Leaf[] }[] = [
  { id: 'left', leaves: doorLeaves().filter((l) => l.id === 'left' || l.id === 'centre-left') },
  { id: 'right', leaves: doorLeaves().filter((l) => l.id === 'right' || l.id === 'centre-right') },
]

function Door({ motion, signingIn, preview = false, keysBeforeSignIn = false, onOpen }: {
  motion: Exclude<DoorView, 'none'>
  signingIn: boolean
  preview?: boolean
  /** A preview over a signed-in app: show the keys as they are before sign-in. */
  keysBeforeSignIn?: boolean
  onOpen?: () => void
}) {
  const { cryptoLoad: live } = useClient()
  const cryptoLoad = keysBeforeSignIn ? CRYPTO_LOAD_IDLE : live
  // Fourier speaks ONCE, here, and follows the page MAS says it is showing
  // (#2447); MAS's own bubbles stand down inside the frame.
  const [speech, setSpeech] = useState<Speech>(FIRST)
  // The page MAS shows also shapes the column: consent asks for the room its
  // Continue needs, and the keys card, which has nothing to say until the
  // sign-in is given, stands aside for it (#3240; door.css).
  const [masPage, setMasPage] = useState<MasPage | null>(null)
  const onPage = (page: MasPage, step: string | null) => {
    setMasPage(page)
    const key = fourierKeyFor(page, step, FOURIER_LINES)
    if (key) setSpeech((cur) => (cur.key === key ? cur : { key, lines: FOURIER_LINES[key] }))
  }
  const faceReady = useHouseFace()
  useEffect(() => {
    if (!preview || !onOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onOpen() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, onOpen])
  return (
    <div
      className="tc-door"
      data-opening={motion === 'opening' ? 'true' : 'false'}
      data-closing={motion === 'closing' ? 'true' : 'false'}
      style={DOOR_TIMING}
    >
      {WINGS.map((w) => (
        <div key={w.id} className="tc-door-wing" data-wing={w.id} aria-hidden>
          {w.leaves.map((l) => (
            <div
              key={l.id}
              className="tc-door-leaf"
              data-leaf={l.id}
              style={{ left: `${l.x0 * 100}%`, width: `${(l.x1 - l.x0) * 100}%` }}
            >
              {(l.id === 'left' || l.id === 'right') && (
                <div className="tc-door-latch">
                  <span /><span /><span />
                </div>
              )}
              {/* The recess the landing's animation will run in (#2960). */}
              {(l.id === 'centre-left' || l.id === 'centre-right') && <div className="tc-door-medallion" />}
            </div>
          ))}
        </div>
      ))}
      <svg className="tc-door-wave" aria-hidden viewBox="0 0 40 400" preserveAspectRatio="none">
        <path d="M20 0 C 34 25, 34 75, 20 100 S 6 175, 20 200 S 34 275, 20 300 S 6 375, 20 400" />
        <path d="M20 0 C 28 50, 28 150, 20 200 S 12 350, 20 400" />
      </svg>
      <main
        className="tc-door-panels"
        aria-hidden={motion !== 'closed'}
        data-page={masPage ?? undefined}
        data-face={faceReady ? undefined : 'loading'}
      >
        {/* The sign-out's own progress: first in the column so that, where
            the window is too short to lay it beside or over the column, it
            stands in flow at the top (door.css, board post 3815). */}
        {!preview && <SignOutStatus />}
        <div className="tc-door-fourier">
          <FourierSay key={speech.key} lines={speech.lines} />
        </div>
        <section className="tc-door-panel" data-panel="signin" aria-label="Sign in">
          {preview ? <PreviewSignIn onOpen={onOpen} /> : <SignInPanel signingIn={signingIn} onPage={onPage} />}
        </section>
        <section className="tc-door-panel" data-panel="keys" aria-labelledby="keys-arrival-title">
          <KeysArrivalCard state={cryptoLoad} label={keysLabel(cryptoLoad)} compact />
        </section>
        {/* What the landing carries, the door carries: the one policy page
            (PIP2) before you give anything, and the one purge-and-refresh
            control signed out as well as in. */}
        <footer className="tc-door-foot">
          <Pip2Link full />
          {/* A preview runs over a live session: no purge from it. */}
          {!preview && <SiteReset />}
        </footer>
      </main>
    </div>
  )
}

/** Where the sign-in page sits, in a preview: nothing is asked of MAS. */
function PreviewSignIn({ onOpen }: { onOpen?: () => void }) {
  return (
    <PanelBody heading="Sign in">
      <p className="tc-door-note" style={{ marginBottom: 12 }}>
        This is a preview. When you are signed out, the sign-in page opens here, and signing in opens the door.
      </p>
      <button type="button" className="tc-door-primary" onClick={onOpen}>
        Open the door
      </button>
    </PanelBody>
  )
}

function SignInPanel({ signingIn, onPage }: { signingIn: boolean; onPage: (page: MasPage, step: string | null) => void }) {
  const { prepareFramedLogin, finishFramedLogin, login } = useClient()
  const frame = useRef<HTMLIFrameElement>(null)
  const [step, setStep] = useState<SignInStep>('preparing')
  const [url, setUrl] = useState<string | null>(null)
  const [masOrigin, setMasOrigin] = useState<string | null>(null)
  const [page, setPage] = useState<MasPage | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // Ask where MAS is and build the request: the same URL the full-page flow
  // goes to (ClientContext buildLoginUrl).
  useEffect(() => {
    let live = true
    prepareFramedLogin()
      .then(({ url: u, masOrigin: o }) => {
        if (!live) return
        setUrl(u)
        setMasOrigin(o)
        setStep('framing')
      })
      .catch((err: unknown) => {
        if (!live) return
        setProblem(err instanceof Error ? err.message : String(err))
        setStep('failed')
      })
    return () => { live = false }
    // Once per mount: a second request would replace the state the first wrote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // MAS's page names and the frame's return, filtered in framedSignIn.ts.
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const panel = frame.current?.contentWindow ?? null
      const msg = { origin: ev.origin, source: ev.source, data: ev.data as unknown }
      const p = masPageFrom(msg, panel, masOrigin)
      if (p) {
        setPage(p)
        onPage(p, masStepFrom(ev.data))
        setStep((s) => (s === 'framing' || s === 'stuck' || s === 'shown' ? 'shown' : s))
        return
      }
      const cb = callbackFrom(msg, panel, window.location.origin)
      if (cb) {
        setStep('returning')
        finishFramedLogin(cb)
        return
      }
      // Anything else is not ours to act on. Counted, never followed (G-tc05).
      if (ev.source === panel) reportIgnored('door: sign-in frame message', 'neither a MAS page name nor the callback; refused')
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
    // onPage only sets the door's state; a new function each render need not
    // re-subscribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masOrigin, finishFramedLogin])

  // No page name in time: the frame cannot show MAS here. Said, not hidden.
  useEffect(() => {
    if (step !== 'framing') return
    const t = setTimeout(() => setStep((s) => (s === 'framing' ? 'stuck' : s)), FRAME_SHOW_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [step])

  const host = masOrigin ? masOrigin.replace(/^https?:\/\//, '') : null
  const ownWindow = (
    <button type="button" className="tc-door-link" onClick={() => void login()}>
      Open in its own window
    </button>
  )

  if (signingIn || step === 'returning') {
    return (
      <PanelBody heading="Signed in">
        <p className="tc-door-note" role="status" aria-live="polite">Opening Technetium...</p>
      </PanelBody>
    )
  }

  return (
    <PanelBody heading={page ? PAGE_HEADING[page] : 'Sign in'}>
      <div className="tc-door-where">
        <svg className="tc-door-lock" aria-hidden viewBox="0 0 16 16">
          <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" fill="none" />
          <rect x="3" y="7" width="10" height="7" rx="1.5" />
        </svg>
        <span>{host ? <>Signing in at <strong>{host}</strong></> : 'Finding the sign-in page...'}</span>
        {step !== 'stuck' && step !== 'failed' && ownWindow}
      </div>
      {/* The frame's box is held from the first paint (board post 3712): the
          frame's address arrives about a second after the column is drawn,
          and a frame mounted then grew the panel and moved everything below
          it. A problem shows in the same box. */}
      <div className="tc-door-slot">
      {step === 'failed' && (
        <div className="tc-door-problem" role="alert">
          <p>The sign-in page could not be reached: {problem}</p>
          <button type="button" className="tc-door-primary" onClick={() => void login()}>
            Open in its own window
          </button>
        </div>
      )}
      {step === 'stuck' && (
        <div className="tc-door-problem" role="alert">
          <p>The sign-in page could not be shown here. It works the same in its own window.</p>
          <button type="button" className="tc-door-primary" onClick={() => void login()}>
            Open in its own window
          </button>
        </div>
      )}
      {url && step !== 'failed' && (
        <iframe
          ref={frame}
          className="tc-door-frame"
          data-step={step}
          src={url}
          title="Sign in"
          allow={masOrigin ? `publickey-credentials-get ${masOrigin}; publickey-credentials-create ${masOrigin}` : undefined}
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
      </div>
    </PanelBody>
  )
}

function PanelBody({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <>
      <h2 className="tc-door-heading">{heading}</h2>
      {children}
    </>
  )
}
