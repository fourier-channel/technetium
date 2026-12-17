import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useClient } from '../client/clientContextValue'
import { doorEnabled } from '../client/doorMode'
import {
  FRAME_SHOW_TIMEOUT_MS,
  callbackFrom,
  masPageFrom,
  type MasPage,
} from '../client/framedSignIn'
import { reportIgnored } from '../client/report'
import { endDoorPreview, useDoorPreview } from '../ui/doorPreview'
import {
  DOOR_OPEN_MS,
  PAGE_HEADING,
  backdropRects,
  doorPhase,
  doorShownBy,
  keysLabel,
  type SignInStep,
} from '../ui/door'
import { FourierSay } from './FourierSay'
import { FOURIER_INTRO } from './fourierIntro'
import { KeysArrivalCard } from './KeysArrival'
import { Pip2Link } from '../ui/Pip2Link'
import { SignOutStatus } from '../ui/SignOutStatus'
import { SiteReset } from '../ui/SiteReset'
import './door.css'

// ---------------------------------------------------------------------------
// The closed door: Technetium's signed-out landing as two riveted metal
// leaves over the dimmed shell, with the MAS sign-in and the encryption box in
// panels on them. Signing in slides the leaves apart onto Tc. Canon
// docs/design/TC_LANDING.md; board #2258. HELD behind client/doorMode.ts.
//
// Mounted beside <App/> (main.tsx), like CryptoArrivalHost, because it must
// outlive App's switch from the signed-out branch to the shell: the door stays
// closed while the client starts, and opens over the real shell.
//
// Nothing moves at idle. The only motion is the one slide when it opens,
// unmounted on a timer (G-tc06), instant under reduced motion (door.css).
// ---------------------------------------------------------------------------

export function DoorHost() {
  const { status, client } = useClient()
  const [on] = useState(doorEnabled)
  // Whether this page load closed the door. Set while rendering, from the
  // status, the React way to remember something about an earlier render; a
  // resumed session never sees a door it did not close.
  const [shown, setShown] = useState(false)
  if (on && !shown && doorShownBy(status)) setShown(true)

  const phase = doorPhase(on, shown, status, !!client)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (phase !== 'opening') return
    const t = setTimeout(() => setGone(true), DOOR_OPEN_MS)
    return () => clearTimeout(t)
  }, [phase])

  // "Show me the door" (ui/doorPreview.ts): the door over the signed-in app,
  // with no sign-in behind it, opened by its own button or Escape.
  const preview = useDoorPreview()
  const [previewOpening, setPreviewOpening] = useState(false)
  useEffect(() => {
    if (!previewOpening) return
    const t = setTimeout(() => { setPreviewOpening(false); endDoorPreview() }, DOOR_OPEN_MS)
    return () => clearTimeout(t)
  }, [previewOpening])

  if (phase === 'none' || gone) {
    if (!preview) return null
    return <Door opening={previewOpening} signingIn={false} preview onOpen={() => setPreviewOpening(true)} />
  }
  return <Door opening={phase === 'opening'} signingIn={status !== 'awaiting_login'} />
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

function Door({ opening, signingIn, preview = false, onOpen }: { opening: boolean; signingIn: boolean; preview?: boolean; onOpen?: () => void }) {
  const { cryptoLoad } = useClient()
  useEffect(() => {
    if (!preview || !onOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onOpen() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, onOpen])
  return (
    <div className="tc-door" data-opening={opening ? 'true' : 'false'}>
      <div className="tc-door-leaf" data-side="left" aria-hidden />
      <div className="tc-door-leaf" data-side="right" aria-hidden />
      <svg className="tc-door-wave" aria-hidden viewBox="0 0 40 400" preserveAspectRatio="none">
        <path d="M20 0 C 34 25, 34 75, 20 100 S 6 175, 20 200 S 34 275, 20 300 S 6 375, 20 400" />
        <path d="M20 0 C 28 50, 28 150, 20 200 S 12 350, 20 400" />
      </svg>
      <main className="tc-door-panels" aria-hidden={opening}>
        <div className="tc-door-intro">
          <FourierSay lines={FOURIER_INTRO} />
        </div>
        <section className="tc-door-panel" aria-label="Sign in">
          {preview ? <PreviewSignIn onOpen={onOpen} /> : <SignInPanel signingIn={signingIn} />}
        </section>
        <section className="tc-door-panel" aria-labelledby="keys-arrival-title">
          <KeysArrivalCard state={cryptoLoad} label={keysLabel(cryptoLoad)} />
        </section>
        {/* What the landing carries, the door carries: the one policy page
            (PIP2) before you give anything, the one purge-and-refresh control
            signed out as well as in, and the sign-out's own progress. */}
        <footer className="tc-door-foot">
          <Pip2Link full />
          {/* A preview runs over a live session: no purge from it. */}
          {!preview && <SiteReset />}
          {!preview && <SignOutStatus />}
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

function SignInPanel({ signingIn }: { signingIn: boolean }) {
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
