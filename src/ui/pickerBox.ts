import type { CSSProperties } from 'react'

// The floating box. Waveboard's panel uses the same one (D-tc01), so a picker in
// Waveboard and a picker on its own look alike.
export const FLOATING_STYLE: CSSProperties = {
  position: 'absolute',
  bottom: 'calc(100% + 8px)',
  left: 0,
  width: 300,
  zIndex: 1000,
  display: 'flex',
  flexDirection: 'column',
  borderRadius: 12,
  fontFamily: 'var(--tc-ui-font, inherit)',
  background: 'var(--cpd-color-bg-canvas-default)',
  border: '1px solid rgba(128,128,128,0.35)',
  boxShadow: '0 10px 34px rgba(0,0,0,0.5)',
  overflow: 'hidden',
}
