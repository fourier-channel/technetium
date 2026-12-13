import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useClient } from '../client/clientContextValue'
import {
  useZero, useZeroPrefs, ZERO_TITLE, ZERO_EXPLAINER, ZERO_LEAVE_DISCARD, ZERO_LEAVE_KEEP, ZERO_LEAVE_ROOM_KEYS,
  ZERO_LEAVE_ROOM_KEYS_NO_BACKUP, ZERO_END_SESSION_LABEL, ZERO_END_SESSION_NOTE, onZeroAskLeave,
} from '../client/zeroState'
import { usePopupAt, usePopupFocus } from './popupFocus'

// ---------------------------------------------------------------------------
// The Zero button: immediately right of Hard refresh (Developer, 2026-12-08:
// "when active it looks depressed and the 0 icon lights up"). Static states
// only -- pressed and lit, no glow, no animation (TC_ZERO.md section 5 item 4).
// Left click turns Zero on (the explainer first, once) or asks how to leave;
// right click opens its settings (ruling #831 item 2). The mechanism is
// client/zero.ts, the flows ClientContext's enterZero / leaveZero.
// ---------------------------------------------------------------------------

type Ask = { kind: 'explain' | 'leave' | 'settings' | 'progress'; x: number; y: number }

export function ZeroButton() {
  const { client, enterZero, leaveZero, keyBackup } = useClient()
  const zero = useZero()
  const [prefs, setPrefs] = useZeroPrefs(client)
  const [ask, setAsk] = useState<Ask | null>(null)
  const btn = useRef<HTMLButtonElement | null>(null)
  const on = zero.phase === 'on' || zero.phase === 'leaving'
  const busy = zero.phase === 'entering' || zero.phase === 'leaving'

  const at = (kind: Ask['kind']) => {
    const r = btn.current?.getBoundingClientRect()
    setAsk(r ? { kind, x: Math.max(8, r.right - 300), y: r.bottom + 6 } : { kind, x: 8, y: 8 })
  }
  // Hard refresh in Zero asks how to leave instead of reloading (a reload is
  // a Discard that cannot write the crypto store in time); SiteReset asks.
  useEffect(() => onZeroAskLeave(() => at('leave')))

  const start = () => {
    setAsk(null)
    void enterZero()
  }
  const onClick = () => {
    if (busy) { at('progress'); return }
    if (ask) { setAsk(null); return }
    if (on) { at('leave'); return }
    if (!prefs.explained) { at('explain'); return }
    start()
  }
  if (!client && zero.phase === 'off') return null

  const encrypted = !!client?.getCrypto()
  const backupOn = !!keyBackup?.activeVersion
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={'tc-zero' + (on ? ' tc-zero--on' : '')}
        aria-label={ZERO_TITLE}
        aria-pressed={on}
        title={ZERO_TITLE}
        onClick={onClick}
        onContextMenu={(e) => { e.preventDefault(); at('settings') }}
      >
        <svg className="tc-site-reset-icon tc-zero-icon" viewBox="0 0 24 24" width={16} height={16} aria-hidden="true" focusable="false">
          {/* A slashed zero, the terminal's 0 (Developer 2026-12-13, board
              #1374: "a techier-font 0 for zero mode, one with a slash"). */}
          <rect x="6.5" y="4" width="11" height="16" rx="5.5" />
          <line x1="15" y1="7.5" x2="9" y2="16.5" />
        </svg>
      </button>
      {ask && (
        <ZeroPopup x={ask.x} y={ask.y} onClose={() => setAsk(null)} label={ZERO_TITLE}>
          {ask.kind === 'explain' && (
            <>
              {ZERO_EXPLAINER.map((p, i) => <p key={i} className={i ? 'tc-site-reset-what' : undefined}>{p}</p>)}
              <div className="tc-site-reset-row">
                <button type="button" className="tc-pill tc-site-reset-go" onClick={() => { setPrefs((p) => ({ ...p, explained: true })); start() }}>Turn Zero on</button>
                <button type="button" className="tc-pill" onClick={() => setAsk(null)}>Cancel</button>
              </div>
            </>
          )}
          {ask.kind === 'leave' && (
            <>
              <p>Leave Zero mode?</p>
              <p className="tc-site-reset-what">{prefs.endSession ? ZERO_END_SESSION_NOTE : ZERO_LEAVE_DISCARD}</p>
              <p className="tc-site-reset-what">{ZERO_LEAVE_KEEP}</p>
              {encrypted && !prefs.endSession && (
                <p className="tc-site-reset-what">{backupOn ? ZERO_LEAVE_ROOM_KEYS : ZERO_LEAVE_ROOM_KEYS_NO_BACKUP}</p>
              )}
              <div className="tc-site-reset-row">
                <button type="button" className="tc-pill" autoFocus onClick={() => { setAsk(null); void leaveZero(prefs.endSession ? 'end' : 'discard') }}>Discard</button>
                <button type="button" className="tc-pill tc-site-reset-go" onClick={() => { setAsk(null); void leaveZero('keep') }}>Keep</button>
                <button type="button" className="tc-pill" onClick={() => setAsk(null)}>Stay in Zero</button>
              </div>
            </>
          )}
          {ask.kind === 'settings' && (
            <>
              <p>Zero mode</p>
              <label className="tc-zero-setting">
                <input
                  type="checkbox"
                  checked={prefs.endSession}
                  onChange={(e) => { const v = e.target.checked; setPrefs((p) => ({ ...p, endSession: v })) }}
                />
                {' '}{ZERO_END_SESSION_LABEL}
              </label>
              <p className="tc-site-reset-what">{ZERO_END_SESSION_NOTE}</p>
              {on && (
                <p className="tc-site-reset-what">
                  {zero.refusals.length === 0
                    ? 'No write to this device has been attempted in this Zero session.'
                    : `${zero.refusals.length} write(s) to this device were refused in this Zero session (the console names each). Please report this.`}
                </p>
              )}
            </>
          )}
          {ask.kind === 'progress' && (
            <p>{zero.progress ? `${zero.progress.step}: ${zero.progress.done} of ${zero.progress.total}` : 'Working...'}</p>
          )}
          {zero.error && <p className="tc-site-reset-what" role="alert">{zero.error}</p>}
        </ZeroPopup>
      )}
      {busy && zero.progress && !ask && (
        <span className="tc-zero-progress" role="status" aria-live="polite">
          {zero.progress.step} {zero.progress.done}/{zero.progress.total}
        </span>
      )}
    </>
  )
}

function ZeroPopup({ x, y, label, onClose, children }: { x: number; y: number; label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  usePopupAt(ref, x, y)
  usePopupFocus(ref)
  return createPortal(
    <div
      ref={ref}
      className="tc-site-reset-ask tc-zero-ask"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={{ position: 'fixed', left: x, top: y }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      {children}
    </div>,
    document.body,
  )
}
