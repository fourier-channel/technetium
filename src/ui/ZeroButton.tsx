import { useEffect, useRef, useState, type RefObject } from 'react'
import type { AnchorRect } from './popupPlacement'
import { createPortal } from 'react-dom'
import { useClient } from '../client/clientContextValue'
import {
  useZero, useZeroPrefs, ZERO_TITLE, ZERO_EXPLAINER, ZERO_LEAVE_DISCARD, ZERO_LEAVE_KEEP, ZERO_LEAVE_ROOM_KEYS,
  ZERO_LEAVE_ROOM_KEYS_NO_BACKUP, ZERO_END_SESSION_LABEL, ZERO_END_SESSION_NOTE, onZeroAskLeave,
} from '../client/zeroState'
import { usePopupClear, usePopupFocus } from './popupFocus'

// ---------------------------------------------------------------------------
// Zero's 0, in the dock beside Hard refresh (Developer, 2026-12-08:
// "when active it looks depressed and the 0 icon lights up"). Static states
// only -- pressed and lit, no glow, no animation (TC_ZERO.md section 5 item 4).
// A press turns Zero on (the explainer first, once) or asks how to leave;
// its settings (ruling #831 item 2) are a button in both questions, since a
// right click on the dock is the dock's own menu. The mechanism is
// client/zero.ts, the flows ClientContext's enterZero / leaveZero.
// ---------------------------------------------------------------------------

type Ask = { kind: 'explain' | 'leave' | 'settings' | 'progress'; anchor: AnchorRect }

export type ZeroApi = { press: (at: AnchorRect | null) => void; on: boolean }

// The dock draws the 0 (formant dock.js, board #1647: one control, not two);
// this is everything behind it -- the explainer, the leave question, the
// settings and the progress -- placed at the dock's button. `api` is how
// SiteReset reaches it: the dock's button calls apiRef.current.press, and the
// button's lit state reads apiRef.current.on.
export function ZeroControl({ apiRef, dockBox }: { apiRef: RefObject<ZeroApi | null>; dockBox: () => AnchorRect | null }) {
  const { client, enterZero, leaveZero, keyBackup } = useClient()
  const zero = useZero()
  const [prefs, setPrefs] = useZeroPrefs(client)
  const [ask, setAsk] = useState<Ask | null>(null)
  const on = zero.phase === 'on' || zero.phase === 'leaving'
  const busy = zero.phase === 'entering' || zero.phase === 'leaving'

  const at = (kind: Ask['kind'], r: AnchorRect | null = dockBox()) => {
    setAsk({ kind, anchor: r ?? { left: 8, top: 8, right: 8, bottom: 8 } })
  }
  useEffect(() => onZeroAskLeave(() => at('leave')))

  const start = () => {
    setAsk(null)
    void enterZero()
  }
  const press = (r: AnchorRect | null) => {
    if (busy) { at('progress', r); return }
    if (ask) { setAsk(null); return }
    if (on) { at('leave', r); return }
    if (!prefs.explained) { at('explain', r); return }
    start()
  }
  useEffect(() => {
    apiRef.current = { press, on }
  })
  if (!client && zero.phase === 'off') return null

  const encrypted = !!client?.getCrypto()
  const backupOn = !!keyBackup?.activeVersion
  const toSettings = <button type="button" className="tc-pill" onClick={() => at('settings')}>Zero settings</button>
  return (
    <>
      {ask && (
        <ZeroPopup anchor={ask.anchor} onClose={() => setAsk(null)} label={ZERO_TITLE}>
          {ask.kind === 'explain' && (
            <>
              {ZERO_EXPLAINER.map((p, i) => <p key={i} className={i ? 'tc-site-reset-what' : undefined}>{p}</p>)}
              <div className="tc-site-reset-row">
                <button type="button" className="tc-pill tc-site-reset-go" onClick={() => { setPrefs((p) => ({ ...p, explained: true })); start() }}>Turn Zero on</button>
                <button type="button" className="tc-pill" onClick={() => setAsk(null)}>Cancel</button>
                {toSettings}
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
                {toSettings}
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

function ZeroPopup({ anchor, label, onClose, children }: { anchor: AnchorRect; label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null)
  usePopupClear(ref, anchor)
  usePopupFocus(ref)
  return createPortal(
    <div
      ref={ref}
      className="tc-site-reset-ask tc-zero-ask"
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={{ position: 'fixed', left: anchor.left, top: anchor.bottom }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      {children}
    </div>,
    document.body,
  )
}
