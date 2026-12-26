import type { CSSProperties } from 'react'

// The after-sign-in card's frame, one implementation (D-tc01): the encryption
// engine's arrival (KeysArrival.tsx) and the recovery key card that can follow
// it (RecoveryArrival.tsx) are the same box in the same place.

export const scrim: CSSProperties = {
  position: 'fixed',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  background: 'rgba(0,0,0,0.55)',
  zIndex: 9000,
}

export const box: CSSProperties = {
  width: 'min(30rem, calc(100vw - 2rem))',
  padding: '1.5rem',
  borderRadius: 12,
  background: 'var(--cpd-color-bg-canvas-default, #101317)',
  border: '1px solid var(--mod-line)',
  boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
  color: 'var(--cpd-color-text-primary, #e9eaeb)',
}

export const title: CSSProperties = {
  fontFamily: 'var(--mod-face-data)',
  // One line at every width, so the letters that stay keep their places.
  fontSize: 'min(1.1rem, 3.6vw)',
  letterSpacing: '0.02em',
  marginBottom: '0.75rem',
  whiteSpace: 'pre',
}

export const body: CSSProperties = {
  display: 'grid',
  margin: '0 0 1.25rem',
  fontSize: '0.9rem',
  lineHeight: 1.5,
  color: 'var(--cpd-color-text-secondary, #a9b2bc)',
}

export const meta: CSSProperties = {
  marginTop: '0.6rem',
  fontSize: '0.8rem',
  fontVariantNumeric: 'tabular-nums',
  color: 'var(--cpd-color-text-secondary, #a9b2bc)',
}

export const continueBtn: CSSProperties = {
  marginTop: 14,
  padding: '8px 18px',
  borderRadius: 8,
  border: '1px solid var(--cpd-color-border-interactive-primary, #4a4a4a)',
  background: 'transparent',
  color: 'var(--cpd-color-text-primary, #e7ebf0)',
  font: 'inherit',
  cursor: 'pointer',
}
