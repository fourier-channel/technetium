import { useEffect, useRef, useState } from 'react'
import { EmojiPicker } from '../ui/EmojiPicker'
import { ClipsTab } from './ClipsTab'
import type { MadeClip } from './clipPost'
import { FLOATING_STYLE } from '../ui/pickerBox'
import { WAVEBOARD_TAB_LABEL, waveboardTabs, type WaveboardSurface, type WaveboardTab } from './waveboard'

// Waveboard's panel: one floating box with a tab strip, hosting the pickers that
// already exist (design section 2). It reimplements none of them (D-tc01):
// the Emoji tab IS ui/EmojiPicker.tsx, embedded. The host gives the surface,
// the pick callback and a close callback; Waveboard never moves other elements
// (no-forced-reflow law): it floats over the composer like the picker did.
//
// The Clips tab (ClipsTab.tsx) makes a clip from a YouTube slice through the
// extension; posting it is the next slice (ledger D9).
export function WaveboardPanel({
  surface,
  onEmoji,
  onClose,
  onPostClip,
}: {
  surface: WaveboardSurface
  onEmoji: (emoji: string) => void
  onClose: () => void
  /** Posts a made clip where this panel was opened (the host's send path). */
  onPostClip?: (clip: MadeClip) => Promise<void>
}) {
  const tabs = waveboardTabs()
  const [tab, setTab] = useState<WaveboardTab>(tabs[0])
  const ref = useRef<HTMLDivElement>(null)

  // The outside click and Escape are the panel's, not the embedded picker's:
  // a click on a tab is inside the panel and must not close it.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      className="tc-emoji-picker tc-waveboard"
      data-waveboard-surface={surface}
      onClick={(e) => e.stopPropagation()}
      style={FLOATING_STYLE}
    >
      <div role="tablist" aria-label="Waveboard" style={{ display: 'flex', gap: 2, padding: '6px 6px 0' }}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === tab}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: '5px 8px',
              border: 'none',
              borderRadius: '8px 8px 0 0',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: 13,
              color: 'inherit',
              background: t === tab ? 'rgba(128,128,128,0.22)' : 'transparent',
            }}
          >
            {WAVEBOARD_TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {tab === 'emoji' && <EmojiPicker embedded onPick={onEmoji} onClose={onClose} />}
      {tab === 'clips' && <ClipsTab onPost={onPostClip} />}
    </div>
  )
}
