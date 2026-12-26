import { useState, type CSSProperties } from 'react'
import {
  cryptoPercent,
  cryptoProgressLabel,
  shouldShowCryptoBox,
  type CryptoLoadState,
} from '../client/cryptoProgress'
import { KEYS_RESIDUE, KEYS_SENTENCE, keysFlickerDelay, keysTitle } from '../ui/door'

// ---------------------------------------------------------------------------
// The crypto engine's arrival, shown rather than hidden (D-e6).
//
// This exists because a one-time multi-megabyte fetch that happens silently at
// login is indistinguishable from a hang, and the onboarding-ux law says a user
// must never be left looking at a stalled surface with no account of what it is
// doing. It is shown once, effectively ever: the asset is content-hashed and
// served immutable, so it is not re-fetched on later logins or deploys.
//
// The box states plainly what it is installing and what that encrypts: your
// private chats, by name, because "encryption is on" without a scope is the
// kind of half-truth that makes people trust the wrong room.
// ---------------------------------------------------------------------------

export function KeysArrival({ state, onDismiss }: { state: CryptoLoadState; onDismiss?: () => void }) {
  if (!shouldShowCryptoBox(state)) return null
  return (
    <div style={scrim} role="dialog" aria-modal="true" aria-labelledby="keys-arrival-title">
      <div style={box}>
        <KeysArrivalCard state={state} onDismiss={onDismiss} />
      </div>
    </div>
  )
}

// The box's contents, one implementation (D-tc01): the dialog above while the
// engine arrives after sign-in, and the closed door's encryption panel, where
// it is read BEFORE sign-in (canon TC_LANDING.md section 1). `label` replaces
// the progress line's words only; the bar and its honesty are the same.
export function KeysArrivalCard({ state, onDismiss, label, compact = false }: {
  state: CryptoLoadState
  onDismiss?: () => void
  label?: string
  /** The door's panel: the same card in less room (#2960). */
  compact?: boolean
}) {
  const pct = cryptoPercent(state)
  const failed = state.phase === 'failed'
  // Idle is only ever drawn by the closed door, before sign-in: nothing is
  // happening yet, so the bar is empty and STILL -- a moving stripe there
  // would claim work that is not running, and loop at idle (door.mjs).
  const idle = state.phase === 'idle'
  // A box that MOUNTS with the module already in place (the door after a Log
  // out, board post 3794) is not watching it load: it says so, and the title
  // stays the whole sentence -- the broken title belongs to the moment of
  // loading. Read once, at mount, so a box that watched the load end does not
  // change its words under the reader.
  const [installed] = useState(state.phase === 'ready')
  const shown: KeysBody = installed ? 'installed' : idle ? 'idle' : 'loading'

  return (
      <>
        <KeysTitle idle={idle} installed={installed} compact={compact} />

        {/* Every variant is laid out in ONE grid cell and only the current one
            is visible, so the box has the same height in every state and at
            every width (board post 3794): nothing below it moves when the
            words change. */}
        <div style={compact ? bodyCompact : body} data-keys-body={shown}>
          {KEYS_BODIES.map((k) => (
            <p
              key={k}
              data-keys-body-variant={k}
              aria-hidden={k === shown ? undefined : true}
              style={{ ...bodyCell, visibility: k === shown ? 'visible' : 'hidden' }}
            >
              {KEYS_BODY[k]}
            </p>
          ))}
        </div>

        <div
          style={track}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          // Omitted entirely when indeterminate: an aria-valuenow of 0 claims
          // "no progress", which is a different statement from "unknown".
          aria-valuenow={pct === null ? undefined : Math.round(pct)}
        >
          <div
            data-keys-fill
            style={{
              ...fill,
              width: idle ? '0%' : pct === null ? '100%' : `${pct}%`,
              opacity: failed ? 0.35 : 1,
              background: failed
                ? 'var(--cpd-color-text-critical-primary, #d6483b)'
                : 'var(--cpd-color-bg-accent-rest, #3390ff)',
              // An unknown total gets a moving stripe, never a filled bar --
              // a full bar that is not full is a lie (G-e3).
              animation: pct === null && !failed && !idle ? 'keysIndeterminate 1200ms linear infinite' : undefined,
            }}
          />
        </div>

        <div style={failed ? { ...meta, color: 'var(--cpd-color-text-critical-primary, #d6483b)' } : meta}
             role="status" aria-live="polite">
          {/* Only what the sentence above does not say: how much has come,
              that it is installing, or why it failed. Where it would only
              repeat the sentence (before sign-in, installed) it is empty but
              keeps its line, so the box is one height in every state. */}
          {(label ?? (shown === 'installed' ? '' : cryptoProgressLabel(state))) || '\u00a0'}
        </div>

        {failed && onDismiss && (
          // The way on. The message above already told the truth about the
          // consequence; trapping the reader behind it taught nothing more.
          <button type="button" onClick={onDismiss} style={continueBtn} data-keys-continue autoFocus>
            Continue without encryption
          </button>
        )}

        <style>{`
          @keyframes keysIndeterminate {
            0% { transform: translateX(-100%); }
            100% { transform: translateX(100%); }
          }
          @keyframes keysFlickerOut {
            0% { opacity: 1; }
            14% { opacity: 0.1; }
            24% { opacity: 0.9; }
            38% { opacity: 0; }
            50% { opacity: 0.6; }
            62% { opacity: 0; }
            100% { opacity: 0; }
          }
          [data-keys-gone] { animation: keysFlickerOut 640ms steps(1, end) var(--keys-delay, 0ms) both; }
          [data-keys-gone][data-keys-settled] { animation: none; opacity: 0; }
          @media (prefers-reduced-motion: reduce) {
            [data-keys-fill] { animation: none !important; }
            [data-keys-gone] { animation: none !important; opacity: 0; }
          }
        `}</style>
      </>
  )
}

// The title (the operator's, #2447): the whole sentence until the module
// starts loading; then every letter but those spelling KEYS_RESIDUE flickers
// out where it stands, so the survivors keep their places. Finite, opacity
// only. A box that mounts already loading (the dialog after a full-page
// sign-in) shows the residue settled, with no flicker to replay.
function KeysTitle({ idle, installed, compact }: { idle: boolean; installed: boolean; compact: boolean }) {
  const [sawIdle] = useState(idle)
  const whole = idle || installed
  return (
    <div id="keys-arrival-title" style={compact ? titleCompact : title} aria-label={whole ? KEYS_SENTENCE : KEYS_RESIDUE}>
      {keysTitle().map((c, i) => (
        <span
          key={i}
          aria-hidden
          data-keys-gone={!whole && !c.keep ? '' : undefined}
          data-keys-settled={!whole && !c.keep && !sawIdle ? '' : undefined}
          style={{ '--keys-delay': `${keysFlickerDelay(i)}ms` } as CSSProperties}
        >
          {c.ch}
        </span>
      ))}
    </div>
  )
}

const scrim: CSSProperties = {
  position: 'fixed',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  background: 'rgba(0,0,0,0.55)',
  zIndex: 9000,
}

const box: CSSProperties = {
  width: 'min(30rem, calc(100vw - 2rem))',
  padding: '1.5rem',
  borderRadius: 12,
  background: 'var(--cpd-color-bg-canvas-default, #101317)',
  border: '1px solid var(--mod-line)',
  boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
  color: 'var(--cpd-color-text-primary, #e9eaeb)',
}

const title: CSSProperties = {
  fontFamily: 'var(--mod-face-data)',
  // One line at every width, so the letters that stay keep their places.
  fontSize: 'min(1.1rem, 3.6vw)',
  letterSpacing: '0.02em',
  marginBottom: '0.75rem',
  whiteSpace: 'pre',
}

const body: CSSProperties = {
  display: 'grid',
  margin: '0 0 1.25rem',
  fontSize: '0.9rem',
  lineHeight: 1.5,
  color: 'var(--cpd-color-text-secondary, #a9b2bc)',
}

// The body's three states (board post 3794): what is downloaded and what it
// is for, one short line each (board post 4225). Nothing else: the scope is
// the line's whole content, so it is never buried under a paragraph.
type KeysBody = 'idle' | 'loading' | 'installed'
const KEYS_BODIES: readonly KeysBody[] = ['idle', 'loading', 'installed']
const KEYS_BODY: Record<KeysBody, string> = {
  idle: 'Downloads vodozemac, which encrypts your private chats.',
  loading: 'Downloading vodozemac, which encrypts your private chats.',
  installed: 'vodozemac is installed. It encrypts your private chats.',
}
const bodyCell: CSSProperties = { gridArea: '1 / 1', margin: 0 }

const titleCompact: CSSProperties = { ...title, fontSize: 'min(0.95rem, 3.4vw)', marginBottom: '0.4rem' }
const bodyCompact: CSSProperties = { ...body, margin: '0 0 0.6rem', fontSize: '0.78rem', lineHeight: 1.4 }

const track: CSSProperties = {
  height: 8,
  borderRadius: 4,
  overflow: 'hidden',
  background: 'var(--mod-surface-2)',
}

const fill: CSSProperties = {
  height: '100%',
  borderRadius: 4,
  transition: 'width 180ms linear',
}

const meta: CSSProperties = {
  marginTop: '0.6rem',
  fontSize: '0.8rem',
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--cpd-color-text-secondary, #a9b2bc)',
}

const continueBtn: CSSProperties = {
  marginTop: 14,
  padding: '8px 18px',
  borderRadius: 8,
  border: '1px solid var(--cpd-color-border-interactive-primary, #4a4a4a)',
  background: 'transparent',
  color: 'var(--cpd-color-text-primary, #e7ebf0)',
  font: 'inherit',
  cursor: 'pointer',
}
