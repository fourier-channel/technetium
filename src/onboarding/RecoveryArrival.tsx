import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { afterRestore } from '../client/arrivalRecovery'
import type { RestoreOutcome } from '../client/recovery'
import { RESTORE_TEXT, RESTORE_TONE } from '../client/restoreText'
import { body, box, continueBtn, scrim, title } from './arrivalFrame'

// The recovery key card that can follow a fresh sign-in (board posts 4234,
// 4235). Whether it shows is decided by arrivalRecovery.ts; this only draws it.
//
// It is a real form, so a password manager can offer to save the key and fill
// it next time: a hidden user name field carrying the full Matrix ID, and the
// key in a password field. Unlock runs the existing recovery path, the same one
// Encryption options uses (passed in as onUnlock, so this file imports no SDK
// code and the check suite can render it).
//
// The key lives in the input element and nowhere else. It is never React state
// (state would keep a copy in memory past the field), never written to storage,
// the URL, a log, an error report or the bug form, and the field is emptied
// after a success, on Not now, and when the card unmounts. A wrong key says so
// and keeps the card and what was typed, so it can be corrected.

const form: CSSProperties = { display: 'grid', gap: '0.5rem' }
const actions: CSSProperties = { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }
const label: CSSProperties = { fontSize: '0.85rem' }

export interface RecoveryArrivalProps {
  // The full Matrix ID (arrivalRecovery.fullMatrixId), for the password
  // manager's user name.
  username: string
  onUnlock: (key: string) => Promise<RestoreOutcome>
  onClose: () => void
}

export function RecoveryArrival({ username, onUnlock, onClose }: RecoveryArrivalProps) {
  const keyRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<RestoreOutcome | null>(null)

  // Focus moves into the card when it opens, and the field is emptied when
  // the card goes, whatever took it away.
  useEffect(() => {
    const el = keyRef.current
    el?.focus()
    return () => { if (el) el.value = '' }
  }, [])

  const unlock = async () => {
    const el = keyRef.current
    if (!el || busy) return
    const key = el.value.trim()
    if (!key) return
    setBusy(true)
    let result: RestoreOutcome
    try {
      result = await onUnlock(key)
    } catch {
      // The recovery path reports its own failures as outcomes; a throw past
      // it is shown as 'failed' and keeps the card. The error is not passed
      // on: it came from handling the key and could carry it.
      result = 'failed'
    } finally {
      setBusy(false)
    }
    setOutcome(result)
    const next = afterRestore(result)
    if (next.clearKey) el.value = ''
    if (next.close) onClose()
  }

  const notNow = () => {
    if (keyRef.current) keyRef.current.value = ''
    onClose()
  }

  return (
    <div style={scrim} role="dialog" aria-modal="true" aria-labelledby="recovery-arrival-title">
      <div style={box}>
        <div id="recovery-arrival-title" style={title}>Recovery key</div>
        <form
          method="post"
          action=""
          style={form}
          onSubmit={(e) => { e.preventDefault(); void unlock() }}
        >
          <div style={body}>Enter your recovery key to verify this device and unlock older messages.</div>
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={username}
            readOnly
            hidden
          />
          <label htmlFor="recovery-arrival-key" style={label}>Recovery key</label>
          <input
            id="recovery-arrival-key"
            ref={keyRef}
            className="tc-input"
            type="password"
            name="recovery-key"
            autoComplete="current-password"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            required
            disabled={busy}
          />
          {outcome && (
            <p className={`tc-settings-note tc-settings-feedback tc-tone-${RESTORE_TONE[outcome]}`} role="status">
              {RESTORE_TEXT[outcome]}
            </p>
          )}
          <div style={actions}>
            <button type="submit" className="tc-pill" style={continueBtn} disabled={busy}>
              {busy ? 'Unlocking...' : 'Unlock'}
            </button>
            <button type="button" className="tc-pill" style={continueBtn} disabled={busy} onClick={notNow}>
              Not now
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
