import { useState } from 'react'
import type { MatrixClient } from 'matrix-js-sdk'
import { revokeStepUp, stepUp, stepUpMessage } from '../client/adminStepUp'
import {
  NO_ANSWER_TEXT,
  endAllSessions,
  generatePassword,
  lookupUser,
  otherServer,
  resetMessage,
  setPassword,
  signOutMessage,
  usernameFrom,
} from '../client/masAdmin'
import { splitUserId } from '../client/members'
import { loadSession } from '../client/session'
import { UserPicker } from './UserPicker'

// Server settings -> Reset a password (Developer, 2026-12-03). An
// administrator sets a new Matrix password for someone, typed or generated and
// shown once, and may also sign them out of every device. The administrator
// rights come from a separate sign-in in a pop-up (adminStepUp.ts), used for
// this one action and ended when it is done; nothing of it is kept.
//
// What is remembered: nothing. The person, the password and the choice to sign
// them out are this one action's, and the generated password is shown once and
// gone with the panel.

type Phase = 'idle' | 'signing-in' | 'looking' | 'setting' | 'ending' | 'closing'

const PHASE_TEXT: Record<Exclude<Phase, 'idle'>, string> = {
  'signing-in': 'Waiting for you to sign in as an administrator in the window that opened...',
  looking: 'Finding the account...',
  setting: 'Setting the new password...',
  ending: 'Signing them out...',
  closing: 'Ending the administrator sign-in...',
}

interface Line { ok: boolean; text: string }

export function PasswordReset({ client }: { client: MatrixClient }) {
  const [target, setTarget] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [mode, setMode] = useState<'generate' | 'type'>('generate')
  const [typed, setTyped] = useState('')
  const [signOut, setSignOut] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [ended, setEnded] = useState<{ done: number; total: number } | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  // The generated password, shown once, until the administrator says they
  // have it or picks someone else.
  const [shown, setShown] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const busy = phase !== 'idle'
  const ready = !!target && (mode === 'generate' || typed.length > 0) && !busy
  const name = target ? splitUserId(target).uname : ''

  const pick = (userId: string) => {
    setPicking(false)
    setTarget(userId)
    setLines([])
    setShown(null)
    setCopied(false)
  }

  const run = async () => {
    if (!target) return
    const say = (l: Line) => setLines((ls) => [...ls, l])
    setLines([])
    setShown(null)
    setCopied(false)
    setEnded(null)
    const elsewhere = otherServer(target, client.getDomain() ?? '')
    if (elsewhere) {
      say({ ok: false, text: `That account lives on ${elsewhere}, not this server, so its password is not ours to set. Choose someone from this server.` })
      return
    }
    const oidc = loadSession()?.oidc
    if (!oidc?.issuer || !oidc.clientId) {
      say({ ok: false, text: 'This sign-in did not come through the sign-in service, so there is nowhere to reset a password. Sign out and sign in again.' })
      return
    }
    const { issuer, clientId } = oidc
    const redirectUri = oidc.redirectUri || window.location.origin + '/'
    const password = mode === 'generate' ? generatePassword() : typed
    setPhase('signing-in')
    const su = await stepUp({ issuer, clientId, redirectUri })
    if (!su.ok) {
      say({ ok: false, text: stepUpMessage(su.why, su.detail) })
      setPhase('idle')
      return
    }
    const token = su.token.accessToken
    try {
      setPhase('looking')
      const user = await lookupUser(issuer, token, usernameFrom(target))
      if (user === 'failed') {
        say({ ok: false, text: 'The sign-in service did not answer when asked for the account, so nothing was changed. Press the button again.' })
        return
      }
      if (user === 'not-found') {
        say(resetMessage('NOT_FOUND', target))
        return
      }
      setPhase('setting')
      const status = await setPassword(issuer, token, user.id, password)
      if (status === 'failed') {
        say({ ok: false, text: NO_ANSWER_TEXT })
        if (mode === 'generate') setShown(password)
        return
      }
      const m = resetMessage(status, target)
      say(m)
      if (!m.ok) return
      if (mode === 'generate') setShown(password)
      if (signOut) {
        setPhase('ending')
        const r = await endAllSessions(issuer, token, user.id, (done, total) => setEnded({ done, total }))
        say(signOutMessage(r))
      }
    } finally {
      setPhase('closing')
      const revoked = await revokeStepUp(issuer, clientId, su.token)
      if (!revoked) {
        say({
          ok: false,
          text: 'The administrator sign-in could not be ended from here. End it on your account page at the sign-in service: it is the newest session, from this browser.',
        })
      }
      setPhase('idle')
      setTyped('')
    }
  }

  const copy = async () => {
    if (!shown) return
    try {
      await navigator.clipboard.writeText(shown)
      setCopied(true)
    } catch {
      // Shown on screen either way; the note says to select it by hand.
      setCopied(false)
      setLines((ls) => [...ls, { ok: false, text: 'The browser would not copy it. Select the password and copy it by hand.' }])
    }
  }

  return (
    <div className="tc-bulk" aria-label="Reset a password">
      <p className="tc-perm-dim">
        Set a new Matrix password for someone who cannot sign in. Their old password stops working. You confirm
        you are an administrator in a separate sign-in window first; it is ended as soon as this is done.
      </p>

      <section className="tc-bulk-step" aria-label="Whose password">
        <span className="tc-bulk-label">Who</span>
        {target ? (
          <span className="tc-bulk-who">
            <strong>{name}</strong>
            <code className="tc-bulk-id">{target}</code>
          </span>
        ) : (
          <span className="tc-perm-dim">Nobody chosen yet.</span>
        )}
        <button type="button" className="tc-pill" disabled={busy} onClick={() => setPicking(true)}>
          {target ? 'Change' : 'Choose someone'}
        </button>
      </section>

      <section className="tc-bulk-step" aria-label="The new password">
        <span className="tc-bulk-label">Password</span>
        <span className="tc-bulk-picks" role="radiogroup" aria-label="How the new password is made">
          <button type="button" role="radio" className="tc-pill" aria-checked={mode === 'generate'} disabled={busy}
            onClick={() => setMode('generate')}>
            Generate one
          </button>
          <button type="button" role="radio" className="tc-pill" aria-checked={mode === 'type'} disabled={busy}
            onClick={() => setMode('type')}>
            Type one
          </button>
          {mode === 'type' && (
            <input
              type="text"
              className="tc-input tc-reset-typed"
              value={typed}
              placeholder="new password"
              aria-label="New password"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              onChange={(e) => setTyped(e.target.value)}
            />
          )}
        </span>
      </section>

      <section className="tc-bulk-step" aria-label="Sign them out">
        <span className="tc-bulk-label" />
        <label className="tc-bulk-other">
          <input type="checkbox" checked={signOut} disabled={busy} onChange={(e) => setSignOut(e.target.checked)} />
          Also sign this person out of every device
        </label>
      </section>

      <section className="tc-bulk-step">
        <span className="tc-bulk-label" />
        <button type="button" className="tc-pill" disabled={!ready} onClick={() => void run()}>
          {target ? `Reset ${name}'s password` : 'Reset password'}
        </button>
        {busy && (
          <span className="tc-bulk-say tc-tone-active" role="status">
            {phase === 'ending' && ended ? `Signing them out: ${ended.done} of ${ended.total}...` : PHASE_TEXT[phase]}
          </span>
        )}
      </section>

      {lines.map((l, i) => (
        <p key={i} className={l.ok ? 'tc-reset-say tc-tone-active' : 'tc-reset-say tc-tone-bad'} role={l.ok ? 'status' : 'alert'}>
          {l.text}
        </p>
      ))}

      {shown && (
        <section className="tc-reset-shown" aria-label="The new password, shown once">
          <p className="tc-perm-dim">
            Shown once: give it to them now. It is not kept anywhere, and closing this or choosing someone else
            clears it.
          </p>
          <code className="tc-reset-password">{shown}</code>
          <span className="tc-bulk-picks">
            <button type="button" className="tc-pill" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
            <button type="button" className="tc-pill" onClick={() => { setShown(null); setCopied(false) }}>
              I have given it to them
            </button>
          </span>
        </section>
      )}

      {picking && (
        <UserPicker
          client={client}
          title="Whose password?"
          actionLabel="Choosing"
          onPick={pick}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}
